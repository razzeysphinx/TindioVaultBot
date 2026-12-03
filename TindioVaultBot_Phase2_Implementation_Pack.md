# TindioVaultBot — Phase 2 engineering implementation pack

**For Google Antigravity + Codex | Repository:** https://github.com/razzeysphinx/TindioVaultBot  
**Reviewed baseline:** `master`, commit `53aaa97ab0630c0e4d7f30962c61be22db2bce80`  
**Status:** Proposed code and integration instructions, not a deployed or runtime-tested patch.

## 0. Read this first (owner instructions)

The supplier's generated Python example is now our source for the API contract. It is not a reason to rewrite TindioVault in Python or MongoDB. The existing TypeScript/grammY/Next.js/Prisma/PostgreSQL/BullMQ architecture is more appropriate for payment integrity, auditability and management. Preserve it.

**Rotate the supplier API key/connection code now.** The full connection code posted in chat is reversible Base64 containing the key and unique URL, not encryption. It must not be reused or committed. This document intentionally contains no live key or unique supplier URL. Store rotated credentials in local ignored `.env` or a deployment secret manager, never in an AI prompt, DB plaintext, frontend or Git. Make the currently public repository private if appropriate and scan its history for secrets. Do not disclose supplier codes to admins or customers other than their rightful owner.

This pack includes concrete source blocks and targeted edits, plus an execution prompt for areas that require coordinated migrations, runtime tests and implementation. Apply the blocks in order on a new branch. The code is written against the inspected baseline; it is not represented as a fully tested drop-in patch. Do not activate live purchasing or charging until all acceptance gates pass and the owner approves.

## 1. Master prompt — paste into Antigravity/Codex first

```text
Act as the senior full-stack engineer responsible for TindioVaultBot. Work in the existing repository, not a new project. Read this entire Markdown implementation pack as the engineering specification. The reviewed baseline is master commit 53aaa97ab0630c0e4d7f30962c61be22db2bce80. Check git status, git rev-parse HEAD, and git ls-files; inspect every tracked source/config/test folder and rebase the proposed edits on the actual checked-out version. Do not overwrite unrelated work. Create a development branch phase2/stock-lara-integration after checking the worktree.

Preserve TypeScript, grammY, Next.js, Prisma, PostgreSQL, Redis/BullMQ, existing DESIGN.md and storefront. Do not install Python or MongoDB. Read AGENTS.md, ARCHITECTURE.md, DESIGN.md, TASKS.md and README.md. Use the exact code sections in this file as the proposed implementation, reconcile types and all consumers, and implement the remaining explicit hardening tasks. Do not simply summarize or generate another plan. Run baseline and incremental tests, inspect rendered UIs in browser, update documentation, and record actual results. Use sanitized fixture data only in code and tests.

Security: the previous supplier credentials were disclosed; use newly rotated credentials supplied locally through .env or secrets manager only. Never print, decode into chat, commit, log or expose credentials or purchased codes. Do not contact unrelated hosts or infer undocumented endpoints. Only owner-approved read-only GET calls to documented paths may be used for discovery. Never POST /purchase or /set_webhook against the real supplier without explicit separate approval. Keep live payment and purchase flags false. In the first live release, require a fresh isolated database, one SKU and one unit per checkout, and confirm supplier currency, balance shape, buyer_info requirements and failure behavior. Do not promise delivery within minutes without a confirmed SLA. Webhook authenticity is not documented: keep polling as authoritative and do not trust unsigned webhooks.

Execute sections 2–12 in sequence. For each change, give exact paths, apply code, add migrations, fix consumers, and test. Make small local commits only if requested. Do not deploy, push, merge or enable production spending without approval. If blocked on undocumented behavior, leave the relevant capability disabled and record what is missing rather than inventing behavior. Produce an AUDIT.md, STOCK_LARA_INTEGRATION.md, updated TASKS.md and a final report separating code implemented, tests actually passed, unresolved contract details and launch blockers.
```

## 2. Comparison of supplier example and existing architecture

| Supplier example | Adopt? | TindioVault decision |
|---|---|---|
| Python + pyTelegramBotAPI | No | Keep grammY / TypeScript. |
| MongoDB | No | Keep PostgreSQL and Prisma; secret manager for credentials. |
| Connection code containing `k` and `u` | Yes | Strict server-side decoder, validate origin, do not log. |
| Bearer authentication | Yes | Confirmed by supplier example; no invented API secret. |
| GET `/products` | Yes | Validate payload, import English name/description, cost, stock, delivery type. |
| Stock `number` or `"unlimited"` | Yes | First-class unlimited flag; never use an arbitrary large stock number. |
| `is_manual` | Yes | Preserve delivery type in catalog, snapshot it at checkout, reconcile pending orders. |
| POST `/purchase` | Yes, gated | Only after a real verified payment, never directly from Buy button. |
| Instant `codes` | Yes | Encrypt promptly; customer-private delivery. Instant example omits `order_id`. |
| Manual `pending_manual` + `order_id` | Yes | Poll `/order/:id` until completed; never issue a second purchase. |
| GET `/orders` | Yes, restricted | Admin reconciliation aid, not proof an ambiguous order is yours; last 20 only. |
| GET `/balance` | Yes, restricted | Response schema and currency not shown; inspect sanitized shape, confirm before enabling. |
| GET `/changes?since=...` | Yes | Durable cursor, poll every 30s, refresh authoritative snapshot on product changes. |
| POST `/set_webhook` | Later | Changes supplier state. No signing method shown; do not register or trust it yet. |
| Customer My Balance | Modify | Supplier wallet is private. Customers see My Orders; no fictional prepaid wallet. |
| Admin `/sync` | Yes | Permission-check Telegram admin ID; enqueue sync via worker. |
| HTML messages | Yes | Escape all external text and use plain text when feasible. |

### Contract boundaries (do not guess)

The supplied examples specify `/products`, `/purchase`, `/orders`, `/order/ORDER_ID`, `/balance`, `/changes?since=cursor`, `/set_webhook`. They do NOT specify a separate stock endpoint, idempotency header, search by client order ID, cancellation or supplier refund API, complete `/order` schema, complete `/balance` schema, currency, rate limits, pagination completeness, webhook authentication, cursor retention/ordering, or buyer_info fallback for customers without usernames. A `total_price` is not evidence of USD. A completed instant purchase may have no supplier reference; preserve a null external reference, not a made-up ID. A timeout after POST may have spent money. Do not retry it. `/orders` is for human reconciliation, not matching by price/username alone. No promised manual SLA.

**Initial release decision:** support one SKU and quantity one per invoice in real mode (demo can retain multi-item carts). This is a deliberate temporary limit because current fulfillment persists all delivery bundles only after the entire cart succeeds. Restore multiple items only after per-item durable state, compensation/refunds and tests are complete. Start with USD only if supplier confirms USD and settings FX=1. Otherwise leave live mode disabled until a verified conversion design is implemented.

## 3. Environment, secret decoder and read-only probe

### 3.1 MODIFY `.env.example` and `packages/core/src/config/env.ts`

Add the following placeholder fields to `.env.example` (keep existing safety flags). Use a newly rotated connection code only in the ignored `.env` file. Do not add `.env.production` to Git; expand `.gitignore` with `.env.*` and `!.env.example`.

```dotenv
SUPPLIER_CONNECTION_CODE=""
SUPPLIER_CURRENCY=""
SUPPLIER_BALANCE_JSON_PATH=""
SUPPLIER_LIVE_CONTRACT_CONFIRMED="false"
SUPPLIER_CATALOG_COMPLETE_CONFIRMED="false"
SUPPLIER_MAX_CATALOG_AGE_SECONDS="600"
# Existing:
SUPPLIER_API_BASE_URL=""
SUPPLIER_API_KEY=""
SUPPLIER_ADAPTER_MODE="mock"
SUPPLIER_API_DOCS_VERIFIED="false"
ENABLE_LIVE_PAYMENTS="false"
ENABLE_LIVE_SUPPLIER_PURCHASES="false"
```

Inside `envSchema` object next to the existing supplier fields add:

```ts
SUPPLIER_CONNECTION_CODE: z.string().default(""),
SUPPLIER_CURRENCY: z.enum(["", "USD"]).default(""),
SUPPLIER_BALANCE_JSON_PATH: z.string().default(""),
SUPPLIER_LIVE_CONTRACT_CONFIRMED: booleanString,
SUPPLIER_CATALOG_COMPLETE_CONFIRMED: booleanString,
SUPPLIER_MAX_CATALOG_AGE_SECONDS: z.coerce.number().int().min(60).max(1800).default(600),
```

Replace existing live supplier credential check `if (!env.SUPPLIER_API_BASE_URL || !env.SUPPLIER_API_KEY)` with:

```ts
if (!env.SUPPLIER_CONNECTION_CODE &&
    (!env.SUPPLIER_API_BASE_URL || !env.SUPPLIER_API_KEY)) {
  ctx.addIssue({ code: z.ZodIssueCode.custom,
    path: ["SUPPLIER_CONNECTION_CODE"],
    message: "Configure supplier credentials using a connection code or URL/key pair" });
}
if (!env.SUPPLIER_LIVE_CONTRACT_CONFIRMED || env.SUPPLIER_CURRENCY !== "USD" ||
    !env.SUPPLIER_BALANCE_JSON_PATH || !env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED) {
  ctx.addIssue({ code: z.ZodIssueCode.custom,
    path: ["SUPPLIER_LIVE_CONTRACT_CONFIRMED"],
    message: "Live supplier mode requires a verified contract, currency, balance path and complete catalog" });
}
```

Add within `.superRefine` (outside the purchase-only block):

```ts
if (env.ENABLE_LIVE_PAYMENTS && (!env.ENABLE_LIVE_SUPPLIER_PURCHASES ||
    env.SUPPLIER_ADAPTER_MODE !== "http" || env.QUEUE_MODE !== "bullmq")) {
  ctx.addIssue({ code: z.ZodIssueCode.custom,
    path: ["ENABLE_LIVE_PAYMENTS"],
    message: "Live payments require verified live supplier mode and durable queue" });
}
```

Preserve existing production build exception only for actual build, not runtime. At production startup reject known template secrets, placeholder bot token, default seed password, default session/webhook secrets, and invalid token format; require Redis and HTTPS URLs. Make errors identify variable names only, not values (Zod errors can include inputs depending on version). Update all deployment env templates. Add tests.

### 3.2 NEW `packages/core/src/supplier/credentials.ts` (complete file)

```ts
import { z } from "zod";

const Connection = z.object({ k: z.string().min(8).max(1024), u: z.string().max(2048) });

export type StockLaraCredentials = Readonly<{ baseUrl: string; apiKey: string }>;

export function resolveStockLaraCredentials(input: {
  connectionCode?: string; baseUrl?: string; apiKey?: string;
}): StockLaraCredentials {
  try {
    const code = input.connectionCode?.trim();
    let key = input.apiKey?.trim() ?? "";
    let url = input.baseUrl?.trim() ?? "";
    if (code) {
      if (!/^conn_[A-Za-z0-9+/]+={0,2}$/.test(code) || code.length > 8192) throw new Error();
      const b64 = code.slice(5);
      const decoded = Buffer.from(b64, "base64");
      if (decoded.toString("base64").replace(/=+$/, "") !== b64.replace(/=+$/, "")) throw new Error();
      const data = Connection.parse(JSON.parse(decoded.toString("utf8")));
      if ((key && key !== data.k) || (url && url.replace(/\/$/, "") !== data.u.replace(/\/$/, ""))) throw new Error();
      key = data.k; url = data.u;
    }
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "larastock.store" ||
        parsed.port || parsed.username || parsed.password || parsed.search || parsed.hash ||
        parsed.pathname === "/" || !/^[A-Za-z0-9_/-]+$/.test(parsed.pathname) ||
        !/^[A-Za-z0-9._~-]{8,1024}$/.test(key)) throw new Error();
    return { baseUrl: parsed.toString().replace(/\/$/, ""), apiKey: key };
  } catch {
    throw new Error("Invalid or conflicting Stock Lara credential configuration");
  }
}
```

Do not weaken the host allowlist for tests; use a fetch mock. If supplier changes domains or code encoding, require explicit verification. A code's contents are not a signed assertion of authenticity. Never expose the decoded URL/key in UI or exception messages.

### 3.3 MODIFY `packages/core/src/security/redact.ts`

Add sensitive key patterns `/connection[-_]?code/i`, `/^codes$/i`, `/^keys$/i`, `/delivery[-_]?payload/i`, `/supplier[-_]?(api[-_]?)?(base[-_]?)?url/i`, `/buyer[-_]?info/i` to existing array. Add these replacements before database URL redaction in `redactString`:

```ts
.replace(/\bconn_[A-Za-z0-9+/=_-]+/g, "[REDACTED_CONNECTION_CODE]")
.replace(/\bsk_[A-Za-z0-9_-]+/g, "[REDACTED_API_KEY]")
.replace(/https:\/\/larastock\.store(?:\/[^\s"'<>]*)?/gi, "[REDACTED_SUPPLIER_URL]")
```

Never log raw supplier JSON, raw codes, raw credentials or Zod parse errors for supplier bodies, even with a redactor. Change the existing depth-limit branch to redact excessive nesting instead of returning it unfiltered. Audit error messages returned to browser and admin API.

### 3.4 NEW `scripts/stock-lara-probe.mjs` (complete file, local-only)

Run only after explicit owner approval for read-only requests and after rotation. It reports schema keys/types, not values, products, codes, balance, URLs or tokens. This is intentionally independent of the production adapter so we can inspect the unspecified balance shape before importing anything. Node 22+ required. No POSTs. Do not add actual output containing secrets to Git.

```js
import { inspect } from "node:util";
const fail = () => { console.error("Invalid supplier credentials or read-only probe failed"); process.exit(1); };
let data;
try {
  const code = process.env.SUPPLIER_CONNECTION_CODE || "";
  if (!/^conn_[A-Za-z0-9+/]+={0,2}$/.test(code)) fail();
  data = JSON.parse(Buffer.from(code.slice(5), "base64").toString("utf8"));
  const u = new URL(data.u);
  if (u.protocol !== "https:" || u.hostname !== "larastock.store" || u.port || u.username ||
      u.password || u.search || u.hash || u.pathname === "/" || typeof data.k !== "string") fail();
} catch { fail(); }
function shape(x, depth = 0) {
  if (depth > 3) return "nested";
  if (x === null) return "null";
  if (Array.isArray(x)) return x.length ? [shape(x[0], depth + 1)] : [];
  if (typeof x === "object") return Object.fromEntries(Object.entries(x).slice(0, 40)
    .filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k) && !/secret|token|key|code|buyer|password/i.test(k))
    .map(([k,v]) => [k, shape(v, depth + 1)]));
  return typeof x;
}
for (const path of ["/products", "/balance", "/changes?since=0"]) {
  try {
    const response = await fetch(data.u.replace(/\/$/, "") + path, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${data.k}`, Accept: "application/json" }
    });
    const json = await response.json();
    console.log(path, response.status, inspect(shape(json), { depth: 5 }));
  } catch { console.error(path, "request failed (details suppressed)"); process.exitCode = 1; }
}
```

```bash
node --env-file=.env scripts/stock-lara-probe.mjs
```

The probe is NOT a purchase test. Confirm exact balance field and currency with seller (for example if the actual verified path is `balance`, set that, not a guessed path). Confirm whether `/products` is complete, whether a manual purchase requires more details than username, and whether no-username customers are accepted. Confirm `GET /order/:id` response for pending and completed manual orders from a legitimate existing example, not a new purchase. Record sanitized results.

## 4. Actual Stock Lara transport and adapter

### 4.1 MODIFY `packages/core/src/supplier/types.ts`

Add to `SupplierProductDTO` after `stock: number;` (optional to preserve existing mock fixtures):

```ts
stockUnlimited?: boolean;
deliveryMode?: "INSTANT" | "MANUAL";
```

Add to `SupplierCreateOrderInput`:

```ts
buyerInfo?: string;
```

Change only the `FULFILLED` variant's `supplierOrderId` from `string` to `string | null`. Add optional `unitCostDecimal?: number` to the `PROCESSING` variant. In the initial confirmed USD-only path, these cost fields are USD. Add optional `stockUnlimited?: boolean` to the return of `getProductStock`. Keep existing interface and mock compatibility. Update all consumers, never convert null to a fabricated supplier identifier.

### 4.2 NEW `packages/core/src/supplier/stock-lara-adapter.ts` (complete proposed file)

Unlike the original generic HTTP adapter, this implements the specific supplier endpoints supplied in your message. It intentionally rejects unsupported assumptions. The existing `http-adapter.ts` can stay for legacy unit tests but must no longer be the live factory adapter. All calls are server-side.

```ts
import { createHash } from "node:crypto";
import { z } from "zod";
import type { StockLaraCredentials } from "./credentials.js";
import type { SupplierAdapter, SupplierAdapterHealth, SupplierBalanceDTO,
  SupplierCreateOrderInput, SupplierCreateOrderResult, SupplierOrderStatusResult,
  SupplierProductDTO } from "./types.js";
import { CircuitBreaker, TokenBucketRateLimiter } from "./resilience.js";

const money = z.number().finite().nonnegative();
const identifier = z.string().min(1).max(128);
const rawProduct = z.object({
  id: identifier,
  name_ar: z.string().optional(), name_en: z.string().min(1),
  desc_en: z.string().optional(), your_price: money,
  stock: z.union([z.number().int().nonnegative().max(2147483647), z.literal("unlimited")]),
  is_manual: z.boolean()
});
const productsResponse = z.object({ success: z.literal(true), products: z.array(rawProduct) });
const purchaseCompleted = z.object({ success: z.literal(true), status: z.literal("completed"),
  codes: z.array(z.string().min(1)).min(1), total_price: money, order_id: identifier.optional() });
const purchasePending = z.object({ success: z.literal(true), status: z.literal("pending_manual"),
  order_id: identifier, total_price: money });
// The supplier has not supplied an exhaustive order-details schema. Only accept the
// direct fields described in its example; wrapped or other status responses require mapping.
const orderDetail = z.object({ status: z.string(), order_id: identifier.optional(),
  codes: z.array(z.string().min(1)).optional(), total_price: money.optional(),
  success: z.boolean().optional() });
const changesResponse = z.object({ events: z.array(z.object({
  event_type: z.string(), product_id: identifier.optional(), data: z.unknown().optional()
})), cursor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) });

type Options = { credentials: StockLaraCredentials; docsVerified: boolean;
  livePurchasesEnabled: boolean; contractConfirmed: boolean; currency: "" | "USD";
  balanceJsonPath: string; timeoutMs: number; rateLimitRps: number;
  fetcher?: typeof fetch };

type ResponseData = { status: number; body: unknown };
const uncertain = (code: string): SupplierCreateOrderResult => ({ outcome: "UNCERTAIN",
  errorCode: code, errorMessage: "Supplier purchase outcome needs reconciliation; do not retry" });
const rejected = (code: string): SupplierCreateOrderResult => ({ outcome: "DEFINITIVE_FAILURE",
  errorCode: code, errorMessage: code });

export class StockLaraAdapter implements SupplierAdapter {
  readonly mode = "http" as const;
  private readonly limiter: TokenBucketRateLimiter;
  private readonly circuit = new CircuitBreaker(5, 30_000);
  constructor(private readonly options: Options) {
    this.limiter = new TokenBucketRateLimiter(options.rateLimitRps);
  }
  supportsIdempotentCreate(): boolean { return false; }
  private assertRead(): void {
    if (!this.options.docsVerified) throw new Error("Supplier contract not approved for read-only integration");
  }
  private assertCurrency(): void {
    if (this.options.currency !== "USD") throw new Error("Confirm supplier currency before catalog import");
  }
  private async request(method: "GET" | "POST", path: string, body?: unknown): Promise<ResponseData> {
    this.assertRead();
    await this.limiter.acquire();
    this.circuit.assertReady();
    let response: Response;
    try {
      response = await (this.options.fetcher ?? fetch)(this.options.credentials.baseUrl + path, {
        method, redirect: "error", signal: AbortSignal.timeout(this.options.timeoutMs),
        headers: { Authorization: `Bearer ${this.options.credentials.apiKey}`,
          Accept: "application/json", ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
        ...(method === "POST" ? { body: JSON.stringify(body) } : {})
      });
    } catch {
      this.circuit.recordFailure("TRANSPORT_ERROR");
      throw new Error("Supplier transport failure");
    }
    if (response.status >= 500 || response.status === 429) this.circuit.recordFailure(`HTTP_${response.status}`);
    else if (response.ok) this.circuit.recordSuccess();
    let parsed: unknown;
    try { parsed = await response.json(); } catch { throw new Error("Supplier returned invalid JSON"); }
    return { status: response.status, body: parsed };
  }
  private async get(path: string): Promise<unknown> {
    const r = await this.request("GET", path);
    if (r.status < 200 || r.status >= 300) throw new Error(`Supplier read failed (HTTP ${r.status})`);
    return r.body;
  }
  async authenticate(): Promise<{ ok: boolean; message: string }> {
    try {
      const parsed = productsResponse.safeParse(await this.get("/products"));
      return parsed.success ? { ok: true, message: "Product endpoint authenticated" } :
        { ok: false, message: "Product response did not match contract" };
    } catch { return { ok: false, message: "Supplier connection failed" }; }
  }
  async listProducts(): Promise<SupplierProductDTO[]> {
    this.assertCurrency();
    const parsed = productsResponse.safeParse(await this.get("/products"));
    if (!parsed.success) throw new Error("Unexpected supplier product response");
    const ids = new Set<string>();
    return parsed.data.products.map((p) => {
      if (ids.has(p.id)) throw new Error("Duplicate supplier product ID in snapshot");
      ids.add(p.id);
      const stableSku = `SL-${createHash("sha256").update(p.id).digest("hex").slice(0,24)}`;
      return { supplierProductId: p.id, skuHint: stableSku, title: p.name_en,
        categorySlug: "stock-lara", categoryName: "Digital Products",
        shortDescription: (p.desc_en ?? "").slice(0, 180), description: p.desc_en ?? "",
        supplierCostDecimal: p.your_price, supplierCurrency: "USD",
        stock: p.stock === "unlimited" ? 0 : p.stock, stockUnlimited: p.stock === "unlimited",
        deliveryMode: p.is_manual ? "MANUAL" : "INSTANT" };
    });
  }
  async getProductStock(supplierProductId: string) {
    const p = (await this.listProducts()).find(x => x.supplierProductId === supplierProductId);
    return { supplierProductId, stock: p?.stock ?? 0, stockUnlimited: p?.stockUnlimited ?? false,
      available: Boolean(p && (p.stockUnlimited || p.stock > 0)) };
  }
  async getBalance(): Promise<SupplierBalanceDTO> {
    this.assertCurrency();
    const path = this.options.balanceJsonPath;
    if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(path))
      throw new Error("Supplier balance path not confirmed");
    let node = await this.get("/balance");
    if (node && typeof node === "object" && "success" in node && node.success === false)
      throw new Error("Supplier rejected balance request");
    for (const key of path.split(".")) {
      if (["__proto__", "prototype", "constructor"].includes(key) ||
          !node || typeof node !== "object" || !Object.hasOwn(node, key)) throw new Error("Unexpected supplier balance response");
      node = (node as Record<string, unknown>)[key];
    }
    const parsed = money.safeParse(node);
    if (!parsed.success) throw new Error("Unexpected supplier balance value");
    return { availableBalanceUsd: parsed.data, currency: "USD", updatedAt: new Date() };
  }
  async createOrder(input: SupplierCreateOrderInput): Promise<SupplierCreateOrderResult> {
    if (!this.options.livePurchasesEnabled || !this.options.contractConfirmed || !this.options.docsVerified ||
        this.options.currency !== "USD") return rejected("LIVE_PURCHASE_DISABLED");
    if (input.quantity !== 1 || !input.buyerInfo || !/^@[A-Za-z0-9_]{1,32}$/.test(input.buyerInfo))
      return rejected("UNSUPPORTED_QUANTITY_OR_BUYER");
    if (!Number.isFinite(input.expectedMaxUnitCostUsd) || input.expectedMaxUnitCostUsd < 0)
      return rejected("INVALID_COST_LIMIT");
    // Recheck immediately before purchase. A supplier-side price cap is not documented;
    // this local check cannot make the supplier price atomic. Owner must accept residual risk.
    try {
      const p = (await this.listProducts()).find(x => x.supplierProductId === input.supplierProductId);
      if (!p || !(p.stockUnlimited || p.stock >= 1)) return rejected("OUT_OF_STOCK_BEFORE_PURCHASE");
      if (p.supplierCostDecimal > input.expectedMaxUnitCostUsd) return rejected("COST_CHANGED");
      const balance = await this.getBalance();
      if (balance.availableBalanceUsd < p.supplierCostDecimal) return rejected("INSUFFICIENT_BALANCE_BEFORE_PURCHASE");
    } catch { return rejected("PRE_PURCHASE_READ_FAILED"); } // POST was not attempted
    let r: ResponseData;
    try {
      r = await this.request("POST", "/purchase", { product_id: input.supplierProductId,
        qty: input.quantity, buyer_info: input.buyerInfo });
    } catch { return uncertain("PURCHASE_TRANSPORT_OR_PARSE_ERROR"); }
    // Never blindly retry. Only classify supplier-declared documented rejections as definitive;
    // 429, 5xx, 3xx and all unrecognized responses remain uncertain.
    if (r.status >= 500 || r.status === 429 || r.status < 200 || (r.status >= 300 && r.status < 400))
      return uncertain(`PURCHASE_HTTP_${r.status}`);
    const error = z.object({ error: z.string(), success: z.literal(false).optional(),
      status: z.undefined().optional(), codes: z.undefined().optional(), order_id: z.undefined().optional() }).safeParse(r.body);
    if (error.success && (r.status < 300 || r.status === 400 || r.status === 409 || r.status === 422)) {
      if (error.data.error === "Insufficient balance") return rejected("SUPPLIER_INSUFFICIENT_BALANCE");
      if (error.data.error === "Not enough stock") return rejected("SUPPLIER_OUT_OF_STOCK");
    }
    if (r.status >= 300) return uncertain(`PURCHASE_HTTP_${r.status}`);
    const completed = purchaseCompleted.safeParse(r.body);
    if (completed.success) return { outcome: "FULFILLED", supplierOrderId: completed.data.order_id ?? null,
      deliveryPayload: { codes: completed.data.codes }, deliverySummary: "Digital redemption code delivered",
      unitCostDecimal: completed.data.total_price / input.quantity };
    const pending = purchasePending.safeParse(r.body);
    if (pending.success) return { outcome: "PROCESSING", supplierOrderId: pending.data.order_id,
      unitCostDecimal: pending.data.total_price / input.quantity };
    return uncertain("UNRECOGNIZED_PURCHASE_RESPONSE");
  }
  async getOrderStatus(params: { supplierOrderId?: string; idempotencyKey: string }): Promise<SupplierOrderStatusResult> {
    if (!params.supplierOrderId) return { found: false, status: "NOT_FOUND", reason: "No supplier reference; operator review required" };
    const ref = params.supplierOrderId;
    if (!identifier.safeParse(ref).success) throw new Error("Invalid supplier order reference");
    const r = await this.request("GET", `/order/${encodeURIComponent(ref)}`);
    if (r.status === 404) return { found: false, status: "NOT_FOUND", reason: "Supplier reference not found; not proof of non-purchase" };
    if (r.status < 200 || r.status >= 300) throw new Error("Supplier order lookup failed");
    const parsed = orderDetail.safeParse(r.body);
    if (!parsed.success || parsed.data.success === false || (parsed.data.order_id && parsed.data.order_id !== ref))
      throw new Error("Unexpected supplier order details");
    const d = parsed.data;
    if (d.status === "completed" && d.codes?.length) return { found: true, status: "FULFILLED",
      supplierOrderId: ref, deliveryPayload: { codes: d.codes }, deliverySummary: "Digital redemption code delivered",
      ...(d.total_price !== undefined ? { unitCostDecimal: d.total_price } : {}) };
    if (d.status === "pending_manual") return { found: true, status: "PROCESSING", supplierOrderId: ref };
    // No documented terminal failure status; don't invent one or trigger a refund automatically.
    throw new Error("Unmapped supplier order status; operator review required");
  }
  async listChanges(since: number) {
    if (!Number.isSafeInteger(since) || since < 0) throw new Error("Invalid change cursor");
    const parsed = changesResponse.safeParse(await this.get(`/changes?since=${since}`));
    if (!parsed.success || parsed.data.cursor < since) throw new Error("Unexpected supplier change response");
    return { cursor: parsed.data.cursor, events: parsed.data.events.map(e => ({ type: e.event_type, productId: e.product_id })) };
  }
  // No verified signing mechanism; polling is authoritative until supplier confirms one.
  verifyWebhookSignature(_rawBody: string, _signatureHeader: string | null): boolean { return false; }
  getHealth(): SupplierAdapterHealth {
    const state = this.circuit.snapshot();
    return { mode: "http", configured: true, docsVerified: this.options.docsVerified,
      livePurchasesEnabled: this.options.livePurchasesEnabled && this.options.contractConfirmed,
      circuitState: state.state, consecutiveFailures: state.consecutiveFailures, lastError: state.lastError };
  }
}
```

**Review notes for Codex:** The supplier's instant response has no ID, so `null` is intentional. The manual-order detail parser accepts only the described direct response; if the actual response is wrapped, map it from confirmed evidence, not conjecture. If a completed purchase has an unexpected/malformed price or payload, mark uncertain, do not repurchase; operator may have to recover from supplier portal. Do not treat `new_balance` as authoritative financial settlement; fetch balance separately. Add request body size/response size bounds and a distributed rate limiter before production; the existing process-local limiter cannot enforce total rate across services. Limit buyer_info to a verified Telegram username with user notice, unless seller confirms an alternate safe format. No passwords or customer account credentials sent to supplier.

### 4.3 MODIFY `packages/core/src/supplier/factory.ts`

Replace the live factory construction with the following. Preserve existing `createSupplierAdapter(options?: { verifiedSpec?: StockLaraVerifiedApiSpec; forceMock?: boolean })` signature for existing tests/callers if needed; `verifiedSpec` is legacy and must not override the new live adapter. The legacy adapter may remain in code only for its existing tests. Use a shared instance per process; use Redis for distributed limits and health in production. Keep reset function clearing both cached adapters.

```ts
// New imports
import { resolveStockLaraCredentials } from "./credentials.js";
import { StockLaraAdapter } from "./stock-lara-adapter.js";
let sharedLiveAdapter: StockLaraAdapter | null = null;

// Replace the old `return new HttpStockLaraAdapter({...})` branch:
if (!sharedLiveAdapter) {
  sharedLiveAdapter = new StockLaraAdapter({
    credentials: resolveStockLaraCredentials({
      connectionCode: env.SUPPLIER_CONNECTION_CODE,
      baseUrl: env.SUPPLIER_API_BASE_URL, apiKey: env.SUPPLIER_API_KEY
    }),
    docsVerified: env.SUPPLIER_API_DOCS_VERIFIED,
    livePurchasesEnabled: env.ENABLE_LIVE_SUPPLIER_PURCHASES,
    contractConfirmed: env.SUPPLIER_LIVE_CONTRACT_CONFIRMED,
    currency: env.SUPPLIER_CURRENCY,
    balanceJsonPath: env.SUPPLIER_BALANCE_JSON_PATH,
    timeoutMs: env.SUPPLIER_TIMEOUT_MS, rateLimitRps: env.SUPPLIER_RATE_LIMIT_RPS
  });
}
return sharedLiveAdapter;
```

Remove now-unused `HttpStockLaraAdapter` value import; retain type import if signature kept. In `resetSharedSupplierAdapter()` set `sharedLiveAdapter = null` too. In `packages/core/src/index.ts` add exports:

```ts
export * from "./supplier/credentials.js";
export * from "./supplier/stock-lara-adapter.js";
```

Do not export core into a client-side Next.js bundle. Only call from server routes and workers.

## 5. Database, inventory and delivery type

### 5.1 MODIFY `packages/db/prisma/schema.prisma`

Add enum and fields below (do not replace existing models). Keep historical data and original migration intact. Generate a new migration with Prisma and inspect the generated SQL. A fresh isolated staging/live database must not be seeded with demo products. For any existing database, explicitly classify historical rows before launch rather than guessing source from product ID.

```prisma
enum DeliveryMode {
  UNKNOWN
  INSTANT
  MANUAL
}

// Inside Product:
// source is a String for compatibility with existing adapter.mode (`mock` | `http`).
// Unknown historical provenance must not be published live.
  supplierSource         String       @default("unknown")
  supplierStockUnlimited Boolean     @default(false)
  deliveryMode           DeliveryMode @default(UNKNOWN)
  supplierDeleted        Boolean      @default(false)

// Inside OrderItem:
  deliveryModeSnapshot   DeliveryMode @default(UNKNOWN)

// Inside SupplierOrderAttempt:
  acceptedCostUsd        Decimal?     @db.Decimal(12, 4)

// Add new models (no changes to original order relations needed):
model SupplierSyncCursor {
  id            String   @id
  cursor        BigInt   @default(0)
  lastPolledAt  DateTime?
  updatedAt     DateTime @updatedAt
}

model FulfillmentOutbox {
  orderId       String   @id
  createdAt     DateTime @default(now())
  dispatchedAt  DateTime?
  @@index([dispatchedAt, createdAt])
}

model DeliveryNotification {
  orderId       String   @id
  telegramId    String
  createdAt     DateTime @default(now())
  sentAt        DateTime?
  attempts      Int      @default(0)
  nextAttemptAt DateTime @default(now())
  @@index([sentAt, nextAttemptAt])
}

model DuplicatePaymentReview {
  telegramChargeId String   @id
  orderId          String
  telegramId       String
  amountXtr        Int
  createdAt        DateTime @default(now())
  resolvedAt       DateTime?
  @@index([resolvedAt, createdAt])
}
```

Add a unique `(orderId, attemptNumber)` index to `SupplierOrderAttempt` if historical rows permit it. If implementing future multi-item support add `orderItemId` foreign key, a per-item delivery record and independent state; do not claim full cart support using this temporary single-unit release. The existing `supplierProductId` is globally unique: for a mixed historical DB redesign it as `(supplierSource, supplierProductId)` and update all lookups, or use isolated databases (required here). Never auto-adopt mock authorization for real products.

From repository root:

```bash
pnpm --filter @tindiovault/db exec prisma migrate dev --name stock_lara_phase2
pnpm db:generate
pnpm build:packages
```

In CI/staging/production use `prisma migrate deploy` with the approved DB URL, not `migrate dev`. Update test DB harness migrations and integration cleanup/truncate lists to include the new tables. Check `packages/db/src/pglite-server.ts`, `packages/db/src/client.ts`, `packages/db/src/seed.ts`, and `tests/e2e/e2e-server.mjs`. Demo seed sets `supplierSource: "mock"`, `deliveryMode: "INSTANT"` explicitly. In live environments run a separate seed for business settings and real admin, not products or example orders. Do not reset production passwords on re-seed.

### 5.2 NEW `packages/core/src/services/inventory-policy.ts`

```ts
export function hasStock(product: { supplierStock: number; supplierStockUnlimited: boolean }, quantity = 1): boolean {
  return Number.isSafeInteger(quantity) && quantity > 0 &&
    (product.supplierStockUnlimited || product.supplierStock >= quantity);
}
export function formatStock(stock: number, unlimited: boolean): string {
  return unlimited ? "Unlimited" : String(stock);
}
```

Export from `packages/core/src/index.ts`. This is a pure function; client-side Next.js UI should use its own lightweight formatter or import an isolated client-safe module, not the entire server core barrel.

### 5.3 MODIFY `packages/core/src/services/catalog.service.ts`

In `syncCatalogFromSupplier` after fetching supplier products, validate the complete response before performing DB changes. When `adapter.mode === "http"`, reject mixed provenance and require `SUPPLIER_CURRENCY=USD`, verified completeness before deletion detection, and settings FX=1. If any invalid product or currency appears, do not publish a successful sync. For each product, add the following to create data:

```ts
supplierSource: adapter.mode,
supplierStockUnlimited: sp.stockUnlimited ?? false,
deliveryMode: sp.deliveryMode ?? (adapter.mode === "mock" ? "INSTANT" : "UNKNOWN"),
supplierDeleted: false,
```

For the existing-product branch, verify `existing.supplierSource === adapter.mode` before applying updates. Explicitly handle unknown historical source by requiring migration/operator classification. Add to update data:

```ts
supplierStockUnlimited: sp.stockUnlimited ?? false,
deliveryMode: sp.deliveryMode ?? (adapter.mode === "mock" ? "INSTANT" : "UNKNOWN"),
supplierDeleted: false,
// Keep locally assigned category, pricing policy and authorization, but refresh supplier content.
title: sp.title,
shortDescription: sp.shortDescription,
description: sp.description,
```

If live catalog is confirmed complete and a full snapshot succeeds, soft-disable missing products before marking sync successful:

```ts
if (adapter.mode === "http" && getEnv().SUPPLIER_CATALOG_COMPLETE_CONFIRMED) {
  await prisma.product.updateMany({
    where: { supplierSource: "http", supplierProductId: { notIn: supplierProducts.map(p => p.supplierProductId) } },
    data: { supplierDeleted: true, isActive: false, supplierStock: 0, supplierStockUnlimited: false }
  });
}
```

Import `getEnv` and `hasStock`. Do not soft-delete based on a failed, incomplete, or paginated response. Require explicit operator approval before reactivating previously deleted products. Use one DB transaction for snapshot upserts and deletion where feasible, with network calls outside it. A live product with an unknown delivery type, stale stock, invalid cost or below-minimum margin must not be sellable. Require review when a product changes delivery type or price beyond guard limits. Disable rather than keep accepting underpriced checkout. Low-stock alerts must exclude unlimited stock; change both `created` and `updated` conditions accordingly.

In `listPublicProducts`, `getPublicProduct` and `listPublicCategories`, scope published products to `supplierSource` matching runtime adapter, `supplierDeleted: false`, valid authorized/active/category fields, and known delivery mode. Use `AND` for independent filters; existing search uses `OR`, so don't overwrite it with stock OR. For stock-only add:

```ts
...(filter.inStockOnly ? { AND: [{ OR: [
  { supplierStockUnlimited: true }, { supplierStock: { gt: 0 } }
] }] } : {}),
```

Combine correctly with other AND clauses, especially category filters. Include these fields in public list and detail DTOs (not cost, API credentials or vendor wallet):

```ts
stock: p.supplierStock, // use product variable in getPublicProduct
stockUnlimited: p.supplierStockUnlimited,
deliveryMode: p.deliveryMode,
inStock: hasStock(p),
```

Update `adminSetProductAuthorization` to require correct source, non-deleted row and known delivery mode before activation. In live mode disallow editing authoritative supplier stock through admin; preserve retail markup control, enforce margin floor and actual currency.

### 5.4 MODIFY `packages/core/src/services/cart.service.ts`, `order.service.ts`, `payment.service.ts`

Replace stock comparisons with `hasStock(product, quantity)`, including cart availability, set-cart validation, checkout and precheckout. Require matching source, not deleted, current authorization and known delivery mode. Include `stockUnlimited` and `deliveryMode` on cart DTOs. For live checkout ensure username exists before invoice, display privacy notice that username is passed to supplier for fulfillment. Enforce one SKU/one unit server-side; no relying on UI alone. In `createCheckoutOrder`, after merge (before DB work), add:

```ts
if (getEnv().SUPPLIER_ADAPTER_MODE === "http" &&
    (mergedQty.size !== 1 || Array.from(mergedQty.values())[0] !== 1)) {
  throw new CheckoutValidationError("SINGLE_ITEM_ONLY", "Please buy one item per order during the initial release");
}
if ([...mergedQty.values()].some(q => q > 20)) {
  throw new CheckoutValidationError("INVALID_QUANTITY", "Combined quantity exceeds the allowed limit");
}
```

For `orderItemsData` include `deliveryModeSnapshot` with the generated Prisma `DeliveryMode` type and populate `product.deliveryMode`. For real-mode orders, verify currency and FX=1 until other currencies supported. Stop showing a product as instantly delivered if manual. Add explicit invoice expiry (persist `expiresAt`, validate in precheckout and reconcile late successful payments; never discard a confirmed payment). Add stock reservation/concurrency policy to avoid two users paying for the same last unit; supplier stock can still change externally, so recover/refund definitive failures. Prevent unauthorized product activation between invoice creation and purchase without losing the customer's payment.

### 5.5 Fix checkout idempotency in `packages/core/src/services/order.service.ts`

Import `createHash` alongside `randomBytes` and replace the existing `idemKey` computation. Keep existing `idempotencyKey` column but derive a customer-scoped key. On an existing checkout verify its owner and canonical items; reject a changed request instead of returning the old order. The current global lookup can return someone else's order.

```ts
const requestKey = input.idempotencyKey ?? randomBytes(16).toString("hex");
const idemKey = "chk-" + createHash("sha256")
  .update(JSON.stringify([input.userId, requestKey])).digest("hex");
const canonicalItems = (entries: Array<[string, number]>) =>
  JSON.stringify(entries.sort(([a], [b]) => a.localeCompare(b)));
const requestFingerprint = canonicalItems([...mergedQty.entries()]);
// Inside transaction, replace existingByIdem return:
if (existingByIdem) {
  const existingFingerprint = canonicalItems(existingByIdem.items.map(i => [i.productId, i.quantity]));
  if (existingByIdem.userId !== input.userId || existingByIdem.source !== input.source ||
      existingFingerprint !== requestFingerprint) {
    throw new CheckoutValidationError("IDEMPOTENCY_CONFLICT", "Checkout request does not match existing order");
  }
  return existingByIdem;
}
```

Handle unique constraint races by refetching and revalidating the winning order; add concurrent request tests. Do not reuse the key for a genuinely new checkout. Apply expiry and cancellation logic carefully for historical invoices.

## 6. Payment and fulfillment integrity — launch blockers

### 6.1 MODIFY `apps/web/src/app/api/miniapp/checkout/route.ts`

Telegram Stars invoice must use exactly one price line, even when the future cart contains many items. Replace existing `prices: order.items.map(...)`:

```ts
prices: [{ label: "TindioVault Order", amount: order.totalXtr }],
```

In `apps/bot/src/bot.ts`, inspect `startBotCheckout` and ensure `replyWithInvoice` also uses one combined price. Keep `provider_token: ""`, `currency: "XTR"`. Never call `/purchase` from invoice generation, Buy callback, precheckout, or a frontend checkout route. Use successful-payment events only. Reference: https://core.telegram.org/bots/payments-stars and https://core.telegram.org/bots/api#createinvoicelink .

### 6.2 MODIFY `packages/core/src/services/payment.service.ts`

Replace `isLivePaymentsEnabled` with a fail-closed local gate. The code below uses current `SupplierSyncLog` and settings. This does NOT replace pre-purchase cost/stock/balance rechecks or distributed readiness monitoring. Add live worker heartbeat/queue health before approval (see prompt). For read-only development, keep flags off.

```ts
export async function isLivePaymentsEnabled(prisma: PrismaClient): Promise<boolean> {
  const env = getEnv();
  if (!env.ENABLE_LIVE_PAYMENTS || !env.ENABLE_LIVE_SUPPLIER_PURCHASES ||
      !env.SUPPLIER_API_DOCS_VERIFIED || !env.SUPPLIER_LIVE_CONTRACT_CONFIRMED ||
      !env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED || env.SUPPLIER_CURRENCY !== "USD" ||
      env.SUPPLIER_ADAPTER_MODE !== "http" || env.QUEUE_MODE !== "bullmq") return false;
  const [settings, lastSync] = await Promise.all([
    prisma.businessSetting.findUnique({ where: { id: "default" } }),
    prisma.supplierSyncLog.findFirst({ where: { adapterMode: "http", status: { in: ["SUCCEEDED", "FAILED"] } },
      orderBy: { startedAt: "desc" } })
  ]);
  if (!settings?.livePaymentsEnabled || !settings.liveSupplierPurchasesEnabled ||
      Number(settings.supplierFxToUsd) !== 1 || lastSync?.status !== "SUCCEEDED" ||
      !lastSync.finishedAt || lastSync.supplierBalanceUsd === null ||
      Number(lastSync.supplierBalanceUsd) <= 0) return false;
  return Date.now() - lastSync.finishedAt.getTime() <= env.SUPPLIER_MAX_CATALOG_AGE_SECONDS * 1000;
}
```

`validatePreCheckout` must apply this guard for real mode, plus username/ownership, expiry, stock, quantity and currency/price checks. In Telegram test/mock mode, use explicit separate test config; don't simulate payments against real catalog or real adapter. `simulateDevPaymentForOrder` must require `SUPPLIER_ADAPTER_MODE === "mock"`, `ENABLE_LIVE_SUPPLIER_PURCHASES === false`, development/test and test DB. Do not reject or drop an already successful real payment solely because the kill switch is now on: persist it and hold for safe resolution/refund. Update admin settings route to refuse enabling billing if the other gates aren't satisfied; the DB flag alone cannot override environment safety.

### 6.3 Transactional outbox (same file)

The existing `verifyAndRecordSuccessfulPayment` commits a paid order, then calls `dispatchFulfillment`. A crash or Redis failure between those statements strands the order. Add this operation **inside the same transaction** immediately after recording verified payment and updating status to `FULFILLMENT_QUEUED`:

```ts
await tx.fulfillmentOutbox.upsert({ where: { orderId: order.id }, update: {},
  create: { orderId: order.id } });
```

Keep immediate dispatch as best effort (catch sanitized failures; outbox is durable). When actual dispatch succeeds, mark outbox dispatched. For tests retaining inline mode, ensure only mock orders use inline dispatch. Also backfill/repair paid queued orders without an outbox before rollout, never rerun a supplier-processing order blindly. If different real charge IDs are received for an already paid invoice, persist a separate `DuplicatePaymentReview` record, alert admin and reconcile/refund that charge independently (never fulfill twice). A repeated same charge must remain idempotent; compare original ownership/amount/payload on replay. To avoid races, use an atomic claim of `AWAITING_PAYMENT` within the transaction or row lock; on concurrent conflict re-read payment state and record any distinct charge for review. Do not pretend a duplicate real charge was never received. Include payment classification in ledgers and avoid counting it twice as revenue.

### 6.4 NEW `apps/worker/src/outbox.ts` (concrete worker helper)

```ts
import { getPrisma } from "@tindiovault/db";
import { getFulfillmentQueue } from "./queues.js";

export async function drainFulfillmentOutbox(): Promise<void> {
  const prisma = getPrisma();
  const rows = await prisma.fulfillmentOutbox.findMany({
    where: { dispatchedAt: null }, orderBy: { createdAt: "asc" }, take: 50
  });
  const queue = getFulfillmentQueue();
  for (const row of rows) {
    const order = await prisma.order.findUnique({ where: { id: row.orderId }, select: { status: true } });
    if (!order || !["PAID_VERIFIED", "FULFILLMENT_QUEUED"].includes(order.status)) {
      await prisma.fulfillmentOutbox.update({ where: { orderId: row.orderId }, data: { dispatchedAt: new Date() } });
      continue;
    }
    const jobId = `fulfill_${row.orderId}`;
    await queue.add("fulfill-order", { type: "fulfill-order", orderId: row.orderId }, {
      jobId, attempts: 1, removeOnComplete: 500, removeOnFail: 500
    });
    await prisma.fulfillmentOutbox.update({ where: { orderId: row.orderId }, data: { dispatchedAt: new Date() } });
  }
}
```

Call from dedicated scheduled worker task every 10–15 seconds. Extend `AutomationJobData` in `apps/worker/src/queues.ts`, dispatch switch and `upsertJobScheduler` in `apps/worker/src/worker.ts`. Add periodic DB-vs-queue reconciliation: if Redis is reset or job is failed/missing and order remains verified/queued with NO supplier attempt, recreate job safely (remove retained failed job only after checking state, use DB claim, never requeue in-flight purchase). Do not mark order fulfilled just because enqueue succeeded. The outbox is at-least-once delivery; existing atomic state claim is still required. Use proper leases/locks to avoid overlap across instances.

### 6.5 MODIFY `packages/core/src/services/fulfillment.service.ts`

For initial live mode, enforce exactly one item qty=1 before any external purchase. Require real payment (not DEV-SIM-XTR), fresh supplier data, proper source, current authorization, confirmed username, and explicit live flags/settings. If gate is off, hold paid order for review/refund without upstream spending. Guard state transitions so a refund/kill switch cannot race a new purchase. Use the seller's documented body, adding `buyerInfo` to adapter call:

```ts
buyerInfo: preCheck.user.username ? `@${preCheck.user.username.replace(/^@/, "")}` : undefined,
```

Retain `expectedMaxUnitCostUsd`, but remove the current arbitrary 15% tolerance. Set it to the verified allowable unit cost given price and minimum margin, using existing pricing engine and order snapshot. The supplier does not support an atomic server-side cap in the supplied contract: do not claim a local read makes this guarantee absolute. Owner must acknowledge cost-change risk before activation. Store actual total supplier cost from accepted purchase result, including losses; alert if it exceeds expected cap. Do not expose codes in logs, audit events or error strings.

In the pending-manual branch, update attempt and order in one transaction:

```ts
await prisma.$transaction(async tx => {
  await tx.supplierOrderAttempt.update({ where: { id: attempt.id }, data: {
    status: "IN_FLIGHT", supplierOrderId: supplierRes.supplierOrderId,
    acceptedCostUsd: supplierRes.unitCostDecimal === undefined ? undefined :
      roundMoney(supplierRes.unitCostDecimal * item.quantity, 4)
  } });
  await tx.order.update({ where: { id: preCheck.id }, data: {
    status: "SUPPLIER_PROCESSING", supplierOrderId: supplierRes.supplierOrderId
  } });
});
```

Do not return codes for pending manual orders; send a status notification. In the instant branch `supplierOrderId` can be `null`: update attempt with nullable field; change delivery bundle type to `supplierOrderId: string | null`; only push non-null IDs into `supplierOrderIds`; set order field to `supplierOrderIds.length ? supplierOrderIds.join(",") : null`. Never invent or use internal attempt ID as upstream reference. For non-unlimited stock, prefer authoritative sync after purchase or atomic bounded stock decrement with stock >= qty; skip decrements for unlimited. Never let stock become negative. An external stock event may already account for this purchase, so avoid double decrement by refreshing authoritative snapshot instead.

**Essential transaction change:** immediately after receiving a completed purchase response, encrypt payload then persist attempt success, delivery, actual cost, order state and notification outbox in one DB transaction. Do not update attempt to SUCCEEDED and later separately persist codes. For the initial single-item path move the existing final transaction into the successful branch and return afterward; preserve old mock path only if tested. Use `encryptDeliveryData({items:[{itemId: item.id, sku: item.skuSnapshot, title: item.productTitleSnapshot, supplierOrderId: supplierRes.supplierOrderId, delivery: supplierRes.deliveryPayload}]}, encryptionKey)` with existing crypto helper. Use the current `OrderDelivery` fields, unique orderId and safe CAS state updates. If database write fails after POST, leave durable `IN_FLIGHT` attempt; do not retry purchase. Instant response without order ID means automatic recovery may be impossible after a crash. Recover manually via verified supplier order details; treat as launch risk and ask seller for idempotency/reference support.

### 6.6 Manual order reconciliation

In `reconcileOrderWithSupplier`, select correct durable attempt; for initial release enforce single item. Query `/order/:id` only for actual supplier reference. `NOT_FOUND` is not evidence of failed purchase; keep under review. An `IN_FLIGHT` attempt without reference is an uncertain order; no retry and no automatic refund solely on that basis. If supplier confirms `completed` with codes, use existing encrypted delivery format and persist accepted cost (or confirmed completed `total_price`), not an invented cost. If the seller supplies a verified terminal failure schema, add it separately. Currently do not infer failed from unknown strings.

For completed/manual transaction create notification row alongside delivery and status:

```ts
const customer = await tx.order.findUniqueOrThrow({ where: { id: order.id },
  select: { user: { select: { telegramId: true } } } });
await tx.deliveryNotification.upsert({ where: { orderId: order.id }, update: {},
  create: { orderId: order.id, telegramId: customer.user.telegramId } });
```

Use `preCheck.id` in immediate fulfillment and `order.id` in reconcile. Add an owner-visible manual-pending status (derive from snapshot and SUPPLIER_PROCESSING, or add explicit state). Preserve paid amount and accepted supplier cost. Implement reconciliation CAS and transaction to prevent duplicate notifications/duplicate delivery if two workers see completion concurrently. Update `/api/admin/orders/[id]/reconcile/route.ts`, `/api/supplier/webhook/route.ts`, `apps/worker/src/worker.ts`, and admin operations UI accordingly. Keep webhook route disabled in live mode until verified authentication (see section 7).

### 6.7 NEW `apps/worker/src/notifications.ts` (durable private notification)

This sends a private Telegram message with a button to reveal the purchased product through existing owner-checked delivery logic. It avoids logging codes and avoids exposing credentials via chat previews. For a customer who explicitly wants direct code delivery, use the same owner checks and encrypted storage; never send codes to groups. Deliver notification at least once; a network timeout can produce duplicate notification, but never duplicate purchase.

```ts
import { getEnv } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";

export async function deliverPendingNotifications(): Promise<void> {
  const env = getEnv();
  const prisma = getPrisma();
  const rows = await prisma.deliveryNotification.findMany({ where: {
    sentAt: null, nextAttemptAt: { lte: new Date() }
  }, orderBy: { createdAt: "asc" }, take: 30 });
  for (const row of rows) {
    const order = await prisma.order.findUnique({ where: { id: row.orderId }, include: { user: true, delivery: true } });
    if (!order || order.status !== "FULFILLED" || !order.delivery || order.user.telegramId !== row.telegramId) {
      // Keep the record for operator audit; avoid repeated hot-looping.
      await prisma.deliveryNotification.update({ where: { orderId: row.orderId }, data: {
        nextAttemptAt: new Date(Date.now() + 3600_000)
      } });
      continue;
    }
    let sent = false;
    try {
      const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          chat_id: row.telegramId, text: `Your TindioVault order ${order.orderNumber} is ready. Open your order to reveal your product.`,
          protect_content: true, reply_markup: { inline_keyboard: [[{ text: "Reveal product", callback_data: `deliver:${order.id}` }]] }
        })
      });
      const result = await r.json() as { ok?: boolean };
      sent = r.ok && result.ok === true;
    } catch { /* Never log URL/token/response body. */ }
    await prisma.deliveryNotification.update({ where: { orderId: row.orderId }, data: sent ? {
      sentAt: new Date(), attempts: { increment: 1 }
    } : { attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() +
      Math.min(3600_000, 15000 * 2 ** Math.min(row.attempts, 8))) } });
  }
}
```

Use single-instance task or distributed lease; add attempt threshold and operator alert for permanent 403/blocked bot. Do not mark notification sent if Telegram reports error. Keep order history as independent access path. Add separate durable admin notification for supplier purchase accepted / pending / failed; no codes or private customer details beyond what's needed. Escape HTML if using `parse_mode: "HTML"` on dynamic strings; the helper deliberately uses plain text.

### 6.8 Refund safety (existing `packages/core/src/services/refund.service.ts`)

Do not allow refund request creation to change an uncertain/in-flight supplier order into a status that stops reconciliation. Store requests independently. Prevent full Stars refund of already partially fulfilled orders automatically; single-unit release avoids partial line items, but historical orders still need review. Implement a `PROCESSING`/`UNCERTAIN` refund operation state, atomic claim, recorded Telegram charge ID, retry reconciliation using Telegram's documented APIs/events, and explicit admin review if external result is ambiguous. Do not call `refundStarPayment` twice blindly. For definite failure with no supplier charge, approve safe customer refund according to terms and owner-approved policy. Supplier failure does not guarantee supplier refunds. Keep actual incurred supplier cost recorded. Refunds must remain operational even when new live checkout is disabled. Add tests for duplicate and concurrent requests, refund during supplier pending, refund success followed by DB outage, and separate duplicate-payment review.

## 7. Real-time synchronization (polling-first)

The seller describes `stock.sold`, `stock.added`, `stock.removed`, `product.created`, `product.updated`, `product.deleted`, and `order.completed`. Use events as hints to read authoritative state, not as trusted instructions to decrement local stock or mark a payment/fulfillment successful. The supplier says poll every 30 seconds; preserve cursor only after successful processing. Confirm cursor semantics, retention and pagination. Full catalog reconciliation every five minutes provides a fallback if feed events are lost.

### 7.1 NEW `apps/worker/src/stock-lara-sync.ts`

```ts
import { createSupplierAdapter, StockLaraAdapter, syncCatalogFromSupplier } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";

// Call from one serialized scheduler with a distributed lease. Do not allow admin
// routes to run concurrent full snapshots directly in live mode.
export async function pollStockLaraChanges(): Promise<void> {
  const adapter = createSupplierAdapter();
  if (!(adapter instanceof StockLaraAdapter)) return;
  const prisma = getPrisma();
  const state = await prisma.supplierSyncCursor.upsert({ where: { id: "stock-lara" },
    update: {}, create: { id: "stock-lara" } });
  const since = Number(state.cursor);
  if (!Number.isSafeInteger(since) || since < 0) throw new Error("Stored supplier cursor out of range");
  const changes = await adapter.listChanges(since);
  // Refresh catalog on any event (unknown types are treated conservatively).
  // Do not apply qty_sold directly: local sales and remote events may overlap.
  if (changes.events.length) {
    await syncCatalogFromSupplier(prisma, adapter, { actorType: "SYSTEM", actorId: "stock-lara-changes" });
    // Also enqueue reconcile-pending-orders when any order.completed arrives.
    // The handler verifies orders by authenticated GET /order/:id, never by event payload.
    if (changes.events.some(e => e.type === "order.completed")) {
      const { getAutomationQueue } = await import("./queues.js");
      await getAutomationQueue().add("reconcile-pending-orders", { type: "reconcile-pending-orders" });
    }
  }
  // Do not advance over failed work. A crash can replay this snapshot safely.
  const updated = await prisma.supplierSyncCursor.updateMany({
    where: { id: state.id, cursor: state.cursor },
    data: { cursor: BigInt(changes.cursor), lastPolledAt: new Date() }
  });
  if (!updated.count) throw new Error("Concurrent supplier cursor change; retry read-only synchronization");
}
```

Persist `BigInt` as a string in admin JSON (native JSON serialization fails on BigInt). Do not expose cursor as a credential. If cursor is invalid/expired, ask supplier for reset semantics; never silently reset past unprocessed changes. A full snapshot must be confirmed authoritative before marking missing products deleted.

### 7.2 MODIFY `apps/worker/src/queues.ts` and `apps/worker/src/worker.ts`

Extend existing `AutomationJobData` discriminated type with `"stock-lara-changes" | "fulfillment-outbox" | "delivery-notifications"`. Import the helpers in sections 6–7 and dispatch by `job.data.type`. Use the following scheduler additions inside `startWorkerProcess` after `automationQueue` is constructed:

```ts
await automationQueue.upsertJobScheduler("stock-lara-changes-v1", { every: 30_000 },
  { name: "stock-lara-changes", data: { type: "stock-lara-changes" } });
await automationQueue.upsertJobScheduler("fulfillment-outbox-v1", { every: 10_000 },
  { name: "fulfillment-outbox", data: { type: "fulfillment-outbox" } });
await automationQueue.upsertJobScheduler("delivery-notifications-v1", { every: 15_000 },
  { name: "delivery-notifications", data: { type: "delivery-notifications" } });
```

Replace existing catalog scheduler interval 15 minutes with 5 minutes; for known manual orders schedule a read-only reconciliation sweep every 30–60 seconds, honoring confirmed limits and backoff. Separate notification/outbox work from slow supplier reads so blocked supplier polling cannot starve payments. Avoid overlapping catalog refreshes: use a single serialized catalog queue plus a cross-instance lease (Redis SET NX PX with random token, bounded renewal and atomic compare-and-delete release, or a PostgreSQL advisory lock held on one actual connection). Do not hold DB transactions during network requests. Enqueue `/sync` and admin sync onto that same queue. Track last successful snapshot/last change poll/worker heartbeat/queue lag; clear readiness when stale. Existing `runReconciliationSweep` only queries `UNCERTAIN` and `SUPPLIER_PROCESSING`; retain this and also detect stranded queued orders separately. Do not interpret missing order ID as permission to repurchase. Reconciliation must run even when new sales disabled. Do not rely on clock time for feed cursor beyond what supplier documents.

### 7.3 MODIFY `apps/web/src/app/api/supplier/webhook/route.ts`

Before creating adapter or parsing payload, return a disabled response for live mode until seller supplies a signing/authentication method:

```ts
if (getEnv().SUPPLIER_ADAPTER_MODE === "http") {
  return NextResponse.json({ ok: false, error: "Supplier webhooks disabled; polling active" }, { status: 503 });
}
```

Import `getEnv` from `@tindiovault/core`. Keep mock tests working only in development/staging. A secret URL alone is not verified authentication. When seller confirms signing method, implement exact raw-body signature verification, replay defense, payload size limits and event deduplication; use events only as read-only refresh triggers. Register via documented `POST /set_webhook` only after owner approval; never overwrite supplier's existing webhook destination unapproved. The supplier example does not state how to unregister; do not guess.

## 8. Bot, Mini App and admin changes

### 8.1 MODIFY `apps/bot/src/bot.ts` and `apps/bot/src/index.ts`

Do not replace current navigation with two buttons. Retain Products, Categories, My Orders, Search, Support, Terms and Mini App. Do not expose supplier wallet in customer-facing My Balance. Supplier wallet belongs to operator. Provide admin-only `/sync` and optionally `/supplierbalance` using a private chat, configured admin Telegram user IDs and appropriate server-side roles. For supplier balance prefer web admin's authenticated view. Use one live product/unit per checkout; adjust quantity controls accordingly. Keep bot UI and Mini App consistent. Reject private order/delivery/checkout commands in group chats, without exposing personal data. Keep existing ownership checks in `renderDeliveredCredentials` and order callback. Use `protect_content: true` when sending codes to authorized customers.

In `renderCatalogPage` use delivery icon and stock text:

```ts
const deliveryIcon = item.deliveryMode === "MANUAL" ? "🤝" : "⚡";
const stockBadge = !item.inStock ? "Out" : item.stockUnlimited ? "Unlimited" : `${item.stock} left`;
kb.text(`${deliveryIcon} ${item.title.slice(0, 28)} · ⭐${item.sellingPriceXtr} (${stockBadge})`,
  `prod:${item.id}:1`).row();
```

In `renderProductDetail`, replace stock-dependent quantity cap with `stockUnlimited ? maxQty : product.stock`; use `maxQty=1` for live supplier mode, hide plus/minus controls then. Add:

```ts
`<b>Delivery:</b> ${product.deliveryMode === "MANUAL" ? "🤝 Manual — awaiting supplier processing" : "⚡ Instant — subject to availability"}`,
`<b>Stock:</b> ${product.inStock ? (product.stockUnlimited ? "Unlimited" : `${product.stock} available`) : "Out of stock"}`,
```

Place these inside existing `lines` array, replace existing stock entry, don't duplicate. Escape supplier titles/descriptions and buyer input. Unknown delivery type must be hidden/blocked; never label it instant. Admin sync example to add inside `createTelegramBot` before general message handlers:

```ts
bot.command("sync", async ctx => {
  const env = getEnv();
  if (ctx.chat.type !== "private" || !getAdminChatIds(env).includes(String(ctx.from?.id ?? ""))) {
    await ctx.reply("Not authorized."); return;
  }
  if (env.QUEUE_MODE !== "bullmq") { await ctx.reply("Sync worker not configured."); return; }
  const { getAutomationQueue } = await import("@tindiovault/worker");
  await getAutomationQueue().add("catalog-sync", { type: "catalog-sync" });
  await ctx.reply("Catalog refresh queued. Check the admin dashboard for results.");
});
```

Verify `getAdminChatIds` is imported from core (if not add). In production enforce stricter admin permission binding (Telegram admin ID allowlist for private bot sync only; web RBAC remains separate). Escape all admin alert content; `sendTelegramAdminAlert` currently interpolates HTML text without escaping. Do not broadcast supplier raw error payloads. For live mode keep `/paysupport`, refund status and private delivery accessible during shutdown of new payments.

Fix polling/webhook conflict in `apps/bot/src/index.ts`: current code always invokes `bot.start()`. Choose polling for first release: require `BOT_MODE=polling`, stop the web Telegram webhook handler when polling, ensure only one bot replica consumes updates, and remove any old webhook through an owner-approved deployment step. If later enabling webhook, configure HTTPS, exact secret and registration; never run both polling and webhook simultaneously. Avoid deleting pending updates during switchover. Current `apps/web/src/app/api/telegram/webhook/route.ts` already checks a secret but creates a bot on every update; if mode is polling return 404/503. Confirm Telegram test environment credentials separate from prod.

### 8.2 MODIFY `apps/web/src/components/miniapp/types.ts`

Add fields to `MiniAppProduct` and `MiniAppCartItem` after `stock: number;`:

```ts
stockUnlimited: boolean;
deliveryMode: "INSTANT" | "MANUAL" | "UNKNOWN";
```

Add `deliveryModeSnapshot` to `MiniAppOrder.items`. Update public API DTOs in catalog/cart/order services so UI receives only safe fields. Update `apps/web/src/components/miniapp/miniapp-shell.tsx` (product card, detail modal, cart, checkout and order history): show Instant/Manual chips, Unlimited stock label, pending manual status and secure reveal button. Replace `.stock` comparisons with unlimited-aware caps; honor one unit and single product checkout for live mode while allowing dev cart. Add an explicit notice about sharing Telegram username with supplier; no passwords. Never render supplier price, balance, connection code or raw response to customer. No false "delivery within minutes" promise. Keep current design tokens and accessible mobile layouts.

### 8.3 MODIFY admin supplier API and UI

Files: `apps/web/src/app/api/admin/supplier/route.ts`, `apps/web/src/components/admin/governance-panel.tsx`, `apps/web/src/components/admin/catalog-panel.tsx`, `apps/web/src/components/admin/operations-panel.tsx`, `apps/web/src/components/admin/types.ts`, `apps/web/src/app/api/admin/settings/route.ts`, `apps/web/src/app/api/admin/products/[id]/route.ts`.

Extend existing supplier POST action enum with `"test_connection"`. Under `supplier:sync` permission, before existing sync branch:

```ts
if (body.action === "test_connection") {
  const result = await adapter.authenticate();
  return NextResponse.json({ ok: result.ok, connection: result });
}
```

Make `sync` enqueue a job in production, not directly call supplier snapshot in a request handler. Preserve mock direct sync for existing test harness if required. Sanitize exceptions (`Supplier request failed; see sanitized operational logs`), return masked configured/not configured indicators rather than credentials. Include last sync, last poll, known supplier currency, balance (authorized admin only), pending manual order count, unknown/reconciliation-required count, status of purchase gates, worker heartbeat and queue health. Add Test Connection, Sync Products, emergency pause new sales. Keep live controls read-only unless permission and deployment flags are set. Treat `GET /orders` as optional operator tool only after confirming response fields and privacy filtering; never return the last 20 raw orders to browser. Catalog admin shows manual/instant and unlimited, flags missing supplier products, preserves authorization and markup. Add source and delivery state to order review, actual supplier cost and real reference or `No supplier reference provided`. Disable blind retry action. Inspect existing RBAC permission `supplier:read`, `supplier:sync`, `resale_auth:toggle`, `pricing:write` and enforce per mutation. No admin API route returns decrypted codes unless required and explicitly authorized, audited, and owner-safe.

### 8.4 Update terms and privacy

`packages/db/src/seed.ts` currently promises immediate delivery; revise terms for instant AND manual fulfillment. Explain customer-paid Stars, supplier username disclosure, pending delivery, uncertainty, refund policy and support. Bump terms version and record accepted version, not only timestamp. Never promise supplier guarantees not verified, and authorize each product according to upstream rights. For Telegram digital products use Stars, not an unsupported external wallet. No resale of stolen accounts, illicit keys or unauthorized shared subscriptions.

## 9. Tests — concrete starter fixture tests

### NEW `tests/unit/stock-lara-adapter.test.ts`

These use only synthetic credentials and intercepted fetch. They exercise the documented payloads without contacting a real host. Balance fixture shape is a test-only example, not a supplier claim. Add further tests before launch.

```ts
import { describe, expect, it, vi } from "vitest";
import { resolveStockLaraCredentials, StockLaraAdapter } from "@tindiovault/core";

const credentials = { baseUrl: "https://larastock.store/test-only", apiKey: "TEST_KEY_NOT_REAL" };
const product = { id: "1", name_ar: "Example", name_en: "Test Voucher", desc_en: "Fixture", your_price: 3.5,
  stock: "unlimited", is_manual: false };
const input = { internalOrderId: "local-order", idempotencyKey: "local-attempt", supplierProductId: "1",
  quantity: 1, expectedMaxUnitCostUsd: 4, buyerInfo: "@testbuyer" };
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status }); }
function makeAdapter(fetcher: typeof fetch, live = false) {
  return new StockLaraAdapter({ credentials, docsVerified: true, livePurchasesEnabled: live,
    contractConfirmed: live, currency: "USD", balanceJsonPath: "fixture.balance",
    timeoutMs: 1000, rateLimitRps: 100, fetcher });
}
function purchaseFixture() {
  return vi.fn<typeof fetch>().mockResolvedValueOnce(json({ success: true, products: [product] }))
    .mockResolvedValueOnce(json({ fixture: { balance: 100 } }));
}
describe("Stock Lara documented contract", () => {
  it("decodes an unsigned fixture connection code and blocks different hosts", () => {
    const code = "conn_" + Buffer.from(JSON.stringify({ k: credentials.apiKey, u: credentials.baseUrl })).toString("base64");
    expect(resolveStockLaraCredentials({ connectionCode: code })).toEqual(credentials);
    expect(() => resolveStockLaraCredentials({ baseUrl: "https://larastock.store.attacker.invalid/x", apiKey: credentials.apiKey })).toThrow();
    expect(() => resolveStockLaraCredentials({ connectionCode: code, apiKey: "DIFFERENT_KEY" })).toThrow();
  });
  it("maps unlimited stock, price and manual delivery type", async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(json({ success: true, products: [{ ...product, is_manual: true }] }));
    const [p] = await makeAdapter(f).listProducts();
    expect(p).toMatchObject({ supplierProductId: "1", stock: 0, stockUnlimited: true, deliveryMode: "MANUAL", supplierCostDecimal: 3.5 });
    expect(f.mock.calls[0]?.[0]).toBe(`${credentials.baseUrl}/products`);
    expect(f.mock.calls[0]?.[1]).toMatchObject({ method: "GET", redirect: "error", headers: { Authorization: `Bearer ${credentials.apiKey}` } });
  });
  it("blocks all purchases while disabled", async () => {
    const f = vi.fn<typeof fetch>();
    expect(await makeAdapter(f).createOrder(input)).toMatchObject({ outcome: "DEFINITIVE_FAILURE" });
    expect(f).not.toHaveBeenCalled();
  });
  it("accepts completed response without inventing external reference", async () => {
    const f = purchaseFixture().mockResolvedValueOnce(json({ success: true, status: "completed", codes: ["DEMO-001"], total_price: 3.5, new_balance: 96.5 }));
    const result = await makeAdapter(f, true).createOrder(input);
    expect(result).toMatchObject({ outcome: "FULFILLED", supplierOrderId: null, deliveryPayload: { codes: ["DEMO-001"] } });
    const request = f.mock.calls[2]?.[1];
    expect(request?.method).toBe("POST");
    expect(JSON.parse(String(request?.body))).toEqual({ product_id: "1", qty: 1, buyer_info: "@testbuyer" });
    expect(request?.headers).not.toHaveProperty("Idempotency-Key");
  });
  it("keeps manual orders pending and uses the documented order path", async () => {
    const f = purchaseFixture().mockResolvedValueOnce(json({ success: true, status: "pending_manual", order_id: "API_TEST", total_price: 3.5 }))
      .mockResolvedValueOnce(json({ status: "completed", codes: ["DEMO-002"], total_price: 3.5 }));
    const adapter = makeAdapter(f, true);
    expect(await adapter.createOrder(input)).toMatchObject({ outcome: "PROCESSING", supplierOrderId: "API_TEST", unitCostDecimal: 3.5 });
    expect(await adapter.getOrderStatus({ supplierOrderId: "API_TEST", idempotencyKey: "local-attempt" })).toMatchObject({ status: "FULFILLED" });
    expect(f.mock.calls[3]?.[0]).toBe(`${credentials.baseUrl}/order/API_TEST`);
  });
  it("never retries ambiguous purchase", async () => {
    const f = purchaseFixture().mockRejectedValueOnce(new Error("timeout"));
    expect(await makeAdapter(f, true).createOrder(input)).toMatchObject({ outcome: "UNCERTAIN" });
    expect(f).toHaveBeenCalledTimes(3);
  });
  it("recognizes documented stock rejection", async () => {
    const f = purchaseFixture().mockResolvedValueOnce(json({ error: "Not enough stock" }, 400));
    expect(await makeAdapter(f, true).createOrder(input)).toMatchObject({ outcome: "DEFINITIVE_FAILURE", errorCode: "SUPPLIER_OUT_OF_STOCK" });
  });
  it("does not query an invented reference and rejects unsigned webhook", async () => {
    const f = vi.fn<typeof fetch>(); const adapter = makeAdapter(f);
    expect(await adapter.getOrderStatus({ idempotencyKey: "internal" })).toMatchObject({ status: "NOT_FOUND" });
    expect(f).not.toHaveBeenCalled();
    expect(adapter.verifyWebhookSignature("{}", "anything")).toBe(false);
    expect(adapter.supportsIdempotentCreate()).toBe(false);
  });
});
```

This fixture uses two pre-purchase reads followed by a test-controlled POST response. Use existing test runner aliases from `vitest.config.ts`. Do not adjust tests to hide failures. Extend cases: malformed product schema, duplicate IDs, unexpected currency/balance, 401/429/500, redirect refusal, empty codes, cost change before POST, changed manual response, unknown statuses, no username, cursor replay, invalid cursor, redaction. Add integration tests to existing `tests/integration/platform.integration.test.ts`, `bot-payments.integration.test.ts`, `bullmq-redis.integration.test.ts` and E2E `tests/e2e/platform.e2e.spec.ts` for:

- Live checkout disabled on mock/unverified/failed supplier health; real mode cannot simulate payment.
- Two customers reusing same idempotency key do not share order; same customer changed cart rejected.
- Concurrent duplicate same payment and two distinct charges; one supplier attempt only; second charge reviewed.
- Redis failure after commit, outbox re-dispatch, Redis job lost, worker restart before and after supplier response.
- No auto-retry of uncertain purchase; no reference cannot be looked up via fake ID; owner manual review.
- Manual order status stays pending, then encrypted code persists, notification outbox sends, notification failure never repurchases.
- Instant response without ID persisted atomically; unlimited stock not decremented below zero.
- Unknown/malformed purchase response remains uncertain; actual cost recorded; no code leaked.
- Deleted product hidden even if once authorized; product source isolation; full snapshot failure doesn't delete; poll cursor unchanged on error.
- Refund request during manual pending does not interrupt reconciliation; refund concurrency and external-success/DB-failure.
- Admin permissions, group-chat delivery rejection, secure owner-only code reveal, production default secrets rejected.
- Stars invoice one price line; live one product/unit restriction enforced server-side and UI; mock multi-item regression tests retained.
- UI mobile widths 390/768/1280 and dark/light Telegram theme. Verify loading, errors, manual pending, unavailable, no misleading wallet.

## 10. Deployment and repository infrastructure

- `.github/workflows/ci.yml`: current workflow watches main/develop, but repository uses master. Replace both branch arrays with `[master, main, develop]`; ensure PR and pushes run; enforce required check before merge. Inspect actual workflow results, not TASKS.md claims.
- `.gitignore`: ignore `.env.*` except `.env.example`; add local credential dumps, temporary request/response fixtures. Check `.dockerignore` excludes env files, Git history and test output; never copy secrets into Docker layers. Do not log environment values in CI.
- `Dockerfile.bot`, `Dockerfile.worker`, `Dockerfile.web`, `docker-compose.yml`: all deployed services must use same approved DB, Redis, adapter settings and key versions, with no implicit live defaults. Use `QUEUE_MODE=bullmq` for live. Local PostgreSQL/Redis bind to 127.0.0.1 instead of public interface; override hardcoded Docker DB credentials consistently. Run migrations once as release job. Use separate runtime users and least privilege.
- `railway.json` currently points to bot Dockerfile. Configure independent bot/worker services with their respective Dockerfiles; do not assume worker uses correct image automatically. Keep worker always running, not serverless cron. Start with one polling bot and one worker replica, with persistent queues and health checks. `apps/web/vercel.json` builds Next.js frontend; no long-running background process in Vercel.
- `apps/web/src/app/api/health/route.ts`: public minimal liveness response (no upstream URL, secrets, detailed balance, or raw errors); authenticated readiness view for DB, Redis, queue lag, worker heartbeat and latest supplier snapshot. Implement independent shared readiness signals for gating invoices; worker and bot must fail closed when stale. Separate deployment envs and bot tokens. Never use production keys to run Playwright or fixture scripts.
- `packages/core/src/services/analytics.service.ts`, `packages/core/src/pricing/pricing-engine.ts`, admin overview and reports: `your_price` is cost not retail. USD-only initial release is deliberate until supplier confirms currency. Stars payout is configured estimate until actual settlement; do not label estimated payout as realized cash. Deduct actual supplier cost, refunds, duplicate-charge adjustments and hosting. Keep seller wallet visible only to authorized operator.
- `README.md`, `ARCHITECTURE.md`, `DESIGN.md`, `TASKS.md`, `AGENTS.md`: document real adapter, mode gates, single item limit, manual fulfillment, polling and cursor persistence, data classification, API uncertainties, deployment and rollback. Do not mark untested tasks complete.

## 11. Second prompt — paste after code is applied, before launch

```text
Perform the integration and release audit of the implemented TindioVault Phase 2 changes against the supplied Markdown. Check all consumers of SupplierAdapter, Prisma Product, OrderItem, SupplierOrderAttempt and all new models. Use git grep for supplierStock, getProductStock, supplierOrderId, SUPPLIER_ADAPTER_MODE, verifyAndRecordSuccessfulPayment, isLivePaymentsEnabled, processOrderFulfillment, refundStarPayment, reconcileOrderWithSupplier, and createCheckoutOrder. Check all database seeds, tests and UI DTOs. Eliminate unused code, mismatch with installed versions, unsafe casts, duplicate jobs, insecure logs and accidental public secrets. Keep existing style and architecture.

Implement the remaining transaction, outbox, queue recovery, distributed lease/rate limiting, refund state machine, stock reservation, price/margin, readiness heartbeat and manual order recovery requirements before calling this production-ready. Where code blocks are proposed fragments, integrate them into the actual surrounding functions and add exact tests. Do not simulate successful implementation by just modifying documentation or removing tests. Keep both live flags false, no real POST, no real customer charge. Use synthetic mock HTTP fixtures for every supplier response. Ensure all unknown API fields/statuses stay fail closed.

Run pnpm install --frozen-lockfile; pnpm db:generate; pnpm build:packages; pnpm lint; pnpm typecheck; pnpm test; pnpm build; pnpm exec playwright install chromium (if needed); pnpm test:e2e. Test Docker builds and migrations against isolated PostgreSQL and Redis. Run baseline and updated suite; provide test command, exit code, pass/fail counts and unresolved errors. Check rendered web/admin/mobile views with screenshots and verify actual Telegram test bot flow before any live test. Do not use real supplier credentials for tests.

For an owner-approved read-only probe, use the rotated local connection code via environment, call only documented GET endpoints, output sanitized schema shapes and report whether API reachable, products parsed, actual currency confirmed, balance path confirmed, catalog complete, change cursor confirmed and order detail schema confirmed. Never print credentials, buyer data or codes. Do not invent missing details. The seller must confirm currency, manual delivery input requirements, status schema, idempotency or safe reconciliation support, price-change behavior and real resale rights. No live purchases unless separate approval. If a live pilot is authorized later, start with one authorized low-value SKU and a single test customer, strict spending limit, monitored delivery and refund readiness. Report risk of crash after an instant purchase without order ID.

Deliver AUDIT.md, STOCK_LARA_INTEGRATION.md, migration and source diffs, actual test evidence, staging deployment instructions and GO/NO-GO checklist. Keep mock, read-only and production modes separate. Stop before enabling production money movement or registering a real webhook; require explicit owner approval. Never push or merge automatically.
```

## 12. Owner release sequence and acceptance gates

1. Rotate connection code/API key and protect repo. Supply rotated code only via local secret store.
2. Apply code on development branch and run all existing and new tests with mock fixtures; fix every failure.
3. Approve a read-only supplier probe; verify the contract with seller and record sanitized examples. Set `SUPPLIER_API_DOCS_VERIFIED=true` only for confirmed read paths; keep purchases off. Use `SUPPLIER_ADAPTER_MODE=http` and isolated DB to import real products only after currency confirmed. `SUPPLIER_LIVE_CONTRACT_CONFIRMED` remains false until purchase and recovery semantics reviewed.
4. Verify manual/unlimited support, authorization, price and currency, supplier balance, order lookup and change feed. Confirm whether catalog snapshot is complete before missing-product deactivation. If not, use documented pagination or explicit verified deletion events and keep the release blocked until complete catalog behavior is understood.
5. Verify staging Telegram Stars flow with isolated test credentials; confirm payment-before-supplier, no duplicate purchases, cursor durability, admin notifications, encrypted code retrieval, rollback, support and refund handling. No customer charges.
6. Obtain separate explicit approval for controlled real purchase and live charge tests. Record actual supplier cost, delivered code (do not disclose), actual currency and balance delta; verify both instant and manual where feasible. Ask seller for unique purchase reference/idempotency support before expanding. If absent, owner must decide whether residual unrecoverable crash risk is acceptable; never claim exactly-once external purchase.
7. Only after all gates and owner approval, deploy production secret values with live flags and database settings enabled, dedicated worker, fresh real inventory, one-item checkout, working capital and spending alerts. Keep payment and supplier kill switches distinct; existing paid orders continue reconciliation/refunds during paused sales. No automated webhook registration until verified. Scale after demonstrated reliable pilot.

**GO criteria:** authenticated real read access; verified currency/balance/stock/manual order schema; catalog authorization; test results; durable payment and notification processing; safe reconciliation; functioning support/refunds; secure runtime configuration; explicit business approval. Otherwise NO-GO.

### Audit scope and limitations

The recursive GitHub tree was inspected at the pinned baseline, including every repository folder and tracked path (apps/bot, apps/web, apps/worker, packages/core, packages/db, tests, .github and root configs). Detailed reads included the supplier DTOs/factory/HTTP/mock adapters and resilience, env, security/redaction, catalog/cart/order/payment/fulfillment/refund services, Prisma schema/seed/crypto, bot handlers, worker/queues, key admin and Mini App APIs, UI types and relevant UI sections, integration/unit test sections, deployment and documentation. A bulk attempt to fetch every file's contents hit the connector tool-call limit; local Git clone was unavailable due to DNS/network restrictions. Thus this is a targeted static audit, not a verified line-by-line review of every tracked file. The pack intentionally asks the local Codex environment to complete that crawl, integrate and test the proposed changes. No GitHub files modified, no credentials used for network calls, no supplier transaction, no runtime/build/tests performed here. Supplier contract is based on the seller-generated text supplied by the owner, not independently verified API responses. Code fragments and proposed complete files require local integration, review and testing. Do not enable production based on this document alone.
