import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  SupplierAdapter,
  SupplierAdapterHealth,
  SupplierBalanceDTO,
  SupplierCreateOrderInput,
  SupplierCreateOrderResult,
  SupplierOrderStatusResult,
  SupplierProductDTO
} from "./types.js";
import { CircuitBreaker, TokenBucketRateLimiter, safeRetryReadOnly } from "./resilience.js";

/**
 * Verified endpoint specification contract.
 * Intentionally left unpopulated until official Stock Lara supplier API documentation
 * is supplied and verified by the project owner. Do NOT guess or invent endpoints.
 */
export interface StockLaraVerifiedApiSpec {
  authEndpoint?: { method: "GET" | "POST"; path: string };
  balanceEndpoint: { method: "GET"; path: string; parseBalanceUsd: (json: unknown) => number };
  productsEndpoint: {
    method: "GET";
    path: string;
    parseProducts: (json: unknown) => SupplierProductDTO[];
  };
  stockEndpoint: {
    method: "GET";
    buildPath: (supplierProductId: string) => string;
    parseStock: (json: unknown) => number;
  };
  createOrderEndpoint: {
    method: "POST";
    path: string;
    supportsIdempotencyKeyHeader: boolean;
    buildBody: (input: SupplierCreateOrderInput) => Record<string, unknown>;
    parseResult: (json: unknown) => SupplierCreateOrderResult;
  };
  orderStatusEndpoint: {
    method: "GET";
    buildPath: (params: { supplierOrderId?: string; idempotencyKey: string }) => string;
    parseStatus: (json: unknown) => SupplierOrderStatusResult;
  };
}

export class UnverifiedSupplierSpecError extends Error {
  constructor(
    message = "Stock Lara live HTTP adapter is disabled because official supplier API documentation endpoints have not been verified."
  ) {
    super(message);
  }
}

export interface HttpStockLaraAdapterOptions {
  baseUrl: string;
  apiKey: string;
  apiSecret?: string;
  webhookSecret: string;
  rateLimitRps: number;
  timeoutMs: number;
  docsVerified: boolean;
  livePurchasesEnabled: boolean;
  verifiedSpec?: StockLaraVerifiedApiSpec;
}

export class HttpStockLaraAdapter implements SupplierAdapter {
  readonly mode = "http" as const;
  private readonly rateLimiter: TokenBucketRateLimiter;
  private readonly circuitBreaker = new CircuitBreaker(5, 30_000);

  constructor(private readonly opts: HttpStockLaraAdapterOptions) {
    this.rateLimiter = new TokenBucketRateLimiter(opts.rateLimitRps);
  }

  supportsIdempotentCreate(): boolean {
    return Boolean(this.opts.verifiedSpec?.createOrderEndpoint.supportsIdempotencyKeyHeader);
  }

  private assertSpecReady(isPurchase = false): StockLaraVerifiedApiSpec {
    if (!this.opts.docsVerified || !this.opts.verifiedSpec) {
      throw new UnverifiedSupplierSpecError();
    }
    if (!this.opts.baseUrl || !this.opts.apiKey) {
      throw new UnverifiedSupplierSpecError(
        "SUPPLIER_API_BASE_URL and SUPPLIER_API_KEY must be configured before using HTTP adapter"
      );
    }
    if (isPurchase && !this.opts.livePurchasesEnabled) {
      throw new UnverifiedSupplierSpecError(
        "Live supplier purchases are blocked while ENABLE_LIVE_SUPPLIER_PURCHASES=false"
      );
    }
    return this.opts.verifiedSpec;
  }

  private async requestJson(
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>,
    extraHeaders?: Record<string, string>
  ): Promise<{ status: number; json: unknown }> {
    await this.rateLimiter.acquire();
    this.circuitBreaker.assertReady();

    const url = `${this.opts.baseUrl.replace(/\/$/, "")}${path}`;
    const res = await fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.opts.apiKey}`,
        ...(extraHeaders ?? {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.opts.timeoutMs)
    });

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { rawText: text };
    }

    if (res.status >= 500) {
      this.circuitBreaker.recordFailure(`HTTP ${res.status}`);
    } else if (res.ok) {
      this.circuitBreaker.recordSuccess();
    }

    return { status: res.status, json: parsed };
  }

  async authenticate(): Promise<{ ok: boolean; message: string }> {
    try {
      const spec = this.assertSpecReady(false);
      if (!spec.authEndpoint) {
        await this.getBalance();
        return { ok: true, message: "Verified supplier API reachable" };
      }
      const res = await this.requestJson(spec.authEndpoint.method, spec.authEndpoint.path);
      return {
        ok: res.status >= 200 && res.status < 300,
        message: res.status < 300 ? "Authenticated" : `Auth HTTP ${res.status}`
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Supplier authentication failed"
      };
    }
  }

  async getBalance(): Promise<SupplierBalanceDTO> {
    const spec = this.assertSpecReady(false);
    return safeRetryReadOnly(async () => {
      const res = await this.requestJson(spec.balanceEndpoint.method, spec.balanceEndpoint.path);
      if (res.status >= 400) {
        throw new Error(`Supplier balance request failed with HTTP ${res.status}`);
      }
      return {
        availableBalanceUsd: spec.balanceEndpoint.parseBalanceUsd(res.json),
        currency: "USD",
        updatedAt: new Date()
      };
    });
  }

  async listProducts(): Promise<SupplierProductDTO[]> {
    const spec = this.assertSpecReady(false);
    return safeRetryReadOnly(async () => {
      const res = await this.requestJson(spec.productsEndpoint.method, spec.productsEndpoint.path);
      if (res.status >= 400) {
        throw new Error(`Supplier product list failed with HTTP ${res.status}`);
      }
      return spec.productsEndpoint.parseProducts(res.json);
    });
  }

  async getProductStock(supplierProductId: string) {
    const spec = this.assertSpecReady(false);
    return safeRetryReadOnly(async () => {
      const res = await this.requestJson(
        spec.stockEndpoint.method,
        spec.stockEndpoint.buildPath(supplierProductId)
      );
      if (res.status >= 400) {
        throw new Error(`Supplier stock check failed with HTTP ${res.status}`);
      }
      const stock = spec.stockEndpoint.parseStock(res.json);
      return {
        supplierProductId,
        stock,
        available: stock > 0
      };
    });
  }

  async createOrder(input: SupplierCreateOrderInput): Promise<SupplierCreateOrderResult> {
    const spec = this.assertSpecReady(true);

    try {
      const headers = spec.createOrderEndpoint.supportsIdempotencyKeyHeader
        ? { "Idempotency-Key": input.idempotencyKey }
        : undefined;
      const res = await this.requestJson(
        spec.createOrderEndpoint.method,
        spec.createOrderEndpoint.path,
        spec.createOrderEndpoint.buildBody(input),
        headers
      );

      // Ambiguous upstream errors MUST become UNCERTAIN and never auto-retry
      if (res.status >= 500 || res.status === 429) {
        return {
          outcome: "UNCERTAIN",
          errorCode: `HTTP_${res.status}`,
          errorMessage: `Supplier returned ambiguous HTTP ${res.status}; reconciliation required`,
          httpStatus: res.status
        };
      }

      if (res.status >= 400) {
        return {
          outcome: "DEFINITIVE_FAILURE",
          errorCode: `HTTP_${res.status}`,
          errorMessage: `Supplier rejected order with HTTP ${res.status}`,
          httpStatus: res.status
        };
      }

      return spec.createOrderEndpoint.parseResult(res.json);
    } catch (err) {
      // Network timeout / socket error => UNCERTAIN (never auto-retry)
      const message = err instanceof Error ? err.message : "Network error";
      this.circuitBreaker.recordFailure(message);
      return {
        outcome: "UNCERTAIN",
        errorCode: "NETWORK_UNCERTAIN",
        errorMessage: `Ambiguous transport failure during supplier purchase: ${message}`
      };
    }
  }

  async getOrderStatus(params: {
    supplierOrderId?: string;
    idempotencyKey: string;
  }): Promise<SupplierOrderStatusResult> {
    const spec = this.assertSpecReady(false);
    return safeRetryReadOnly(async () => {
      const res = await this.requestJson(
        spec.orderStatusEndpoint.method,
        spec.orderStatusEndpoint.buildPath(params)
      );
      if (res.status === 404) {
        return { found: false, status: "NOT_FOUND" };
      }
      if (res.status >= 400) {
        throw new Error(`Supplier order status failed with HTTP ${res.status}`);
      }
      return spec.orderStatusEndpoint.parseStatus(res.json);
    });
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
    if (!signatureHeader || !this.opts.webhookSecret) return false;
    const expected = createHmac("sha256", this.opts.webhookSecret).update(rawBody).digest("hex");
    const a = Buffer.from(signatureHeader, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  }

  getHealth(): SupplierAdapterHealth {
    const snap = this.circuitBreaker.snapshot();
    return {
      mode: "http",
      configured: Boolean(this.opts.baseUrl && this.opts.apiKey),
      docsVerified: this.opts.docsVerified,
      livePurchasesEnabled: this.opts.livePurchasesEnabled,
      circuitState: snap.state,
      consecutiveFailures: snap.consecutiveFailures,
      lastError: snap.lastError
    };
  }
}
