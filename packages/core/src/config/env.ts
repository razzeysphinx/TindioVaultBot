import { z } from "zod";
import { redactString } from "../security/redact.js";
import { resolveStockLaraCredentials } from "../supplier/credentials.js";

const booleanString = z
  .enum(["true", "false"])
  .transform((v) => v === "true")
  .default(false);

const FORBIDDEN_PROD_BOT_TOKENS = new Set([
  "0000000000:REPLACE_WITH_DEV_BOT_TOKEN"
]);

const telegramCommunityUrl = z.string().trim().max(256).default("").refine(value => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "t.me" && !url.port && !url.username && !url.password && !url.search && !url.hash &&
      /^\/(?:[A-Za-z0-9_]{5,32}|\+[A-Za-z0-9_-]{8,128})$/.test(url.pathname);
  } catch { return false; }
}, "Use a Telegram channel/group https://t.me link, or leave empty");

const FORBIDDEN_PROD_SECRETS = new Set([
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "dev-only-admin-session-secret-replace-before-production-0001",
  "replace-with-64-char-random-admin-session-secret-for-dev-only",
  "dev-webhook-secret-change-me-123456",
  "replace-with-32-plus-char-random-webhook-secret",
  "dev-supplier-webhook-secret-123456",
  "replace-with-32-plus-char-supplier-webhook-secret",
  "ChangeMe!DevOnly123"
]);

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    TINDIOVAULT_MOCK_STAGING: booleanString,
    TINDIOVAULT_HOSTED_TEST: booleanString,
    TINDIOVAULT_OWNER_PILOT: booleanString,
    DISABLE_PUBLIC_ADMIN: booleanString,
    PILOT_OWNER_TELEGRAM_ID: z.string().default(""),
    PILOT_EXPIRES_AT: z.string().default(""),
    P08_TEST_ALLOW_MISSING_ORIGIN: booleanString,
    STAGING_TESTER_TELEGRAM_IDS: z.string().max(2048).default(""),
    APP_BRAND_NAME: z.string().min(2).default("TindioVault"),
    APP_SUPPORT_HANDLE: z.string().min(2).default("@TindioVaultSupport"),
    APP_UPDATES_URL: telegramCommunityUrl,
    APP_COMMUNITY_URL: telegramCommunityUrl,
    NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
    NEXT_PUBLIC_MINIAPP_URL: z.string().url().default("http://localhost:3000/miniapp"),

    ENABLE_LIVE_PAYMENTS: booleanString,
    ENABLE_TELEGRAM_LEDGER_READS: booleanString,
    ENABLE_LIVE_SUPPLIER_PURCHASES: booleanString,
    SUPPLIER_ADAPTER_MODE: z
      .enum(["mock", "http"], { error: "Expected 'mock' or 'http'" })
      .default("mock"),
    SUPPLIER_API_DOCS_VERIFIED: booleanString,
    SUPPLIER_CONNECTION_CODE: z.string().default(""),
    SUPPLIER_CURRENCY: z
      .enum(["", "USD"], { error: "Expected '' or 'USD'" })
      .default(""),
    SUPPLIER_BALANCE_JSON_PATH: z.string().default(""),
    SUPPLIER_LIVE_CONTRACT_CONFIRMED: booleanString,
    SUPPLIER_CATALOG_COMPLETE_CONFIRMED: booleanString,
    SUPPLIER_MAX_CATALOG_AGE_SECONDS: z.coerce.number().int().min(60).max(1800).default(600),

    DATABASE_URL: z
      .string()
      .min(1)
      .default("postgresql://postgres:postgres@127.0.0.1:5432/tindiovault?schema=public"),
    DIRECT_URL: z.string().optional(),
    REDIS_URL: z.string().default("redis://127.0.0.1:6379"),
    QUEUE_MODE: z.enum(["inline", "bullmq"]).default("inline"),

    BOT_TOKEN: z
      .string()
      .min(10)
      .default("0000000000:REPLACE_WITH_DEV_BOT_TOKEN"),
    BOT_MODE: z.enum(["polling", "webhook"]).default("polling"),
    TELEGRAM_WEBHOOK_SECRET: z
      .string()
      .min(16)
      .default("dev-webhook-secret-change-me-123456"),
    ADMIN_TELEGRAM_CHAT_IDS: z.string().default(""),
    ALLOW_DEV_INITDATA_BYPASS: booleanString,
    MINIAPP_INITDATA_MAX_AGE_SECONDS: z.coerce.number().int().positive().default(3600),

    SUPPLIER_API_BASE_URL: z.string().default(""),
    SUPPLIER_API_KEY: z.string().default(""),
    SUPPLIER_API_SECRET: z.string().default(""),
    SUPPLIER_WEBHOOK_SECRET: z
      .string()
      .min(16)
      .default("dev-supplier-webhook-secret-123456"),
    SUPPLIER_RATE_LIMIT_RPS: z.coerce.number().positive().max(100).default(5),
    SUPPLIER_TIMEOUT_MS: z.coerce.number().int().positive().max(60000).default(10000),

    DELIVERY_ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, "DELIVERY_ENCRYPTION_KEY must be a 64-char hex key")
      .default("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
    ADMIN_SESSION_SECRET: z
      .string()
      .min(32, "ADMIN_SESSION_SECRET must be at least 32 characters")
      .default("dev-only-admin-session-secret-replace-before-production-0001"),
    ADMIN_SEED_EMAIL: z.string().email().default("admin@tindiovault.local"),
    ADMIN_SEED_PASSWORD: z.string().min(8).default("ChangeMe!DevOnly123"),

    DEFAULT_XTR_USD_PAYOUT_RATE: z.coerce.number().positive().max(1).default(0.013),
    DEFAULT_SUPPLIER_FX_TO_USD: z.coerce.number().positive().default(1.0),
    DEFAULT_MONTHLY_HOSTING_COST_USD: z.coerce.number().nonnegative().default(25.0),
    DEFAULT_LOW_SUPPLIER_BALANCE_USD: z.coerce.number().nonnegative().default(50.0)
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && env.ENABLE_LIVE_PAYMENTS &&
        !env.TINDIOVAULT_OWNER_PILOT && !env.TINDIOVAULT_HOSTED_TEST && !env.DISABLE_PUBLIC_ADMIN) {
      ctx.addIssue({ code: "custom", path: ["DISABLE_PUBLIC_ADMIN"], message: "Public live payments require independent admin route protection" });
    }
    if (env.TINDIOVAULT_OWNER_PILOT && (
      !/^[1-9][0-9]{0,15}$/.test(env.PILOT_OWNER_TELEGRAM_ID) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(env.PILOT_EXPIRES_AT) ||
      !Number.isFinite(Date.parse(env.PILOT_EXPIRES_AT)) ||
      Date.parse(env.PILOT_EXPIRES_AT) > Date.now() + 24 * 60 * 60 * 1000 ||
      env.TINDIOVAULT_HOSTED_TEST || env.TINDIOVAULT_MOCK_STAGING ||
      env.SUPPLIER_ADAPTER_MODE !== "http" || env.QUEUE_MODE !== "bullmq" ||
      env.BOT_MODE !== "webhook" || env.ALLOW_DEV_INITDATA_BYPASS
    )) ctx.addIssue({ code: "custom", path: ["TINDIOVAULT_OWNER_PILOT"], message: "Owner pilot requires one owner, UTC expiry, HTTP supplier, durable queue and webhook mode without mock/test modes or authentication bypass" });
    if (env.NODE_ENV === "production" && env.P08_TEST_ALLOW_MISSING_ORIGIN) {
      ctx.addIssue({code:"custom",path:["P08_TEST_ALLOW_MISSING_ORIGIN"],message:"Test-only origin bypass forbidden in production"});
    }
    if (env.TINDIOVAULT_HOSTED_TEST) {
      const ids = env.STAGING_TESTER_TELEGRAM_IDS.split(",").map((v) => v.trim());
      let stagingDatabase = false;
      try {
        stagingDatabase = new URL(env.DATABASE_URL).pathname === "/tindiovault_staging";
      } catch {
        /* invalid URL fails below */
      }
      if (
        !env.TINDIOVAULT_MOCK_STAGING ||
        env.BOT_MODE !== "webhook" ||
        !stagingDatabase ||
        env.ADMIN_TELEGRAM_CHAT_IDS.trim() !== "" ||
        ids.length > 20 ||
        ids.some((id) => !/^[1-9][0-9]{0,15}$/.test(id)) ||
        new Set(ids).size !== ids.length ||
        !/^[A-Za-z0-9_-]{32,256}$/.test(env.TELEGRAM_WEBHOOK_SECRET)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["TINDIOVAULT_HOSTED_TEST"],
          message:
            "Hosted beta requires mock staging, webhook mode, isolated staging DB, unique tester IDs, no admin chat IDs and strong webhook secret"
        });
      }
    }

    if (
      env.TINDIOVAULT_MOCK_STAGING &&
      (env.NODE_ENV !== "production" ||
        env.QUEUE_MODE !== "bullmq" ||
        env.SUPPLIER_ADAPTER_MODE !== "mock" ||
        env.ENABLE_LIVE_PAYMENTS ||
        env.ENABLE_LIVE_SUPPLIER_PURCHASES ||
        env.ENABLE_TELEGRAM_LEDGER_READS ||
        env.SUPPLIER_API_DOCS_VERIFIED ||
        env.SUPPLIER_LIVE_CONTRACT_CONFIRMED ||
        env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED ||
        env.ALLOW_DEV_INITDATA_BYPASS ||
        Boolean(
          env.SUPPLIER_CONNECTION_CODE.trim() ||
            env.SUPPLIER_API_KEY.trim() ||
            env.SUPPLIER_API_BASE_URL.trim() ||
            env.SUPPLIER_API_SECRET.trim()
        ))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["TINDIOVAULT_MOCK_STAGING"],
        message:
          "Mock staging requires production runtime, durable queues, no supplier credentials and all live gates off"
      });
    }

    if (env.SUPPLIER_CONNECTION_CODE.trim() || env.SUPPLIER_ADAPTER_MODE === "http") {
      try {
        resolveStockLaraCredentials({
          connectionCode: env.SUPPLIER_CONNECTION_CODE,
          baseUrl: env.SUPPLIER_API_BASE_URL,
          apiKey: env.SUPPLIER_API_KEY
        });
      } catch {
        ctx.addIssue({
          code: "custom",
          path: ["SUPPLIER_CONNECTION_CODE"],
          message: "Invalid or conflicting Stock Lara credential configuration"
        });
      }
    }

    if (env.NODE_ENV === "production" && env.ALLOW_DEV_INITDATA_BYPASS) {
      ctx.addIssue({
        code: "custom",
        path: ["ALLOW_DEV_INITDATA_BYPASS"],
        message: "ALLOW_DEV_INITDATA_BYPASS cannot be enabled in production"
      });
    }

    if (
      env.ENABLE_LIVE_PAYMENTS &&
      (!env.ENABLE_LIVE_SUPPLIER_PURCHASES ||
        env.SUPPLIER_ADAPTER_MODE !== "http" ||
        env.QUEUE_MODE !== "bullmq")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["ENABLE_LIVE_PAYMENTS"],
        message: "Live payments require verified live supplier mode and durable queue"
      });
    }

    if (env.ENABLE_LIVE_SUPPLIER_PURCHASES) {
      if (!env.SUPPLIER_API_DOCS_VERIFIED) {
        ctx.addIssue({
          code: "custom",
          path: ["SUPPLIER_API_DOCS_VERIFIED"],
          message:
            "ENABLE_LIVE_SUPPLIER_PURCHASES requires SUPPLIER_API_DOCS_VERIFIED=true"
        });
      }
      if (env.SUPPLIER_ADAPTER_MODE !== "http") {
        ctx.addIssue({
          code: "custom",
          path: ["SUPPLIER_ADAPTER_MODE"],
          message: "ENABLE_LIVE_SUPPLIER_PURCHASES requires SUPPLIER_ADAPTER_MODE=http"
        });
      }
      if (
        !env.SUPPLIER_CONNECTION_CODE &&
        (!env.SUPPLIER_API_BASE_URL || !env.SUPPLIER_API_KEY)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["SUPPLIER_CONNECTION_CODE"],
          message:
            "Configure supplier credentials using a connection code or URL/key pair"
        });
      }
      if (
        !env.SUPPLIER_LIVE_CONTRACT_CONFIRMED ||
        env.SUPPLIER_CURRENCY !== "USD" ||
        !env.SUPPLIER_BALANCE_JSON_PATH ||
        !env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["SUPPLIER_LIVE_CONTRACT_CONFIRMED"],
          message:
            "Live supplier mode requires a verified contract, currency, balance path and complete catalog"
        });
      }
    }

    const isNextBuildPhase = process.env.NEXT_PHASE === "phase-production-build";

    if (!isNextBuildPhase && env.NODE_ENV === "production") {
      if (FORBIDDEN_PROD_SECRETS.has(env.DELIVERY_ENCRYPTION_KEY)) {
        ctx.addIssue({
          code: "custom",
          path: ["DELIVERY_ENCRYPTION_KEY"],
          message: "Default dev DELIVERY_ENCRYPTION_KEY is forbidden in production"
        });
      }

      if (
        FORBIDDEN_PROD_SECRETS.has(env.ADMIN_SESSION_SECRET) ||
        env.ADMIN_SESSION_SECRET.startsWith("dev-only-")
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["ADMIN_SESSION_SECRET"],
          message: "Default dev ADMIN_SESSION_SECRET is forbidden in production"
        });
      }

      if (
        FORBIDDEN_PROD_SECRETS.has(env.TELEGRAM_WEBHOOK_SECRET) ||
        env.TELEGRAM_WEBHOOK_SECRET.startsWith("dev-")
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["TELEGRAM_WEBHOOK_SECRET"],
          message: "Default TELEGRAM_WEBHOOK_SECRET is forbidden in production"
        });
      }

      if (
        FORBIDDEN_PROD_SECRETS.has(env.SUPPLIER_WEBHOOK_SECRET) ||
        env.SUPPLIER_WEBHOOK_SECRET.startsWith("dev-")
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["SUPPLIER_WEBHOOK_SECRET"],
          message: "Default SUPPLIER_WEBHOOK_SECRET is forbidden in production"
        });
      }

      if (FORBIDDEN_PROD_SECRETS.has(env.ADMIN_SEED_PASSWORD)) {
        ctx.addIssue({
          code: "custom",
          path: ["ADMIN_SEED_PASSWORD"],
          message: "Default ADMIN_SEED_PASSWORD is forbidden in production"
        });
      }

      if (
        FORBIDDEN_PROD_BOT_TOKENS.has(env.BOT_TOKEN) ||
        /replace_with/i.test(env.BOT_TOKEN) ||
        !/^\d{6,14}:[A-Za-z0-9_-]{25,}$/.test(env.BOT_TOKEN)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["BOT_TOKEN"],
          message: "BOT_TOKEN must be a valid non-placeholder Telegram bot token in production"
        });
      }

      if (
        !env.NEXT_PUBLIC_APP_URL.startsWith("https://") ||
        !env.NEXT_PUBLIC_MINIAPP_URL.startsWith("https://")
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["NEXT_PUBLIC_APP_URL"],
          message: "NEXT_PUBLIC_APP_URL and NEXT_PUBLIC_MINIAPP_URL must use HTTPS in production"
        });
      }

      if (!/^rediss?:\/\/.+/.test(env.REDIS_URL)) {
        ctx.addIssue({
          code: "custom",
          path: ["REDIS_URL"],
          message: "REDIS_URL must be a valid redis:// or rediss:// URI in production"
        });
      }
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function parseEnv(rawEnv: Record<string, string | undefined> = process.env): AppEnv {
  if (
    rawEnv.TINDIOVAULT_MOCK_STAGING === "true" &&
    (!rawEnv.DATABASE_URL?.trim() || !rawEnv.REDIS_URL?.trim())
  ) {
    throw new Error("Mock staging requires explicit database and Redis URLs");
  }
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    // Emit only variable names and sanitized validation messages — never expose raw env values.
    const summary = result.error.issues
      .map((issue) => {
        const cleanMsg = redactString(issue.message.replace(/,\s*received\s+['"][^'"]*['"]/gi, ""));
        return `${issue.path.join(".") || "ENV"}: ${cleanMsg}`;
      })
      .join("; ");
    throw new Error(`Environment validation failed: ${summary}`);
  }
  return result.data;
}

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export function getAdminChatIds(env: AppEnv = getEnv()): string[] {
  return env.ADMIN_TELEGRAM_CHAT_IDS.split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function isHostedTester(telegramId: string, env: AppEnv = getEnv()): boolean {
  if (env.TINDIOVAULT_OWNER_PILOT) return telegramId === env.PILOT_OWNER_TELEGRAM_ID;
  return (
    !env.TINDIOVAULT_HOSTED_TEST ||
    env.STAGING_TESTER_TELEGRAM_IDS.split(",").some((id) => id.trim() === telegramId)
  );
}

export function isPrivateStore(env: AppEnv = getEnv()): boolean {
  return env.TINDIOVAULT_HOSTED_TEST || env.TINDIOVAULT_OWNER_PILOT;
}

export function isAdminAccessDisabled(env: AppEnv = getEnv()): boolean {
  return isPrivateStore(env) || env.DISABLE_PUBLIC_ADMIN;
}
