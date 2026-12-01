import { getEnv } from "../config/env.js";
import { HttpStockLaraAdapter, type StockLaraVerifiedApiSpec } from "./http-adapter.js";
import { MockStockLaraAdapter } from "./mock-adapter.js";
import type { SupplierAdapter } from "./types.js";

let sharedMockAdapter: MockStockLaraAdapter | null = null;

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

  return new HttpStockLaraAdapter({
    baseUrl: env.SUPPLIER_API_BASE_URL,
    apiKey: env.SUPPLIER_API_KEY,
    apiSecret: env.SUPPLIER_API_SECRET,
    webhookSecret: env.SUPPLIER_WEBHOOK_SECRET,
    rateLimitRps: env.SUPPLIER_RATE_LIMIT_RPS,
    timeoutMs: env.SUPPLIER_TIMEOUT_MS,
    docsVerified: env.SUPPLIER_API_DOCS_VERIFIED,
    livePurchasesEnabled: env.ENABLE_LIVE_SUPPLIER_PURCHASES,
    verifiedSpec: options?.verifiedSpec
  });
}

export function resetSharedSupplierAdapter(): void {
  sharedMockAdapter = null;
}
