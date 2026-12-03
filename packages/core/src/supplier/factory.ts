import { getEnv } from "../config/env.js";
import { resolveStockLaraCredentials } from "./credentials.js";
import type { StockLaraVerifiedApiSpec } from "./http-adapter.js";
import { MockStockLaraAdapter } from "./mock-adapter.js";
import { StockLaraAdapter, type DistributedAcquireFn } from "./stock-lara-adapter.js";
import type { SupplierAdapter } from "./types.js";

let sharedMockAdapter: MockStockLaraAdapter | null = null;
let sharedLiveAdapter: StockLaraAdapter | null = null;
let registeredAcquireRateLimit: DistributedAcquireFn | undefined;

export function setSupplierRateLimitAcquirer(fn?: DistributedAcquireFn): void {
  registeredAcquireRateLimit = fn;
  sharedLiveAdapter = null;
}

export function createSupplierAdapter(options?: {
  verifiedSpec?: StockLaraVerifiedApiSpec;
  forceMock?: boolean;
}): SupplierAdapter {
  const env = getEnv();
  if (options?.forceMock || env.SUPPLIER_ADAPTER_MODE === "mock") {
    if (!sharedMockAdapter) {
      sharedMockAdapter = new MockStockLaraAdapter({
        rateLimitRps: env.SUPPLIER_RATE_LIMIT_RPS,
        webhookSecret: env.SUPPLIER_WEBHOOK_SECRET
      });
    }
    return sharedMockAdapter;
  }

  if (!sharedLiveAdapter) {
    sharedLiveAdapter = new StockLaraAdapter({
      credentials: resolveStockLaraCredentials({
        connectionCode: env.SUPPLIER_CONNECTION_CODE,
        baseUrl: env.SUPPLIER_API_BASE_URL,
        apiKey: env.SUPPLIER_API_KEY
      }),
      docsVerified: env.SUPPLIER_API_DOCS_VERIFIED,
      livePurchasesEnabled: env.ENABLE_LIVE_SUPPLIER_PURCHASES,
      contractConfirmed: env.SUPPLIER_LIVE_CONTRACT_CONFIRMED,
      currency: env.SUPPLIER_CURRENCY,
      balanceJsonPath: env.SUPPLIER_BALANCE_JSON_PATH,
      timeoutMs: env.SUPPLIER_TIMEOUT_MS,
      rateLimitRps: Math.min(env.SUPPLIER_RATE_LIMIT_RPS, 0.45),
      webhookSecret: env.SUPPLIER_WEBHOOK_SECRET,
      acquireRateLimit: registeredAcquireRateLimit
    });
  }

  return sharedLiveAdapter;
}

export function resetSharedSupplierAdapter(): void {
  sharedMockAdapter = null;
  sharedLiveAdapter = null;
}
