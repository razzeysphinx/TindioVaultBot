import { createHmac } from "node:crypto";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  ADMIN_SESSION_COOKIE_NAME,
  defaultRateLimiter,
  resetEnvCache,
  signAdminSessionToken
} from "@tindiovault/core";
import { disconnectPrisma, getPrisma, seedDatabase, startEmbeddedPostgres } from "@tindiovault/db";
import { runStockLaraProbe } from "../../scripts/stock-lara-probe.mjs";

const TEST_URL = "https://larastock.store/api/merchant-p05-test";
const TEST_KEY = "sk_test_p05_probe_key_0123456789";
const TEST_CONN = `conn_${Buffer.from(JSON.stringify({ k: TEST_KEY, u: TEST_URL }), "utf8").toString("base64")}`;

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  globalThis.fetch = ORIGINAL_FETCH;
  resetEnvCache();
  vi.restoreAllMocks();
});

function validProbeEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    ENABLE_LIVE_PAYMENTS: "false",
    ENABLE_LIVE_SUPPLIER_PURCHASES: "false",
    ENABLE_TELEGRAM_LEDGER_READS: "false",
    SUPPLIER_LIVE_CONTRACT_CONFIRMED: "false",
    SUPPLIER_CATALOG_COMPLETE_CONFIRMED: "false",
    SUPPLIER_ADAPTER_MODE: "mock",
    P05_READ_ONLY_APPROVED: "true",
    P05_CREDENTIALS_ROTATED: "true",
    SUPPLIER_CONNECTION_CODE: TEST_CONN,
    SUPPLIER_CURRENCY: "USD",
    SUPPLIER_BALANCE_JSON_PATH: "data.balance",
    ...overrides
  };
}

describe("P05 read-only probe, live webhook disablement, and supplier admin route guards", () => {
  it("probe fails closed on false gates with zero fetch requests and never logs secrets", async () => {
    const out: string[] = [];
    const errOut: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => {
      out.push(args.map(String).join(" "));
    });
    vi.spyOn(console, "error").mockImplementation((...args) => {
      errOut.push(args.map(String).join(" "));
    });

    for (const blockedEnv of [
      validProbeEnv({ SUPPLIER_LIVE_CONTRACT_CONFIRMED: "true" }),
      validProbeEnv({ P05_READ_ONLY_APPROVED: "false" }),
      validProbeEnv({ P05_CREDENTIALS_ROTATED: "false" }),
      validProbeEnv({ SUPPLIER_ADAPTER_MODE: "http" }),
      validProbeEnv({ ENABLE_LIVE_SUPPLIER_PURCHASES: "true" })
    ]) {
      let fetchCount = 0;
      const ok = await runStockLaraProbe(
        blockedEnv,
        async () => {
          fetchCount++;
          return new Response("{}", { status: 200 });
        },
        async () => {}
      );
      expect(ok).toBe(false);
      expect(fetchCount).toBe(0);
    }

    const joined = [...out, ...errOut].join("\n");
    expect(joined).not.toContain(TEST_KEY);
    expect(joined).not.toContain("merchant-p05-test");
    expect(joined).not.toContain("conn_");
  });

  it("probe executes strictly 4 GET-only requests cleanly, rejects 401/404/304 with nonzero exit, and never exposes secrets", async () => {
    const logs: string[] = [];
    const errors: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.map(String).join(" "));
    });
    vi.spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args.map(String).join(" "));
    });

    const requested: Array<{ method?: string; path: string; redirect?: RequestRedirect; body: unknown }> = [];
    const ok = await runStockLaraProbe(
      validProbeEnv(),
      async (input, init) => {
        const u = String(input);
        const path = u.slice(TEST_URL.length);
        requested.push({ method: init?.method, path, redirect: init?.redirect, body: init?.body });
        if (path === "/products") {
          return new Response(
            JSON.stringify({
              success: true,
              products: [{ id: "sku_probe_1", name_en: "Secret Name", your_price: 9.5, stock: 4, is_manual: false }]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (path === "/product/sku_probe_1") {
          return new Response(
            JSON.stringify({
              success: true,
              product: { id: "sku_probe_1", name_en: "Secret Name", your_price: 9.5, stock: 4, is_manual: false }
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (path === "/balance") {
          return new Response(JSON.stringify({ data: { balance: 123.45 } }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
        if (path === "/changes?since=0") {
          return new Response(JSON.stringify({ events: [], cursor: 7 }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
        return new Response("{}", { status: 404 });
      },
      async () => {}
    );

    expect(ok).toBe(true);
    expect(requested).toHaveLength(4);
    expect(requested.every((r) => r.method === "GET" && r.redirect === "error" && r.body === undefined)).toBe(true);
    expect(requested.map((r) => r.path)).toEqual([
      "/products",
      "/product/sku_probe_1",
      "/balance",
      "/changes?since=0"
    ]);
    const text = logs.join("\n");
    expect(text).not.toContain(TEST_KEY);
    expect(text).not.toContain("merchant-p05-test");
    expect(text).not.toContain("sku_probe_1");
    expect(text).not.toContain("123.45");
    expect(text).not.toContain("Secret Name");

    // 401, 404 (on product), and cold 304 must fail cleanly
    for (const status of [401, 404, 304]) {
      const failRun = await runStockLaraProbe(
        validProbeEnv(),
        async (input) => {
          const u = String(input);
          if (u.endsWith("/products")) {
            if (status === 304) return new Response(null, { status: 304 });
            if (status === 401) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
            return new Response(
              JSON.stringify({
                success: true,
                products: [{ id: "sku_probe_1", your_price: 9.5, stock: 4, is_manual: false }]
              }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
        },
        async () => {}
      );
      expect(failRun).toBe(false);
    }

    // CLI subprocess check with blocked flag verifies nonzero exit & sanitized output
    const sub = spawnSync(process.execPath, ["scripts/stock-lara-probe.mjs"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: { ...process.env, ...validProbeEnv({ SUPPLIER_LIVE_CONTRACT_CONFIRMED: "true" }) }
    });
    expect(sub.status).toBe(1);
    expect(`${sub.stdout}\n${sub.stderr}`).not.toContain(TEST_KEY);
    expect(`${sub.stdout}\n${sub.stderr}`).not.toContain("merchant-p05-test");
  });

  it("disables live /api/supplier/webhook with 503 no-store even with valid signature and zero external calls", async () => {
    const fetchSpy = vi.fn(async () => {
      throw new Error("Unexpected upstream call");
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const secret = "whsec_p05_live_webhook_disabled_1234";
    process.env.SUPPLIER_ADAPTER_MODE = "http";
    process.env.SUPPLIER_API_DOCS_VERIFIED = "true";
    process.env.SUPPLIER_LIVE_CONTRACT_CONFIRMED = "true";
    process.env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED = "true";
    process.env.SUPPLIER_CURRENCY = "USD";
    process.env.SUPPLIER_BALANCE_JSON_PATH = "balance";
    process.env.SUPPLIER_CONNECTION_CODE = TEST_CONN;
    process.env.SUPPLIER_WEBHOOK_SECRET = secret;
    resetEnvCache();

    const { POST } = await import("../../apps/web/src/app/api/supplier/webhook/route.js");
    const ts = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({ event_type: "order.completed", order_id: "sl_order_1" });
    const sigHex = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");

    const req = new NextRequest("http://localhost:3000/api/supplier/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-timestamp": ts,
        "x-webhook-signature": `sha256=${sigHex}`,
        "x-event-type": "order.completed"
      },
      body
    });

    const res = await POST(req);
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const json = (await res.json()) as { ok: boolean; error: string };
    expect(json.ok).toBe(false);
    expect(json.error).toContain("disabled");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("GET /api/admin/supplier uses persisted snapshot in http mode without live balance fetch and rate-limits POST", async () => {
    const pg = await startEmbeddedPostgres();
    await pg.applyMigrations();
    await disconnectPrisma();
    process.env.DATABASE_URL = pg.databaseUrl;
    const prisma = getPrisma();
    try {
      const seed = await seedDatabase(prisma);
      const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: seed.adminEmail } });
      await prisma.supplierSyncLog.create({
        data: {
          adapterMode: "http",
          status: "SUCCEEDED",
          productsSynced: 3,
          supplierBalanceUsd: 77.25,
          finishedAt: new Date("2026-12-07T09:00:00Z")
        }
      });

      const fetchSpy = vi.fn(async () => {
        throw new Error("Unexpected upstream balance fetch");
      });
      globalThis.fetch = fetchSpy as unknown as typeof fetch;

      process.env.SUPPLIER_ADAPTER_MODE = "http";
      process.env.SUPPLIER_API_DOCS_VERIFIED = "true";
      process.env.SUPPLIER_CURRENCY = "USD";
      process.env.SUPPLIER_BALANCE_JSON_PATH = "balance";
      process.env.SUPPLIER_CONNECTION_CODE = TEST_CONN;
      resetEnvCache();

      const token = signAdminSessionToken(
        { id: admin.id, email: admin.email, name: admin.name, role: "SUPER_ADMIN" },
        process.env.ADMIN_SESSION_SECRET ?? "dev-only-admin-session-secret-replace-before-production-0001"
      );
      const cookie = `${ADMIN_SESSION_COOKIE_NAME}=${token}`;

      const { GET, POST } = await import("../../apps/web/src/app/api/admin/supplier/route.js");
      const getRes = await GET(
        new NextRequest("http://localhost:3000/api/admin/supplier", {
          headers: { cookie }
        })
      );
      expect(getRes.status).toBe(200);
      const getJson = (await getRes.json()) as {
        balance: { availableBalanceUsd: number; currency: string; updatedAt: string } | null;
      };
      expect(getJson.balance).toMatchObject({
        availableBalanceUsd: 77.25,
        currency: "USD"
      });
      expect(fetchSpy).not.toHaveBeenCalled();

      // Verify POST /api/admin/supplier enforces per-admin rate limit (20/min)
      await defaultRateLimiter.consume(`admin_supplier:${admin.id}`, 20, 60_000);
      for (let i = 0; i < 19; i++) {
        await defaultRateLimiter.consume(`admin_supplier:${admin.id}`, 20, 60_000);
      }
      const postRes = await POST(
        new NextRequest("http://localhost:3000/api/admin/supplier", {
          method: "POST",
          headers: { cookie, "Content-Type": "application/json" },
          body: JSON.stringify({ action: "pause_sales" })
        })
      );
      expect(postRes.status).toBe(429);
    } finally {
      await disconnectPrisma();
      await pg.stop();
    }
  });
});
