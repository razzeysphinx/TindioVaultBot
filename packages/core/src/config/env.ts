import { z } from "zod";

const booleanString = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_BRAND_NAME: z.string().min(2).default("TindioVault"),
    APP_SUPPORT_HANDLE: z.string().min(2).default("@TindioVaultSupport"),
    NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
    NEXT_PUBLIC_MINIAPP_URL: z.string().url().default("http://localhost:3000/miniapp"),

    ENABLE_LIVE_PAYMENTS: booleanString,
    ENABLE_LIVE_SUPPLIER_PURCHASES: booleanString,
    SUPPLIER_ADAPTER_MODE: z.enum(["mock", "http"]).default("mock"),
    SUPPLIER_API_DOCS_VERIFIED: booleanString,

    DATABASE_URL: z
      .string()
      .min(1)
      .default("postgresql://postgres:postgres@localhost:5432/tindiovault?schema=public"),
    DIRECT_URL: z.string().optional(),
    REDIS_URL: z.string().default("redis://localhost:6379"),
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
    if (env.NODE_ENV === "production" && env.ALLOW_DEV_INITDATA_BYPASS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ALLOW_DEV_INITDATA_BYPASS"],
        message: "ALLOW_DEV_INITDATA_BYPASS cannot be enabled in production"
      });
    }

    if (env.ENABLE_LIVE_SUPPLIER_PURCHASES) {
      if (!env.SUPPLIER_API_DOCS_VERIFIED) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["SUPPLIER_API_DOCS_VERIFIED"],
          message:
            "ENABLE_LIVE_SUPPLIER_PURCHASES requires SUPPLIER_API_DOCS_VERIFIED=true"
        });
      }
      if (env.SUPPLIER_ADAPTER_MODE !== "http") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["SUPPLIER_ADAPTER_MODE"],
          message: "ENABLE_LIVE_SUPPLIER_PURCHASES requires SUPPLIER_ADAPTER_MODE=http"
        });
      }
      if (!env.SUPPLIER_API_BASE_URL || !env.SUPPLIER_API_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["SUPPLIER_API_BASE_URL"],
          message: "Live supplier mode requires SUPPLIER_API_BASE_URL and SUPPLIER_API_KEY"
        });
      }
    }

    const isNextBuildPhase = process.env.NEXT_PHASE === "phase-production-build";

    if (
      !isNextBuildPhase &&
      env.NODE_ENV === "production" &&
      env.DELIVERY_ENCRYPTION_KEY ===
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DELIVERY_ENCRYPTION_KEY"],
        message: "Default dev DELIVERY_ENCRYPTION_KEY is forbidden in production"
      });
    }

    if (
      !isNextBuildPhase &&
      env.NODE_ENV === "production" &&
      env.ADMIN_SESSION_SECRET.startsWith("dev-only-")
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ADMIN_SESSION_SECRET"],
        message: "Default dev ADMIN_SESSION_SECRET is forbidden in production"
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function parseEnv(rawEnv: Record<string, string | undefined> = process.env): AppEnv {
  return envSchema.parse(rawEnv);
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
