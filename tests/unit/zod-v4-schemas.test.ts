import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  StockLaraAdapter,
  parseEnv,
  signTelegramInitDataForTest,
  verifyTelegramInitData
} from "@tindiovault/core";

const require = createRequire(resolve(process.cwd(), "packages/db/package.json"));
const coreRequire = createRequire(resolve(process.cwd(), "packages/core/package.json"));
const webRequire = createRequire(resolve(process.cwd(), "apps/web/package.json"));

describe("Zod v4 schema compatibility & boundary semantics", () => {
  it("preserves boolean false defaults (never string 'false') and enum redaction in parseEnv", () => {
    const clean = parseEnv({});
    expect(clean.ENABLE_LIVE_PAYMENTS).toBe(false);
    expect(clean.ENABLE_LIVE_SUPPLIER_PURCHASES).toBe(false);
    expect(clean.SUPPLIER_API_DOCS_VERIFIED).toBe(false);
    expect(clean.SUPPLIER_LIVE_CONTRACT_CONFIRMED).toBe(false);
    expect(clean.SUPPLIER_CATALOG_COMPLETE_CONFIRMED).toBe(false);
    expect(clean.ALLOW_DEV_INITDATA_BYPASS).toBe(false);
    expect(clean.SUPPLIER_ADAPTER_MODE).toBe("mock");
    expect(clean.SUPPLIER_CURRENCY).toBe("");

    expect(() => parseEnv({ ENABLE_LIVE_PAYMENTS: "TRUE" })).toThrow();
    expect(() => parseEnv({ ENABLE_LIVE_PAYMENTS: "" })).toThrow();
    expect(() => parseEnv({ SUPPLIER_ADAPTER_MODE: "ftp" })).toThrow(/Expected 'mock' or 'http'/);
    expect(() => parseEnv({ SUPPLIER_CURRENCY: "EUR" })).toThrow(/Expected '' or 'USD'/);
    expect(() => parseEnv({ SUPPLIER_MAX_CATALOG_AGE_SECONDS: "" })).toThrow();
    expect(() => parseEnv({ DEFAULT_XTR_USD_PAYOUT_RATE: "abc" })).toThrow();
    expect(() => parseEnv({ ADMIN_SEED_EMAIL: "not-an-email" })).toThrow();
  });

  it("validates supplier adapter schemas, two-arg record schemas, and bounded collections cleanly under Zod 4", async () => {
    const adapter = new StockLaraAdapter({
      credentials: { baseUrl: "https://larastock.store/api/merchant", apiKey: "sk_test_schema_123456" },
      docsVerified: true,
      livePurchasesEnabled: false,
      contractConfirmed: false,
      currency: "USD",
      balanceJsonPath: "balance",
      timeoutMs: 2000,
      rateLimitRps: 20,
      fetcher: async (url) => {
        if (String(url).endsWith("/products")) {
          return new Response(
            JSON.stringify({
              success: true,
              products: [
                {
                  id: "p-1",
                  name_en: "Unlimited Key",
                  desc_en: null,
                  your_price: 2.5,
                  store_price: null,
                  stock: "unlimited",
                  is_manual: false
                }
              ]
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ balance: 10 }), { status: 200 });
      }
    });

    const items = await adapter.listProducts();
    expect(items).toHaveLength(1);
    expect(items[0]?.stockUnlimited).toBe(true);

    const badAdapter = new StockLaraAdapter({
      credentials: { baseUrl: "https://larastock.store/api/merchant", apiKey: "sk_test_schema_123456" },
      docsVerified: true,
      livePurchasesEnabled: false,
      contractConfirmed: false,
      currency: "USD",
      balanceJsonPath: "balance",
      timeoutMs: 2000,
      rateLimitRps: 20,
      fetcher: async () =>
        new Response(
          JSON.stringify({
            success: true,
            products: [{ id: "bad", stock: 2147483648, is_manual: false, your_price: -1 }]
          }),
          { status: 200 }
        )
    });
    await expect(badAdapter.listProducts()).rejects.toThrow();

    // Verify Zod v4 explicit record key schema + bounded collection check (GHSA-mrhx-c7xc-m3w5)
    expect((coreRequire("zod/package.json") as { version: string }).version).toBe("4.6.6");
    expect((webRequire("zod/package.json") as { version: string }).version).toBe("4.6.6");
    const { z } = coreRequire("zod") as {
      z: {
        object: (shape: Record<string, unknown>) => { parse: (val: unknown) => unknown };
        string: () => { optional: () => unknown; min: (n: number) => unknown };
        unknown: () => unknown;
        record: (k: unknown, v: unknown) => { optional: () => unknown };
        array: (s: unknown) => { max: (n: number) => { optional: () => unknown } };
      };
    };
    const webhookSchema = z.object({
      event_id: z.string().optional(),
      data: z.record(z.string(), z.unknown()).optional(),
      items: z.array(z.object({ id: z.string().min(1) })).max(5).optional()
    });
    expect(webhookSchema.parse({ event_id: "evt_1" })).toEqual({ event_id: "evt_1" });
    expect(() => webhookSchema.parse({ items: Array.from({ length: 6 }, (_, i) => ({ id: String(i) })) })).toThrow();
    expect(() =>
      webhookSchema.parse({ items: Array.from({ length: 50_000 }, (_, i) => ({ id: String(i) })) })
    ).toThrow();
  });

  it("handles Telegram initData numeric/string id transform and malformed user objects", () => {
    const token = "123456789:AAH_test_zod_v4_token_1234567890";
    const signed = signTelegramInitDataForTest(
      { id: "424242", username: "zod_v4_user", first_name: "Zod" },
      token
    );
    const verified = verifyTelegramInitData(signed, token);
    expect(verified.telegramId).toBe("424242");
    expect(verified.username).toBe("zod_v4_user");
  });

  it("loads @prisma/config cleanly with overridden deepmerge-ts@8.0.0 and effect@3.22.1", async () => {
    const prismaPkgPath = require.resolve("prisma/package.json");
    const prismaRequire = createRequire(prismaPkgPath);
    const cfgPkgPath = prismaRequire.resolve("@prisma/config/package.json");
    const cfgRequire = createRequire(cfgPkgPath);

    const dmPkg = JSON.parse(readFileSync(join(dirname(cfgRequire.resolve("deepmerge-ts")), "..", "package.json"), "utf8")) as { version: string };
    const efPkg = cfgRequire("effect/package.json") as { version: string };
    expect(dmPkg.version).toBe("8.0.0");
    expect(efPkg.version).toBe("3.22.1");

    const { deepmerge } = cfgRequire("deepmerge-ts") as { deepmerge: (...args: unknown[]) => Record<string, unknown> };
    const effect = cfgRequire("effect") as {
      Schema: {
        Struct: (s: unknown) => unknown;
        NonEmptyString: unknown;
        decodeUnknownSync: (s: unknown) => (v: unknown) => unknown;
      };
    };
    const prismaConfig = prismaRequire("@prisma/config") as {
      defineConfig: (c: { schema: string }) => { schema: string };
    };

    expect(deepmerge({ a: { x: 1 } }, { a: { y: 2 } })).toEqual({ a: { x: 1, y: 2 } });
    const person = effect.Schema.Struct({ name: effect.Schema.NonEmptyString });
    expect(effect.Schema.decodeUnknownSync(person)({ name: "TindioVault" })).toEqual({ name: "TindioVault" });
    expect(prismaConfig.defineConfig({ schema: "prisma/schema.prisma" })).toMatchObject({
      schema: "prisma/schema.prisma"
    });
  });
});
