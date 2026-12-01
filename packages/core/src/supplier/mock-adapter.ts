import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type {
  SupplierAdapter,
  SupplierAdapterHealth,
  SupplierBalanceDTO,
  SupplierCreateOrderInput,
  SupplierCreateOrderResult,
  SupplierOrderStatusResult,
  SupplierProductDTO
} from "./types.js";
import { CircuitBreaker, TokenBucketRateLimiter } from "./resilience.js";

export type MockFaultMode =
  | "normal"
  | "outage"
  | "out_of_stock"
  | "uncertain_timeout"
  | "uncertain_then_reconcile_fulfilled"
  | "uncertain_then_reconcile_failed"
  | "low_balance";

interface MockOrderRecord {
  supplierOrderId: string;
  idempotencyKey: string;
  status: "FULFILLED" | "PROCESSING" | "FAILED";
  deliveryPayload?: Record<string, unknown>;
  deliverySummary?: string;
  unitCostDecimal: number;
  reason?: string;
}

const DEFAULT_MOCK_CATALOG: SupplierProductDTO[] = [
  {
    supplierProductId: "MOCK-SL-101",
    skuHint: "TV-DEV-JETBRAINS-1M",
    title: "JetBrains All Products Pack — 1 Month Voucher",
    categorySlug: "developer-tools",
    categoryName: "Developer Tools",
    shortDescription: "Official 30-day activation voucher for JetBrains desktop IDEs.",
    description:
      "Instant digital activation code redeemable on your personal JetBrains account. Valid worldwide with 30-day replacement warranty.",
    deliveryInstructions: "Redeem at account.jetbrains.com/voucher within 7 days of delivery.",
    warrantyTerms: "30-day warranty against invalid or already-redeemed voucher codes.",
    supplierCostDecimal: 8.5,
    supplierCurrency: "USD",
    stock: 42
  },
  {
    supplierProductId: "MOCK-SL-102",
    skuHint: "TV-SEC-PROTON-3M",
    title: "Privacy Shield VPN Plus — 3 Month Key",
    categorySlug: "security-vpn",
    categoryName: "Security & Privacy",
    shortDescription: "Multi-device WireGuard VPN voucher for up to 10 devices.",
    description:
      "Redeemable subscription voucher providing high-speed encrypted routing across 65+ regions without logging.",
    deliveryInstructions: "Apply code under Billing > Gift Voucher in your account settings.",
    warrantyTerms: "Full 90-day replacement guarantee via TindioVault /paysupport.",
    supplierCostDecimal: 6.2,
    supplierCurrency: "USD",
    stock: 28
  },
  {
    supplierProductId: "MOCK-SL-103",
    skuHint: "TV-MED-DESIGNPRO-1M",
    title: "Studio Vector Pro — 1 Month Seat Code",
    categorySlug: "streaming-media",
    categoryName: "Media & Creative",
    shortDescription: "Commercial vector and UI prototyping workspace pass.",
    description:
      "Single-seat 30-day activation key for cloud design collaboration and SVG asset export.",
    deliveryInstructions: "Paste activation token in Workspace Plan > Redeem License.",
    warrantyTerms: "30-day guarantee on unused license activation.",
    supplierCostDecimal: 5.0,
    supplierCurrency: "USD",
    stock: 16
  },
  {
    supplierProductId: "MOCK-SL-104",
    skuHint: "TV-GFT-CLOUDCREDIT-10",
    title: "Cloud Sandbox $10 Starter Voucher",
    categorySlug: "gift-vouchers",
    categoryName: "Digital Vouchers",
    shortDescription: "Instant $10 developer sandbox credit code.",
    description:
      "Prepaid digital voucher adding $10 compute credit to eligible developer accounts.",
    deliveryInstructions: "Enter promo voucher in Billing > Credits.",
    warrantyTerms: "Guaranteed valid on issuance.",
    supplierCostDecimal: 7.4,
    supplierCurrency: "USD",
    stock: 0
  },
  {
    supplierProductId: "MOCK-SL-999",
    skuHint: "TV-UNAUTH-GRAY-KEY",
    title: "Unverified Supplier SKU (Pending Resale Auth)",
    categorySlug: "developer-tools",
    categoryName: "Developer Tools",
    shortDescription: "Held back until supplier resale authorization is verified.",
    description:
      "Synced from supplier catalog without verified resale authorization. Hidden from storefront and blocked at checkout.",
    supplierCostDecimal: 4.0,
    supplierCurrency: "USD",
    stock: 50
  }
];

export class MockStockLaraAdapter implements SupplierAdapter {
  readonly mode = "mock" as const;
  private faultMode: MockFaultMode = "normal";
  private balanceUsd = 420.5;
  private readonly products = new Map<string, SupplierProductDTO>();
  private readonly orders = new Map<string, MockOrderRecord>();
  private readonly rateLimiter: TokenBucketRateLimiter;
  private readonly circuitBreaker = new CircuitBreaker(5, 10_000);
  private readonly webhookSecret: string;

  constructor(options: { rateLimitRps?: number; webhookSecret?: string } = {}) {
    this.rateLimiter = new TokenBucketRateLimiter(options.rateLimitRps ?? 20);
    this.webhookSecret = options.webhookSecret ?? "dev-supplier-webhook-secret-123456";
    for (const product of DEFAULT_MOCK_CATALOG) {
      this.products.set(product.supplierProductId, { ...product });
    }
  }

  supportsIdempotentCreate(): boolean {
    return true;
  }

  setFaultMode(mode: MockFaultMode): void {
    this.faultMode = mode;
  }

  setBalanceUsd(amount: number): void {
    this.balanceUsd = amount;
  }

  setProductStock(supplierProductId: string, stock: number): void {
    const existing = this.products.get(supplierProductId);
    if (existing) {
      existing.stock = Math.max(0, stock);
    }
  }

  setProductCost(supplierProductId: string, costDecimal: number): void {
    const existing = this.products.get(supplierProductId);
    if (existing) {
      existing.supplierCostDecimal = costDecimal;
    }
  }

  getRecordedOrderCount(): number {
    return this.orders.size;
  }

  async authenticate(): Promise<{ ok: boolean; message: string }> {
    await this.rateLimiter.acquire();
    if (this.faultMode === "outage") {
      this.circuitBreaker.recordFailure("Mock supplier outage during authenticate");
      return { ok: false, message: "Mock supplier unreachable (simulated 503 outage)" };
    }
    this.circuitBreaker.recordSuccess();
    return { ok: true, message: "MockStockLaraAdapter authenticated (non-production mode)" };
  }

  async getBalance(): Promise<SupplierBalanceDTO> {
    await this.rateLimiter.acquire();
    this.circuitBreaker.assertReady();
    if (this.faultMode === "outage") {
      this.circuitBreaker.recordFailure("Simulated 503 outage on getBalance");
      throw new Error("Mock supplier API outage (503)");
    }
    this.circuitBreaker.recordSuccess();
    return {
      availableBalanceUsd: this.faultMode === "low_balance" ? 12.5 : this.balanceUsd,
      currency: "USD",
      updatedAt: new Date()
    };
  }

  async listProducts(): Promise<SupplierProductDTO[]> {
    await this.rateLimiter.acquire();
    this.circuitBreaker.assertReady();
    if (this.faultMode === "outage") {
      this.circuitBreaker.recordFailure("Simulated 503 outage on listProducts");
      throw new Error("Mock supplier API outage (503)");
    }
    this.circuitBreaker.recordSuccess();
    return Array.from(this.products.values()).map((p) => ({ ...p }));
  }

  async getProductStock(supplierProductId: string) {
    await this.rateLimiter.acquire();
    this.circuitBreaker.assertReady();
    if (this.faultMode === "outage") {
      this.circuitBreaker.recordFailure("Simulated 503 outage on getProductStock");
      throw new Error("Mock supplier API outage (503)");
    }
    this.circuitBreaker.recordSuccess();
    const item = this.products.get(supplierProductId);
    const stock = this.faultMode === "out_of_stock" ? 0 : (item?.stock ?? 0);
    return {
      supplierProductId,
      stock,
      available: stock > 0
    };
  }

  async createOrder(input: SupplierCreateOrderInput): Promise<SupplierCreateOrderResult> {
    await this.rateLimiter.acquire();
    this.circuitBreaker.assertReady();

    // Return cached idempotent outcome if already recorded
    const existing = this.orders.get(input.idempotencyKey);
    if (existing) {
      if (existing.status === "FULFILLED" && existing.deliveryPayload) {
        return {
          outcome: "FULFILLED",
          supplierOrderId: existing.supplierOrderId,
          deliveryPayload: existing.deliveryPayload,
          deliverySummary: existing.deliverySummary ?? "Delivered via mock supplier",
          unitCostDecimal: existing.unitCostDecimal
        };
      }
      if (existing.status === "PROCESSING") {
        return { outcome: "PROCESSING", supplierOrderId: existing.supplierOrderId };
      }
      return {
        outcome: "DEFINITIVE_FAILURE",
        errorCode: "PREVIOUSLY_FAILED",
        errorMessage: existing.reason ?? "Order previously failed at supplier"
      };
    }

    if (this.faultMode === "outage") {
      this.circuitBreaker.recordFailure("Upstream 503 outage on createOrder");
      return {
        outcome: "UNCERTAIN",
        errorCode: "UPSTREAM_503",
        errorMessage: "Supplier returned 503 Service Unavailable; outcome uncertain",
        httpStatus: 503
      };
    }

    if (this.faultMode === "uncertain_timeout") {
      return {
        outcome: "UNCERTAIN",
        errorCode: "REQUEST_TIMEOUT",
        errorMessage: "Supplier connection timed out before confirmation; do not auto-retry",
        httpStatus: 504
      };
    }

    const product = this.products.get(input.supplierProductId);
    if (!product) {
      return {
        outcome: "DEFINITIVE_FAILURE",
        errorCode: "UNKNOWN_PRODUCT",
        errorMessage: `Supplier product ${input.supplierProductId} not found`,
        httpStatus: 404
      };
    }

    if (this.faultMode === "uncertain_then_reconcile_fulfilled") {
      const supplierOrderId = `MOCK-ORD-${randomBytes(4).toString("hex").toUpperCase()}`;
      const deliveryPayload = this.generateMockDelivery(product, input.quantity, supplierOrderId);
      this.orders.set(input.idempotencyKey, {
        supplierOrderId,
        idempotencyKey: input.idempotencyKey,
        status: "FULFILLED",
        deliveryPayload,
        deliverySummary: `${input.quantity}x ${product.skuHint} digital credential(s)`,
        unitCostDecimal: product.supplierCostDecimal
      });
      return {
        outcome: "UNCERTAIN",
        errorCode: "GATEWAY_TIMEOUT_AFTER_SUBMIT",
        errorMessage: "Gateway timed out after submit; reconciliation required",
        httpStatus: 504,
        supplierOrderId
      };
    }

    if (this.faultMode === "uncertain_then_reconcile_failed") {
      const supplierOrderId = `MOCK-ORD-${randomBytes(4).toString("hex").toUpperCase()}`;
      this.orders.set(input.idempotencyKey, {
        supplierOrderId,
        idempotencyKey: input.idempotencyKey,
        status: "FAILED",
        unitCostDecimal: product.supplierCostDecimal,
        reason: "Upstream order rejected after timeout"
      });
      return {
        outcome: "UNCERTAIN",
        errorCode: "GATEWAY_TIMEOUT_AFTER_SUBMIT",
        errorMessage: "Gateway timed out after submit; reconciliation required",
        httpStatus: 504
      };
    }

    if (this.faultMode === "out_of_stock" || product.stock < input.quantity) {
      return {
        outcome: "DEFINITIVE_FAILURE",
        errorCode: "OUT_OF_STOCK",
        errorMessage: "Insufficient supplier stock for requested quantity",
        httpStatus: 409
      };
    }

    const totalCost = product.supplierCostDecimal * input.quantity;
    if (this.balanceUsd < totalCost) {
      return {
        outcome: "DEFINITIVE_FAILURE",
        errorCode: "INSUFFICIENT_SUPPLIER_BALANCE",
        errorMessage: "Supplier reseller wallet balance too low",
        httpStatus: 402
      };
    }

    product.stock -= input.quantity;
    this.balanceUsd = Math.round((this.balanceUsd - totalCost) * 10000) / 10000;
    const supplierOrderId = `MOCK-ORD-${randomBytes(4).toString("hex").toUpperCase()}`;
    const deliveryPayload = this.generateMockDelivery(product, input.quantity, supplierOrderId);
    const deliverySummary = `${input.quantity}x ${product.skuHint} digital credential(s)`;

    this.orders.set(input.idempotencyKey, {
      supplierOrderId,
      idempotencyKey: input.idempotencyKey,
      status: "FULFILLED",
      deliveryPayload,
      deliverySummary,
      unitCostDecimal: product.supplierCostDecimal
    });
    this.circuitBreaker.recordSuccess();

    return {
      outcome: "FULFILLED",
      supplierOrderId,
      deliveryPayload,
      deliverySummary,
      unitCostDecimal: product.supplierCostDecimal
    };
  }

  async getOrderStatus(params: {
    supplierOrderId?: string;
    idempotencyKey: string;
  }): Promise<SupplierOrderStatusResult> {
    await this.rateLimiter.acquire();
    this.circuitBreaker.assertReady();

    if (this.faultMode === "outage") {
      this.circuitBreaker.recordFailure("Simulated outage on getOrderStatus");
      throw new Error("Mock supplier API outage (503)");
    }

    const found =
      this.orders.get(params.idempotencyKey) ??
      Array.from(this.orders.values()).find(
        (o) => params.supplierOrderId && o.supplierOrderId === params.supplierOrderId
      );

    if (!found) {
      return { found: false, status: "NOT_FOUND" };
    }

    return {
      found: true,
      status: found.status,
      supplierOrderId: found.supplierOrderId,
      deliveryPayload: found.deliveryPayload,
      deliverySummary: found.deliverySummary,
      unitCostDecimal: found.unitCostDecimal,
      reason: found.reason
    };
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
    if (!signatureHeader) return false;
    const expected = createHmac("sha256", this.webhookSecret).update(rawBody).digest("hex");
    const a = Buffer.from(signatureHeader, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  }

  getHealth(): SupplierAdapterHealth {
    const snap = this.circuitBreaker.snapshot();
    return {
      mode: "mock",
      configured: true,
      docsVerified: false,
      livePurchasesEnabled: false,
      circuitState: snap.state,
      consecutiveFailures: snap.consecutiveFailures,
      lastError: snap.lastError
    };
  }

  private generateMockDelivery(
    product: SupplierProductDTO,
    quantity: number,
    supplierOrderId: string
  ): Record<string, unknown> {
    const keys = Array.from({ length: quantity }, (_, i) => {
      const token = randomBytes(6).toString("hex").toUpperCase();
      return `MOCK-${product.skuHint}-${supplierOrderId.slice(-4)}-${i + 1}-${token}`;
    });

    return {
      format: "MOCK_VOUCHER_KEYS",
      notice: "Simulated mock fulfillment for development/testing — not a live vendor key",
      sku: product.skuHint,
      keys,
      instructions: product.deliveryInstructions ?? "Redeem inside vendor portal.",
      warranty: product.warrantyTerms ?? "Standard digital product warranty."
    };
  }
}
