# STOCK_LARA_INTEGRATION.md — Stock Lara Supplier Contract & Live Activation Guide

> **Safety Gate Status:** Production live purchases and live Telegram Stars payments remain **DISABLED BY DEFAULT** (`ENABLE_LIVE_PAYMENTS="false"`, `ENABLE_LIVE_SUPPLIER_PURCHASES="false"`, `SUPPLIER_ADAPTER_MODE="mock"`, `SUPPLIER_API_DOCS_VERIFIED="false"`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED="false"`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED="false"`). Never enable live purchasing until every GO/NO-GO gate below passes and the operator approves launch.

## 1. Authorized Transport & Credential Architecture

- **Host & Path Boundary:** `packages/core/src/supplier/credentials.ts` (`resolveStockLaraCredentials`) accepts either a Base64-encoded `conn_` connection string (`{"k":"<apiKey>","u":"<baseUrl>"}`) or standalone `SUPPLIER_API_BASE_URL` / `SUPPLIER_API_KEY`.
- **Strict Validation:** Enforces `https:` protocol, exact hostname `larastock.store`, non-root merchant path matching `/^[A-Za-z0-9_/-]+$/`, no ports/userinfo/query/hash components, and consistency if both `SUPPLIER_CONNECTION_CODE` and standalone variables are present.
- **Secret Hygiene:** `packages/core/src/security/redact.ts` scrubs `conn_...`, `sk_...`, `https://larastock.store/...`, `Bearer ...`, `codes`, `keys`, and `buyer_info` from all error messages, logs, and audit entries. Raw credentials are never exposed in `NEXT_PUBLIC_*`, Mini App state, Admin UI payloads, or documentation.

## 2. Verified Supplier API Endpoints (`StockLaraAdapter`)

Implemented in `packages/core/src/supplier/stock-lara-adapter.ts` with `TokenBucketRateLimiter`, optional distributed Redis rate limiter hook (`acquireRateLimit`), `CircuitBreaker` (opens after 5 failures for 30s), `redirect: "error"`, `AbortSignal.timeout`, and 2 MB response size limits:

| Method & Path | Purpose | Contract Mapping & Safety Behavior |
|---|---|---|
| `GET /products` | Catalog snapshot | Validates `{ success: true, products: [...] }` via Zod (`id` or `_id`, `name_en` / `name_ar`, `desc_en`, `your_price` numeric/nullable with fallback to `store_price >= 0`, `stock: int \| "unlimited"`, `is_manual: boolean`, optional `source`). Handles Stock Lara's server-side `HTTP 304 Not Modified` responses using ETag/in-memory snapshot cache or `SupplierCatalogUnchangedError` when synced `http` items already exist in PostgreSQL. Maps `stock === "unlimited"` to `stockUnlimited: true, stock: 0`, `is_manual` to `MANUAL` / `INSTANT`, deterministic SKU `SL-<sha256-24>`, and `cgpt_` email-seat SKUs to `deliveryMode: "UNKNOWN"` (inactive/blocked). Requires `SUPPLIER_CURRENCY="USD"`. |
| `GET /product/:id` | Single-item pre-purchase check | Verified live `200 OK` per-item check returning `{ success: true, product: { ... store_price, your_price?, stock, is_manual } }`; used by `createOrder()` and `getProductStock()` so checkout checks bypass `/products` `304` ETag caching. |
| `GET /balance` | Wallet balance | Extracts numeric USD balance strictly from caller-confirmed dot path (`SUPPLIER_BALANCE_JSON_PATH`, confirmed `"balance"`), blocking empty paths or prototype-pollution keys (`__proto__`, `constructor`, `prototype`). |
| `POST /purchase` | Order placement | Enforces `docsVerified`, `livePurchasesEnabled`, `contractConfirmed`, `SUPPLIER_CURRENCY="USD"`, `qty === 1`, `@username` `buyer_info`, and blocks `cgpt_` email SKUs. Sends `Idempotency-Key` header (`supportsIdempotentCreate() === true`), runs pre-purchase `GET /products` and `GET /balance` checks (`your_price <= expectedMaxUnitCostUsd`), handles HTTP `200` / `202` (`completed`, `pending_manual`, `pending_verification`), treats `"Insufficient balance"` / `"Not enough stock"` / `"Product not found"` as `DEFINITIVE_FAILURE`, and classifies 429/5xx/3xx/timeouts as `UNCERTAIN`. |
| `GET /order/:id` | Status & delivery lookup | Accepts flat or wrapped `order` object; maps `completed` with non-empty `codes` -> `FULFILLED`, `pending_manual` / `pending_verification` -> `PROCESSING`, `404` -> `NOT_FOUND` (not proof of non-purchase), and throws on mismatched `order_id` or unknown status strings. |
| `GET /changes?since=<cursor>` | Incremental cursor polling | Rejects cursor regression (`returned.cursor < since`) and updates `SupplierSyncCursor` atomically inside a conditional CAS write (`cursor: state.cursor`) only after sync succeeds. |

### Webhook Signing & Rate Limits
- Incoming `POST /api/supplier/webhook` verifies `X-Webhook-Timestamp` (`<= 300s` replay window) + `X-Webhook-Signature` (`sha256=<hmac-sha256(timestamp + "." + body)>`) using `SUPPLIER_WEBHOOK_SECRET` and handles `order.completed`, `stock.*`, and `product.*` events when `SUPPLIER_API_DOCS_VERIFIED="true"` and `SUPPLIER_LIVE_CONTRACT_CONFIRMED="true"`. Polling (`/changes` every 30s, full sync every 5m, reconciliation every 30s) continues as a durable safety net.
- **Rate Limit Guard:** Stock Lara enforces `30 requests/minute`. In `http` mode `factory.ts` clamps supplier RPS to `<= 0.45 rps` (`<= 27 req/min`) and `locks.ts` enforces minute-window Redis limiting (`acquireDistributedRateLimit`).

## 3. Operational Limitations & Residual Risks (Explicit Operator Disclosure)

1. **Instant Purchase Crash Window (`order_id` Omitted):**
   Stock Lara instant `POST /purchase` responses may return `{ success: true, status: "completed", codes: [...] }` **without** an `order_id` (`supplierOrderId` is persisted as `null`). Because the supplier endpoint is non-idempotent (`supportsIdempotentCreate() === false`), if the worker crashes after Stock Lara charges the balance and returns codes over TLS *but before* TindioVault commits `OrderDelivery` in PostgreSQL, automatic retry of `POST /purchase` is **blocked** to prevent double spending, and `/order/:id` lookup is impossible without a supplier reference. Operators must resolve that `IN_FLIGHT` / `UNCERTAIN` order manually against the supplier portal.
2. **Non-Atomic Pre-Purchase Price Check:**
   Because the supplier API does not accept a max-price cap inside `POST /purchase`, a price increase occurring in the milliseconds between the pre-purchase `GET /products` check and `POST /purchase` cannot be prevented server-side. Keep `SUPPLIER_MAX_CATALOG_AGE_SECONDS` low and maintain healthy margin floors in Admin Settings.
3. **Initial Live Release Order Shape:**
   When `SUPPLIER_ADAPTER_MODE="http"`, checkout enforces **1 SKU per order, quantity = 1**, confirmed `USD` currency (`supplierFxToUsd === 1`), and requires the customer to have a Telegram `@username` (`buyer_info`).

## 4. Safe Read-Only Verification Workflow (Before Enabling Live Purchases)

1. **Rotate Credentials First:** Generate fresh API credentials / `conn_` string from Stock Lara and store them ONLY in gitignored `.env` or secret managers (never commit or paste into chat/logs).
2. **Keep Purchase Gates Off:** Confirm `ENABLE_LIVE_PAYMENTS="false"`, `ENABLE_LIVE_SUPPLIER_PURCHASES="false"`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED="false"`, and `SUPPLIER_CATALOG_COMPLETE_CONFIRMED="false"`.
3. **Run the Shape Probe:**
   ```bash
   node --env-file=.env scripts/stock-lara-probe.mjs
   ```
   The probe executes strictly read-only `GET /products`, `GET /balance`, and `GET /changes?since=0` requests, suppresses secret fields/values, and prints key/type structure only.
4. **Confirm Environment Values from Observed Output:**
   - Set `SUPPLIER_CURRENCY="USD"` once confirmed.
   - Set `SUPPLIER_BALANCE_JSON_PATH` (e.g. `balance` or `data.balance`) from the observed `/balance` shape.
   - Set `SUPPLIER_LIVE_CONTRACT_CONFIRMED="true"` and `SUPPLIER_CATALOG_COMPLETE_CONFIRMED="true"` only if `/products` is a complete catalog snapshot (not paginated) and matches the Zod contract.

## 5. Production GO / NO-GO Launch Checklist

Every item below MUST be satisfied (`GO`) before toggling live Stars payments or live supplier purchases:

- [ ] **CI & Verification Suite Green:** `pnpm build:packages`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm test:e2e` all pass after final edits with zero skipped or relaxed assertions.
- [ ] **Secrets Rotated & Non-Default:** Fresh production `BOT_TOKEN`, `DELIVERY_ENCRYPTION_KEY` (64 hex chars), `ADMIN_SESSION_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `ADMIN_SEED_PASSWORD` rotated, and HTTPS URLs (`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_MINIAPP_URL`, `BOT_WEBHOOK_URL`) configured.
- [ ] **Read-Only Supplier Sync Proven in Staging/Prod:** `SUPPLIER_API_DOCS_VERIFIED="true"`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED="true"`, `SUPPLIER_CURRENCY="USD"`, exact `SUPPLIER_BALANCE_JSON_PATH` set, initial `http` catalog sync succeeded, positive USD balance logged, and authorized products manually reviewed (`resaleAuthorized=true`, `isActive=true`, pricing margin verified).
- [ ] **Worker & Bot Online:** `apps/worker` running in `QUEUE_MODE="bullmq"` with healthy `WorkerHeartbeat` (`<= 120s` old), Redis reachable, and `apps/bot` running against webhook/polling cleanly.
- [ ] **Two-Layer Live Switch Activated Together:**
  1. Environment: `SUPPLIER_ADAPTER_MODE="http"`, `QUEUE_MODE="bullmq"`, `ENABLE_LIVE_SUPPLIER_PURCHASES="true"`, `ENABLE_LIVE_PAYMENTS="true"`.
  2. Admin Dashboard -> Settings: toggle `liveSupplierPurchasesEnabled = true` and `livePaymentsEnabled = true`, confirm `supplierFxToUsd = 1`.
- [ ] **Fail-Closed Verification:** Confirm `/api/health` returns `200 OK` publicly (`{ ok: true, service: "tindiovault-web" }`) and `livePaymentsReady: true` only when authenticated as Admin.

## 6. Emergency Kill Switch & Rollback

1. Toggle off `livePaymentsEnabled` / `liveSupplierPurchasesEnabled` in `/admin` **or** set `ENABLE_LIVE_PAYMENTS="false"` and `ENABLE_LIVE_SUPPLIER_PURCHASES="false"` in service environment and restart.
2. `isLivePaymentsEnabled()` fails closed immediately while preserving customer delivery reveals, order history, support tickets, and operator reconciliation/refund tooling.
