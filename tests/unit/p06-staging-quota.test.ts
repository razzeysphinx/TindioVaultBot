import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acquireSharedSupplierQuota,
  closeSharedQuotaRedis,
  createSupplierAdapter,
  isHostedTester,
  parseEnv,
  pingSharedQuotaRedis,
  reserveSupplierQuota,
  resetEnvCache,
  resetSharedSupplierAdapter
} from "@tindiovault/core";
import { disconnectPrisma, getPrisma, seedDatabase, startEmbeddedPostgres } from "@tindiovault/db";
import { NextRequest } from "next/server";
import { inspectExistingStagingDatabase } from "../../scripts/p06-staging-init.mjs";

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  closeSharedQuotaRedis();
  resetSharedSupplierAdapter();
  process.env = { ...ORIGINAL_ENV };
  globalThis.fetch = ORIGINAL_FETCH;
  resetEnvCache();
  vi.restoreAllMocks();
});

async function getUnreachableLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to resolve ephemeral port")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on("error", reject);
  });
}

function validMockStagingEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    NODE_ENV: "production",
    TINDIOVAULT_MOCK_STAGING: "true",
    QUEUE_MODE: "bullmq",
    SUPPLIER_ADAPTER_MODE: "mock",
    ENABLE_LIVE_PAYMENTS: "false",
    ENABLE_LIVE_SUPPLIER_PURCHASES: "false",
    ENABLE_TELEGRAM_LEDGER_READS: "false",
    SUPPLIER_API_DOCS_VERIFIED: "false",
    SUPPLIER_LIVE_CONTRACT_CONFIRMED: "false",
    SUPPLIER_CATALOG_COMPLETE_CONFIRMED: "false",
    ALLOW_DEV_INITDATA_BYPASS: "false",
    SUPPLIER_CONNECTION_CODE: "",
    SUPPLIER_API_KEY: "",
    SUPPLIER_API_BASE_URL: "",
    SUPPLIER_API_SECRET: "",
    DATABASE_URL: "postgresql://staging:fixturepass@127.0.0.1:5432/tindiovault_staging?schema=public",
    REDIS_URL: "redis://:fixtureredispass@127.0.0.1:6379",
    NEXT_PUBLIC_APP_URL: "https://staging.example.invalid",
    NEXT_PUBLIC_MINIAPP_URL: "https://staging.example.invalid/miniapp",
    BOT_TOKEN: "7123456789:AAH_staging_fixture_token_value_12345",
    DELIVERY_ENCRYPTION_KEY: "a".repeat(64),
    ADMIN_SESSION_SECRET: "staging-session-secret-minimum-32-chars-value-1234",
    ADMIN_SEED_PASSWORD: "StagingSeedPassword!2026",
    TELEGRAM_WEBHOOK_SECRET: "staging-telegram-webhook-secret-value-1234",
    SUPPLIER_WEBHOOK_SECRET: "staging-supplier-webhook-secret-value-1234",
    ...overrides
  };
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

describe("P06 mock staging environment, fail-closed Redis quota, and runtime invariants", () => {
  it("validates TINDIOVAULT_MOCK_STAGING strictly and rejects dev/live/credential overrides", () => {
    const ok = parseEnv(validMockStagingEnv());
    expect(ok.TINDIOVAULT_MOCK_STAGING).toBe(true);
    expect(ok.NODE_ENV).toBe("production");
    expect(ok.QUEUE_MODE).toBe("bullmq");
    expect(ok.SUPPLIER_ADAPTER_MODE).toBe("mock");

    expect(() => parseEnv(validMockStagingEnv({ DATABASE_URL: undefined }))).toThrow(
      /Mock staging requires explicit database and Redis URLs/
    );
    expect(() => parseEnv(validMockStagingEnv({ REDIS_URL: "   " }))).toThrow(
      /Mock staging requires explicit database and Redis URLs/
    );

    const forbiddenOverrides: Array<Record<string, string>> = [
      { NODE_ENV: "development" },
      { QUEUE_MODE: "inline" },
      { SUPPLIER_ADAPTER_MODE: "http" },
      { ENABLE_LIVE_PAYMENTS: "true" },
      { ENABLE_LIVE_SUPPLIER_PURCHASES: "true" },
      { ENABLE_TELEGRAM_LEDGER_READS: "true" },
      { SUPPLIER_API_DOCS_VERIFIED: "true" },
      { SUPPLIER_LIVE_CONTRACT_CONFIRMED: "true" },
      { SUPPLIER_CATALOG_COMPLETE_CONFIRMED: "true" },
      { ALLOW_DEV_INITDATA_BYPASS: "true" },
      { SUPPLIER_API_KEY: "sk_live_staging_forbidden" },
      { SUPPLIER_API_BASE_URL: "https://larastock.store/api/forbidden" },
      { SUPPLIER_API_SECRET: "secret_forbidden" },
      {
        SUPPLIER_CONNECTION_CODE: `conn_${Buffer.from(
          JSON.stringify({ k: "sk_test_1234567890", u: "https://larastock.store/api/test" })
        ).toString("base64")}`
      }
    ];

    for (const override of forbiddenOverrides) {
      expect(() => parseEnv(validMockStagingEnv(override))).toThrow(/TINDIOVAULT_MOCK_STAGING|Mock staging/);
    }
  });

  it("fails closed on unavailable Redis in quota primitives and factory HTTP adapter with zero upstream fetches", async () => {
    const deadPort = await getUnreachableLocalPort();
    const deadRedisUrl = `redis://:secret_redis_pw@127.0.0.1:${deadPort}`;
    const testUrl = "https://larastock.store/api/p06-redis-down";
    const testKey = "sk_test_p06_redis_down_key_123";
    const testConn = `conn_${Buffer.from(JSON.stringify({ k: testKey, u: testUrl })).toString("base64")}`;

    const closedClient = {
      eval: async () => {
        throw new Error("Connection is closed.");
      }
    };

    await expect(reserveSupplierQuota(closedClient, testKey, 0.45)).rejects.toThrow();

    try {
      await pingSharedQuotaRedis(deadRedisUrl);
      expect.fail("Expected pingSharedQuotaRedis to reject");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).toContain("Shared Redis unavailable");
      expect(msg).not.toContain("secret_redis_pw");
      expect(msg).not.toContain(String(deadPort));
    }

    try {
      await acquireSharedSupplierQuota(deadRedisUrl, testKey, 0.45);
      expect.fail("Expected acquireSharedSupplierQuota to reject");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).toContain("Shared supplier quota unavailable");
      expect(msg).not.toContain("secret_redis_pw");
      expect(msg).not.toContain(testKey);
    }

    const fetchSpy = vi.fn(async () => {
      throw new Error("Unexpected upstream HTTP request while Redis quota is down");
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    process.env.SUPPLIER_ADAPTER_MODE = "http";
    process.env.SUPPLIER_API_DOCS_VERIFIED = "true";
    process.env.ENABLE_LIVE_SUPPLIER_PURCHASES = "true";
    process.env.SUPPLIER_LIVE_CONTRACT_CONFIRMED = "true";
    process.env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED = "true";
    process.env.SUPPLIER_CURRENCY = "USD";
    process.env.SUPPLIER_BALANCE_JSON_PATH = "balance";
    process.env.SUPPLIER_CONNECTION_CODE = testConn;
    process.env.REDIS_URL = deadRedisUrl;
    process.env.SUPPLIER_RATE_LIMIT_RPS = "0.45";
    resetEnvCache();
    resetSharedSupplierAdapter();

    const adapter = createSupplierAdapter();
    const auth = await adapter.authenticate();
    expect(auth.ok).toBe(false);
    await expect(adapter.listProducts()).rejects.toThrow(/Shared supplier quota unavailable/);
    await expect(adapter.getBalance()).rejects.toThrow(/Shared supplier quota unavailable/);
    const purchaseRes = await adapter.createOrder({
      supplierProductId: "sku_test_1",
      quantity: 1,
      buyerInfo: "@p06_buyer",
      idempotencyKey: "idem_p06_redis_down_1",
      expectedMaxUnitCostUsd: 10
    });
    expect(purchaseRes.outcome).toBe("DEFINITIVE_FAILURE");
    expect(purchaseRes.errorCode).toBe("PRE_PURCHASE_READ_FAILED");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("checks Redis readiness in GET /api/health when QUEUE_MODE=bullmq and preserves inline dev behavior", async () => {
    const pg = await startEmbeddedPostgres();
    await pg.applyMigrations();
    await disconnectPrisma();
    const deadPort = await getUnreachableLocalPort();

    try {
      process.env.DATABASE_URL = pg.databaseUrl;
      process.env.REDIS_URL = `redis://:pw_health_hidden@127.0.0.1:${deadPort}`;
      process.env.QUEUE_MODE = "bullmq";
      resetEnvCache();
      closeSharedQuotaRedis();

      const { GET } = await import("../../apps/web/src/app/api/health/route.js");
      const failRes = await GET(new NextRequest("http://localhost:3000/api/health"));
      expect(failRes.status).toBe(503);
      expect(failRes.headers.get("cache-control")).toContain("no-store");
      const failBody = (await failRes.json()) as Record<string, unknown>;
      expect(failBody).toEqual({
        ok: false,
        service: "tindiovault-web",
        error: "Readiness check failed"
      });
      expect(JSON.stringify(failBody)).not.toContain("pw_health_hidden");

      process.env.QUEUE_MODE = "inline";
      resetEnvCache();
      const okRes = await GET(new NextRequest("http://localhost:3000/api/health"));
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as Record<string, unknown>;
      expect(Object.keys(okBody).sort()).toEqual(["ok", "service", "timestamp"]);
    } finally {
      await disconnectPrisma();
      await pg.stop();
    }
  });

  it("enforces runtime factory-only supplier construction and p06-staging-init non-empty DB refusal", async () => {
    for (const dir of ["apps/bot/src", "apps/web/src", "apps/worker/src"]) {
      for (const file of walkFiles(dir)) {
        const src = readFileSync(file, "utf8");
        expect(src, `${file} must construct supplier adapters only via factory`).not.toMatch(
          /\bnew\s+(StockLaraAdapter|HttpStockLaraAdapter)\b/
        );
        if (!file.replace(/\\/g, "/").endsWith("apps/worker/src/locks.ts")) {
          expect(src, `${file} must not reference legacy rate limit acquirer hooks`).not.toMatch(
            /\b(setSupplierRateLimitAcquirer|acquireDistributedRateLimit)\b/
          );
        }
      }
    }

    const blocked = spawnSync(process.execPath, ["scripts/p06-staging-init.mjs"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        ...validMockStagingEnv(),
        P06_INIT_APPROVED: "false"
      }
    });
    expect(blocked.status).toBe(1);
    expect(`${blocked.stdout}\n${blocked.stderr}`).not.toContain("fixturepass");

    const pg = await startEmbeddedPostgres();
    await pg.applyMigrations();
    await disconnectPrisma();
    process.env.DATABASE_URL = pg.databaseUrl;
    const prisma = getPrisma();
    try {
      await seedDatabase(prisma);
      await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "_prisma_migrations" (id TEXT PRIMARY KEY)');
      const [{ db: actualDbName }] = await prisma.$queryRawUnsafe<Array<{ db: string }>>(
        "SELECT current_database() AS db"
      );
      expect(actualDbName).not.toBe("tindiovault_staging");
      await expect(inspectExistingStagingDatabase(prisma, "tindiovault_staging")).rejects.toThrow(
        /Wrong staging database identity/
      );
      await expect(inspectExistingStagingDatabase(prisma, actualDbName)).resolves.toEqual({
        empty: false
      });

      await prisma.businessSetting.update({
        where: { id: "default" },
        data: { livePaymentsEnabled: true }
      });
      await expect(inspectExistingStagingDatabase(prisma, actualDbName)).rejects.toThrow(
        /Non-mock staging data detected/
      );
      await prisma.businessSetting.update({
        where: { id: "default" },
        data: { livePaymentsEnabled: false }
      });

      await prisma.$executeRawUnsafe("DROP TABLE IF EXISTS \"_prisma_migrations\" CASCADE");
      await prisma.$executeRawUnsafe("CREATE TABLE foreign_app_table (id INT)");
      await expect(inspectExistingStagingDatabase(prisma, actualDbName)).rejects.toThrow(
        /Unexpected non-empty database/
      );
    } finally {
      await disconnectPrisma();
      await pg.stop();
    }
  });

  it("requires isolated hosted-test mode and a nonempty unique tester allowlist", () => {
    const opts = {
      TINDIOVAULT_HOSTED_TEST: "true",
      BOT_MODE: "webhook",
      STAGING_TESTER_TELEGRAM_IDS: "88001,88002"
    };
    const parsed = parseEnv(validMockStagingEnv(opts));
    expect(parsed.TINDIOVAULT_HOSTED_TEST).toBe(true);
    expect(isHostedTester("88001", parsed)).toBe(true);
    expect(isHostedTester("99999", parsed)).toBe(false);

    for (const override of [
      { STAGING_TESTER_TELEGRAM_IDS: "" },
      { STAGING_TESTER_TELEGRAM_IDS: "88001,88001" },
      { STAGING_TESTER_TELEGRAM_IDS: "0" },
      { STAGING_TESTER_TELEGRAM_IDS: "88001,bad_id" },
      { STAGING_TESTER_TELEGRAM_IDS: Array.from({ length: 21 }, (_, i) => String(1000 + i)).join(",") },
      { BOT_MODE: "polling" },
      { ADMIN_TELEGRAM_CHAT_IDS: "88001" },
      { TINDIOVAULT_MOCK_STAGING: "false" },
      { ENABLE_LIVE_PAYMENTS: "true" },
      { TELEGRAM_WEBHOOK_SECRET: "short-secret-under-32" },
      { DATABASE_URL: "postgresql://x:y@localhost/production" }
    ]) {
      expect(() => parseEnv(validMockStagingEnv({ ...opts, ...override }))).toThrow();
    }
  });

  it("enforces middleware 404/noindex in hosted-test mode while preserving non-hosted routes", async () => {
    const { middleware } = await import("../../apps/web/src/middleware.js");

    process.env.TINDIOVAULT_HOSTED_TEST = "false";
    const normalAdmin = middleware(new NextRequest("http://localhost:3000/admin/login"));
    expect(normalAdmin.status).toBe(200);
    expect(normalAdmin.headers.get("x-robots-tag")).toBeNull();

    const normalHome = middleware(new NextRequest("http://localhost:3000/"));
    expect(normalHome.status).toBe(200);
    expect(normalHome.headers.get("x-robots-tag")).toBeNull();

    process.env.TINDIOVAULT_HOSTED_TEST = "true";
    for (const adminPath of ["/admin", "/admin/login", "/api/admin/overview", "/api/admin/auth/login"]) {
      const blocked = middleware(new NextRequest(`http://localhost:3000${adminPath}`));
      expect(blocked.status).toBe(404);
      expect(blocked.headers.get("cache-control")).toContain("no-store");
      expect(blocked.headers.get("x-robots-tag")).toContain("noindex");
    }

    for (const publicPath of ["/", "/miniapp"]) {
      const res = middleware(new NextRequest(`http://localhost:3000${publicPath}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("x-robots-tag")).toContain("noindex");
    }
  });

  it("recovers cached webhook bot initialization on failure and blocks unapproved p07-test-bot CLI calls", async () => {
    const cliBlocked = spawnSync(process.execPath, ["scripts/p07-test-bot.mjs", "configure"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        P07_TEST_BOT_CONFIRMED: "false",
        P07_BOT_TOKEN: "7123456789:AAH_private_bot_token_never_echo_1234",
        P07_TEST_BOT_USERNAME: "tindiovault_test_bot",
        P07_WEBHOOK_SECRET: "staging-telegram-webhook-secret-value-1234",
        P07_WEB_ORIGIN: "https://evil.example.com"
      }
    });
    expect(cliBlocked.status).toBe(1);
    expect(`${cliBlocked.stdout}\n${cliBlocked.stderr}`).not.toContain("AAH_private_bot_token_never_echo_1234");
    expect(`${cliBlocked.stdout}\n${cliBlocked.stderr}`).not.toContain("staging-telegram-webhook-secret-value-1234");

    vi.resetModules();
    let attempt = 0;
    const handleUpdate = vi.fn(async () => undefined);
    vi.doMock("@tindiovault/bot", () => ({
      createTelegramBot: vi.fn(() => ({
        init: vi.fn(async () => {
          attempt += 1;
          if (attempt === 1) {
            throw new Error("Simulated cold-start Telegram init failure");
          }
        }),
        handleUpdate
      }))
    }));

    try {
      Object.assign(
        process.env,
        validMockStagingEnv({
          TINDIOVAULT_HOSTED_TEST: "true",
          BOT_MODE: "webhook",
          STAGING_TESTER_TELEGRAM_IDS: "88001"
        })
      );
      resetEnvCache();

      const { POST } = await import("../../apps/web/src/app/api/telegram/webhook/route.js");
      const req = () =>
        new NextRequest("http://localhost:3000/api/telegram/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-telegram-bot-api-secret-token": "staging-telegram-webhook-secret-value-1234"
          },
          body: JSON.stringify({ update_id: 901, message: { text: "/start" } })
        });

      const firstRes = await POST(req());
      expect(firstRes.status).toBe(500);
      expect(handleUpdate).not.toHaveBeenCalled();

      const secondRes = await POST(req());
      expect(secondRes.status).toBe(200);
      expect(attempt).toBe(2);
      expect(handleUpdate).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock("@tindiovault/bot");
      vi.resetModules();
    }
  });
});
