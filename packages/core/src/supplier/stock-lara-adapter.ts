import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { StockLaraCredentials } from "./credentials.js";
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

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_WEBHOOK_SKEW_SECONDS = 300;
const money = z.number().finite().nonnegative();
const identifier = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-][A-Za-z0-9_.:-]*$/);

const rawProduct = z
  .object({
    id: identifier.optional(),
    _id: identifier.optional(),
    source: z.string().nullable().optional(),
    name_ar: z.string().nullable().optional(),
    name_en: z.string().nullable().optional(),
    desc_en: z.string().nullable().optional(),
    your_price: money.nullable().optional(),
    store_price: money.nullable().optional(),
    stock: z.union([z.number().int().nonnegative().max(2147483647), z.literal("unlimited")]),
    is_manual: z.boolean()
  })
  .refine((p) => Boolean(p.id ?? p._id), {
    message: "Supplier product requires id or _id"
  })
  .refine((p) => typeof p.your_price === "number" || typeof p.store_price === "number", {
    message: "Supplier product requires your_price or store_price"
  })
  .refine((p) => !p.id || !p._id || p.id === p._id, {
    message: "Supplier product identifier mismatch"
  });

const productsResponse = z.object({
  success: z.literal(true),
  products: z.array(rawProduct)
});

const singleProductResponse = z.object({
  success: z.literal(true),
  product: rawProduct
});

export class SupplierCatalogUnchangedError extends Error {
  constructor() {
    super("Supplier returned 304 Not Modified without a cached catalog snapshot");
  }
}

const purchaseCompleted = z.object({
  success: z.literal(true),
  status: z.literal("completed"),
  codes: z.array(z.string().min(1)).min(1),
  total_price: money,
  order_id: identifier.optional()
});

const purchasePending = z.object({
  success: z.literal(true),
  status: z.enum(["pending_manual", "pending_verification"]),
  order_id: identifier,
  total_price: money.optional()
});

const orderDetail = z.object({
  status: z.string(),
  order_id: identifier.optional(),
  codes: z.array(z.string().min(1)).optional(),
  total_price: money.optional(),
  success: z.boolean().optional()
});

const wrappedOrderDetail = z.object({
  success: z.boolean().optional(),
  order: orderDetail
});

const changeEpoch = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const changesResponse = z.object({
  success: z.boolean().optional(),
  events: z.array(z.object({
    event_type: z.string().min(1).max(128),
    event_id: z.string().min(1).max(256).optional(),
    timestamp: changeEpoch.optional(),
    product_id: identifier.optional(),
    data: z.unknown().optional()
  })).max(500),
  cursor: changeEpoch,
  count: z.number().int().nonnegative().max(500).optional(),
  server_time: changeEpoch.optional()
});

export interface DistributedAcquireFn {
  (): Promise<void>;
}

type Options = {
  credentials: StockLaraCredentials;
  docsVerified: boolean;
  livePurchasesEnabled: boolean;
  contractConfirmed: boolean;
  currency: "" | "USD";
  balanceJsonPath: string;
  timeoutMs: number;
  rateLimitRps: number;
  webhookSecret?: string;
  fetcher?: typeof fetch;
  acquireRateLimit?: DistributedAcquireFn;
};

type ResponseData = { status: number; body: unknown; etag?: string | null };

const uncertain = (code: string): SupplierCreateOrderResult => ({
  outcome: "UNCERTAIN",
  errorCode: code,
  errorMessage: "Supplier purchase outcome needs reconciliation; do not retry"
});

const rejected = (code: string): SupplierCreateOrderResult => ({
  outcome: "DEFINITIVE_FAILURE",
  errorCode: code,
  errorMessage: code
});

async function readBoundedJson(response: Response): Promise<unknown> {
  const contentLength = response.headers?.get?.("content-length");
  if (contentLength && Number(contentLength) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Supplier response exceeds size limit");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Supplier response body missing");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Supplier response exceeds size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks, bytes).toString("utf8")) as unknown;
}

export class StockLaraAdapter implements SupplierAdapter {
  readonly mode = "http" as const;
  private readonly limiter: TokenBucketRateLimiter;
  private readonly circuit = new CircuitBreaker(5, 30_000);
  private lastProductsCache: SupplierProductDTO[] | null = null;
  private lastProductsEtag: string | null = null;
  private catalogRead: Promise<SupplierProductDTO[]> | null = null;

  constructor(private readonly options: Options) {
    this.limiter = new TokenBucketRateLimiter(options.rateLimitRps);
  }

  supportsIdempotentCreate(): boolean {
    // Provider documents same-key deduplication. Automatic re-POST remains disabled until scoped replay/retention and crash recovery are verified.
    return false;
  }

  private assertRead(): void {
    if (!this.options.docsVerified) {
      throw new Error("Supplier contract not approved for read-only integration");
    }
  }

  private assertCurrency(): void {
    if (this.options.currency !== "USD") {
      throw new Error("Confirm supplier currency before catalog import");
    }
  }

  private async request(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ): Promise<ResponseData> {
    this.assertRead();
    if (this.options.acquireRateLimit) {
      await this.options.acquireRateLimit();
    } else {
      await this.limiter.acquire();
    }
    this.circuit.assertReady();

    if (body !== undefined && Buffer.byteLength(JSON.stringify(body), "utf8") > 16_384) {
      throw new Error("Supplier request payload exceeds size limit");
    }

    let response: Response;
    try {
      response = await (this.options.fetcher ?? fetch)(
        this.options.credentials.baseUrl + path,
        {
          method,
          redirect: "error",
          signal: AbortSignal.timeout(this.options.timeoutMs),
          headers: {
            Authorization: `Bearer ${this.options.credentials.apiKey}`,
            Accept: "application/json",
            ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
            ...(extraHeaders ?? {})
          },
          ...(method === "POST" ? { body: JSON.stringify(body) } : {})
        }
      );
    } catch {
      this.circuit.recordFailure("TRANSPORT_ERROR");
      throw new Error("Supplier transport failure");
    }

    if (response.status >= 500 || response.status === 429) {
      this.circuit.recordFailure(`HTTP_${response.status}`);
    } else if (response.ok || response.status === 304) {
      this.circuit.recordSuccess();
    }

    if (response.status === 304) {
      return { status: 304, body: null };
    }

    let parsed: unknown;
    try {
      parsed = await readBoundedJson(response);
    } catch {
      throw new Error("Supplier returned invalid JSON");
    }
    return { status: response.status, body: parsed, etag: response.headers?.get?.("etag") ?? null };
  }

  private mapRawProduct(p: z.infer<typeof rawProduct>): SupplierProductDTO {
    const productId = (p.id ?? p._id)!;
    const stableSku = `SL-${createHash("sha256").update(productId).digest("hex").slice(0, 24)}`;
    const isEmailSeatSku =
      p.source === "chatgpt_business" || productId.startsWith("cgpt_");
    const effectiveCost = (p.your_price ?? p.store_price)!;
    const title = p.name_en?.trim() || p.name_ar?.trim() || productId;
    const desc = p.desc_en ?? "";
    return {
      supplierProductId: productId,
      skuHint: stableSku,
      title,
      categorySlug: "stock-lara",
      categoryName: "Digital Products",
      shortDescription: desc.slice(0, 180),
      description: desc,
      supplierCostDecimal: effectiveCost,
      supplierCurrency: "USD",
      stock: p.stock === "unlimited" ? 0 : p.stock,
      stockUnlimited: p.stock === "unlimited",
      deliveryMode: isEmailSeatSku ? "UNKNOWN" : p.is_manual ? "MANUAL" : "INSTANT",
      ...(isEmailSeatSku
        ? {
            authorizationNoteHint:
              "ChatGPT Business seat SKU requires customer email; disabled in Telegram @username checkout"
          }
        : {})
    };
  }

  private async get(path: string): Promise<unknown> {
    const r = await this.request("GET", path);
    if (r.status < 200 || r.status >= 300) {
      throw new Error(`Supplier read failed (HTTP ${r.status})`);
    }
    return r.body;
  }

  async authenticate(): Promise<{ ok: boolean; message: string }> {
    try {
      const r = await this.request("GET", "/products");
      if (r.status === 304) {
        return { ok: false, message: "Unexpected 304 without conditional catalog request" };
      }
      if (r.status < 200 || r.status >= 300) {
        return { ok: false, message: `Product endpoint returned HTTP ${r.status}` };
      }
      const parsed = productsResponse.safeParse(r.body);
      return parsed.success
        ? { ok: true, message: "Product endpoint authenticated" }
        : { ok: false, message: "Product response did not match contract" };
    } catch {
      return { ok: false, message: "Supplier connection failed" };
    }
  }

  private async readCatalogSnapshot(): Promise<SupplierProductDTO[]> {
    this.assertCurrency();
    const cached = this.lastProductsCache;
    const tag = cached ? this.lastProductsEtag : null;
    const r = await this.request(
      "GET",
      "/products",
      undefined,
      tag ? { "If-None-Match": tag } : undefined
    );
    if (r.status === 304) {
      if (cached && tag) return cached.map((p) => ({ ...p }));
      throw new SupplierCatalogUnchangedError();
    }
    // Only a full 200 is accepted; 206 or any unexpected 2xx is not a snapshot.
    if (r.status !== 200) throw new Error(`Supplier read failed (HTTP ${r.status})`);
    const parsed = productsResponse.safeParse(r.body);
    if (!parsed.success) throw new Error("Unexpected supplier product response");
    const raw = r.body as Record<string, unknown>;
    if (
      [
        "pagination",
        "paging",
        "meta",
        "next",
        "next_page",
        "next_cursor",
        "has_more",
        "page",
        "limit",
        "offset",
        "total_pages"
      ].some((key) => Object.hasOwn(raw, key)) ||
      (Object.hasOwn(raw, "total") && raw.total !== parsed.data.products.length)
    ) {
      throw new Error("Supplier catalog completeness not verified");
    }
    const ids = new Set<string>();
    const mapped = parsed.data.products.map((p) => {
      const dto = this.mapRawProduct(p);
      if (ids.has(dto.supplierProductId)) {
        throw new Error("Duplicate supplier product ID in snapshot");
      }
      ids.add(dto.supplierProductId);
      return dto;
    });
    // Never associate an ETag from an invalid response or an authentication request.
    this.lastProductsCache = mapped.map((p) => ({ ...p }));
    this.lastProductsEtag = r.etag || null;
    return mapped;
  }

  async listProducts(): Promise<SupplierProductDTO[]> {
    if (!this.catalogRead) {
      this.catalogRead = this.readCatalogSnapshot().finally(() => {
        this.catalogRead = null;
      });
    }
    const products = await this.catalogRead;
    return products.map((p) => ({ ...p }));
  }

  private async getSingleProduct(supplierProductId: string): Promise<SupplierProductDTO | null> {
    this.assertCurrency();
    if (!identifier.safeParse(supplierProductId).success) {
      return null;
    }
    const r = await this.request("GET", `/product/${encodeURIComponent(supplierProductId)}`);
    if (r.status === 404) {
      return null;
    }
    if (r.status !== 200) {
      throw new Error(`Supplier read failed (HTTP ${r.status})`);
    }
    if (r.body && typeof r.body === "object" && "success" in r.body && r.body.success === false) {
      throw new Error("Supplier rejected product request");
    }
    const wrapped = singleProductResponse.safeParse(r.body);
    const direct = rawProduct.safeParse(r.body);
    const product = wrapped.success ? wrapped.data.product : direct.success ? direct.data : null;
    if (!product || (product.id ?? product._id) !== supplierProductId) {
      throw new Error("Unexpected single product response or identifier mismatch");
    }
    return this.mapRawProduct(product);
  }

  async getProductStock(supplierProductId: string) {
    const p = await this.getSingleProduct(supplierProductId);
    return {
      supplierProductId,
      stock: p?.stock ?? 0,
      stockUnlimited: p?.stockUnlimited ?? false,
      available: Boolean(p && (p.stockUnlimited || p.stock > 0))
    };
  }

  async getBalance(): Promise<SupplierBalanceDTO> {
    this.assertCurrency();
    const path = this.options.balanceJsonPath;
    if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(path)) {
      throw new Error("Supplier balance path not confirmed");
    }

    let node = await this.get("/balance");
    if (node && typeof node === "object" && "success" in node && node.success === false) {
      throw new Error("Supplier rejected balance request");
    }

    for (const key of path.split(".")) {
      if (
        ["__proto__", "prototype", "constructor"].includes(key) ||
        !node ||
        typeof node !== "object" ||
        !Object.hasOwn(node, key)
      ) {
        throw new Error("Unexpected supplier balance response");
      }
      node = (node as Record<string, unknown>)[key];
    }

    const parsed = money.safeParse(node);
    if (!parsed.success) {
      throw new Error("Unexpected supplier balance value");
    }

    return {
      availableBalanceUsd: parsed.data,
      currency: "USD",
      updatedAt: new Date()
    };
  }

  async createOrder(input: SupplierCreateOrderInput): Promise<SupplierCreateOrderResult> {
    if (
      !this.options.livePurchasesEnabled ||
      !this.options.contractConfirmed ||
      !this.options.docsVerified ||
      this.options.currency !== "USD"
    ) {
      return rejected("LIVE_PURCHASE_DISABLED");
    }

    if (
      input.quantity !== 1 ||
      !input.buyerInfo ||
      !/^@[A-Za-z0-9_]{1,32}$/.test(input.buyerInfo)
    ) {
      return rejected("UNSUPPORTED_QUANTITY_OR_BUYER");
    }

    if (input.supplierProductId.startsWith("cgpt_")) {
      return rejected("UNSUPPORTED_EMAIL_PRODUCT");
    }

    if (!Number.isFinite(input.expectedMaxUnitCostUsd) || input.expectedMaxUnitCostUsd < 0) {
      return rejected("INVALID_COST_LIMIT");
    }

    // Recheck single item immediately before purchase (avoids /products 304 cache & 332KB transfer).
    try {
      const p = await this.getSingleProduct(input.supplierProductId);
      if (!p || !(p.stockUnlimited || p.stock >= 1)) {
        return rejected("OUT_OF_STOCK_BEFORE_PURCHASE");
      }
      if (p.deliveryMode === "UNKNOWN") {
        return rejected("UNSUPPORTED_EMAIL_PRODUCT");
      }
      if (p.supplierCostDecimal > input.expectedMaxUnitCostUsd) {
        return rejected("COST_CHANGED");
      }
      const balance = await this.getBalance();
      if (balance.availableBalanceUsd < p.supplierCostDecimal) {
        return rejected("INSUFFICIENT_BALANCE_BEFORE_PURCHASE");
      }
    } catch {
      return rejected("PRE_PURCHASE_READ_FAILED");
    }

    let r: ResponseData;
    try {
      r = await this.request(
        "POST",
        "/purchase",
        {
          product_id: input.supplierProductId,
          qty: input.quantity,
          buyer_info: input.buyerInfo
        },
        { "Idempotency-Key": input.idempotencyKey }
      );
    } catch {
      return uncertain("PURCHASE_TRANSPORT_OR_PARSE_ERROR");
    }

    // Once POST may have reached the provider, no error string proves absence of debit. Preserve uncertain outcomes; do not retry automatically.
    if (
      r.status >= 500 ||
      r.status === 429 ||
      r.status < 200 ||
      (r.status >= 300 && r.status < 400)
    ) {
      return uncertain(`PURCHASE_HTTP_${r.status}`);
    }

    const error = z
      .object({
        error: z.string(),
        success: z.literal(false).optional(),
        status: z.undefined().optional(),
        codes: z.undefined().optional(),
        order_id: z.undefined().optional()
      })
      .safeParse(r.body);

    if (
      error.success &&
      (r.status < 300 || r.status === 400 || r.status === 404 || r.status === 409 || r.status === 422)
    ) {
      if (error.data.error === "Insufficient balance") {
        return uncertain("SUPPLIER_INSUFFICIENT_BALANCE");
      }
      if (error.data.error === "Not enough stock") {
        return uncertain("SUPPLIER_OUT_OF_STOCK");
      }
      if (error.data.error === "Product not found") {
        return uncertain("SUPPLIER_PRODUCT_NOT_FOUND");
      }
    }

    if (r.status >= 300) {
      return uncertain(`PURCHASE_HTTP_${r.status}`);
    }

    const pending = purchasePending.safeParse(r.body);
    if (pending.success) {
      return {
        outcome: "PROCESSING",
        supplierOrderId: pending.data.order_id,
        ...(pending.data.total_price !== undefined
          ? { unitCostDecimal: pending.data.total_price / input.quantity }
          : {})
      };
    }

    if (r.status === 202) {
      return uncertain("PURCHASE_PENDING_VERIFICATION_NO_ORDER_ID");
    }

    const completed = purchaseCompleted.safeParse(r.body);
    if (completed.success) {
      return {
        outcome: "FULFILLED",
        supplierOrderId: completed.data.order_id ?? null,
        deliveryPayload: { codes: completed.data.codes },
        deliverySummary: "Digital redemption code delivered",
        unitCostDecimal: completed.data.total_price / input.quantity
      };
    }

    return uncertain("UNRECOGNIZED_PURCHASE_RESPONSE");
  }

  async getOrderStatus(params: {
    supplierOrderId?: string;
    idempotencyKey: string;
  }): Promise<SupplierOrderStatusResult> {
    if (!params.supplierOrderId) {
      return {
        found: false,
        status: "NOT_FOUND",
        reason: "No supplier reference; operator review required"
      };
    }

    const ref = params.supplierOrderId;
    if (!identifier.safeParse(ref).success) {
      throw new Error("Invalid supplier order reference");
    }

    const r = await this.request("GET", `/order/${encodeURIComponent(ref)}`);
    if (r.status === 404) {
      return {
        found: false,
        status: "NOT_FOUND",
        reason: "Supplier reference not found; not proof of non-purchase"
      };
    }
    if (r.status < 200 || r.status >= 300) {
      throw new Error("Supplier order lookup failed");
    }

    const flatParsed = orderDetail.safeParse(r.body);
    const wrappedParsed = wrappedOrderDetail.safeParse(r.body);
    const d = flatParsed.success
      ? flatParsed.data
      : wrappedParsed.success && wrappedParsed.data.success !== false
        ? wrappedParsed.data.order
        : null;

    if (!d || d.success === false || (d.order_id && d.order_id !== ref)) {
      throw new Error("Unexpected supplier order details");
    }

    if (d.status === "completed" && d.codes?.length) {
      return {
        found: true,
        status: "FULFILLED",
        supplierOrderId: ref,
        deliveryPayload: { codes: d.codes },
        deliverySummary: "Digital redemption code delivered",
        ...(d.total_price !== undefined ? { unitCostDecimal: d.total_price } : {})
      };
    }

    if (d.status === "pending_manual" || d.status === "pending_verification") {
      return {
        found: true,
        status: "PROCESSING",
        supplierOrderId: ref
      };
    }

    // No documented terminal failure status; don't invent one or trigger a refund automatically.
    throw new Error("Unmapped supplier order status; operator review required");
  }

  async listChanges(since: number, limit?: number) {
    if (!Number.isSafeInteger(since) || since < 0) {
      throw new Error("Invalid change cursor");
    }
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 500)) {
      throw new Error("Invalid change page limit");
    }
    const requestedLimit = limit ?? 100;
    const path = `/changes?since=${since}${limit === undefined ? "" : `&limit=${limit}`}`;
    const response = await this.request("GET", path);
    if (response.status !== 200) throw new Error(`Supplier change read failed (HTTP ${response.status})`);
    const parsed = changesResponse.safeParse(response.body);
    if (!parsed.success) throw new Error("Unexpected supplier change response");
    const d = parsed.data;
    if (d.success === false || d.cursor < since || d.events.length > requestedLimit ||
        (d.count !== undefined && d.count !== d.events.length) ||
        (d.server_time !== undefined && d.cursor > d.server_time) ||
        d.events.some(e => e.timestamp !== undefined && (e.timestamp <= since || e.timestamp > d.cursor))) {
      throw new Error("Unexpected supplier change response");
    }
    // A nonempty page must make progress. Equal-cursor behavior otherwise risks looping or skipping ties.
    if (d.events.length > 0 && d.cursor === since) throw new Error("Unexpected supplier change response");
    return {
      cursor: d.cursor,
      events: d.events.map(e => ({ type: e.event_type, productId: e.product_id })),
      pageSaturated: d.events.length === requestedLimit
    };
  }

  // Verified against API_DOCS.md: X-Webhook-Timestamp + "." + rawBody signed with HMAC-SHA256 ("sha256=<hex>")
  verifyWebhookSignature(
    rawBody: string,
    signatureHeader: string | null,
    timestampHeader?: string | null
  ): boolean {
    const secret = this.options.webhookSecret?.trim();
    if (!secret || !signatureHeader || !timestampHeader) {
      return false;
    }

    if (!/^\d{9,13}$/.test(timestampHeader.trim())) {
      return false;
    }
    const tsSec = Number(timestampHeader.trim());
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > MAX_WEBHOOK_SKEW_SECONDS) {
      return false;
    }

    const expectedHex = createHmac("sha256", secret)
      .update(Buffer.concat([Buffer.from(`${timestampHeader.trim()}.`), Buffer.from(rawBody, "utf8")]))
      .digest("hex");
    const expectedHeader = Buffer.from(`sha256=${expectedHex}`, "utf8");
    const received = Buffer.from(signatureHeader.trim().toLowerCase(), "utf8");

    if (expectedHeader.length !== received.length) {
      return false;
    }
    return timingSafeEqual(expectedHeader, received);
  }

  getHealth(): SupplierAdapterHealth {
    const state = this.circuit.snapshot();
    return {
      mode: "http",
      configured: true,
      docsVerified: this.options.docsVerified,
      livePurchasesEnabled:
        this.options.livePurchasesEnabled && this.options.contractConfirmed,
      circuitState: state.state,
      consecutiveFailures: state.consecutiveFailures,
      lastError: state.lastError
    };
  }
}
