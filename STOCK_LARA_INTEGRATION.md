# STOCK_LARA_INTEGRATION.md — Stock Lara Supplier Contract Assumptions & Safety Controls

> **Safety Gate Status:** Live payments, live supplier purchases, live webhooks, and live Telegram ledger reads remain **DISABLED BY DEFAULT** (`ENABLE_LIVE_PAYMENTS="false"`, `ENABLE_LIVE_SUPPLIER_PURCHASES="false"`, `ENABLE_TELEGRAM_LEDGER_READS="false"`, `SUPPLIER_ADAPTER_MODE="mock"`, `SUPPLIER_API_DOCS_VERIFIED="false"`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED="false"`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED="false"`, `SUPPLIER_CURRENCY=""`, `SUPPLIER_BALANCE_JSON_PATH=""`).
>
> **Verification Notice (P05 Audit):** No authoritative, publicly accessible Stock Lara API specification has been independently verified. Earlier claims of live verification in this file are historical/unverified assumptions pending rotated credentials, authoritative merchant-portal documentation, and formal contract confirmation tracked in [docs/production/P05_SUPPLIER_CONTRACT_MATRIX.md](./docs/production/P05_SUPPLIER_CONTRACT_MATRIX.md). Passing mocked tests does **not** prove external supplier behavior.

## 1. Transport & Credential Boundary

- **Host & Path Restriction:** [credentials.ts](./packages/core/src/supplier/credentials.ts) (`resolveStockLaraCredentials`) parses a Base64-encoded `conn_` string (`{"k":"<apiKey>","u":"<baseUrl>"}`) or standalone `SUPPLIER_API_BASE_URL` + `SUPPLIER_API_KEY`.
- **Validation:** Enforces `https:`, exact hostname `larastock.store`, non-root merchant path `/^[A-Za-z0-9_/-]+$/`, no ports/userinfo/query/hash components, and equality if both formats are supplied.
- **Secret Hygiene:** Never reuse previously pasted or unrotated credentials. Rotate credentials in the merchant portal first and store them only in gitignored secret storage (never commit or paste raw credentials, `conn_` tokens, or merchant URLs). [redact.ts](./packages/core/src/security/redact.ts) scrubs `conn_...`, `sk_...`, `https://larastock.store/...`, `Bearer ...`, `codes`, `keys`, and `buyer_info` from persisted logs and error strings.

## 2. Provisional Endpoint Mappings & Fail-Closed Code Behavior (`StockLaraAdapter`)

Implemented in [stock-lara-adapter.ts](./packages/core/src/supplier/stock-lara-adapter.ts) with streaming 2 MB decompressed JSON body bounds (`readBoundedJson`), `CircuitBreaker`, `redirect: "error"`, `AbortSignal.timeout`, strict URL-safe identifier regex (`/^[A-Za-z0-9_-][A-Za-z0-9_.:-]*$/`), and worker-scoped distributed rate limiting hook:

| Method & Path | External Status | Fail-Closed Code Mapping |
|---|---|---|
| `GET /products` | `NOT_VERIFIED` | Requires full `200 OK` `{ success: true, products: [...] }` (or `304 Not Modified` paired strictly with a previously validated ETag + snapshot cache on the same instance). Rejects `206`, pagination/completeness metadata (`has_more`, `next_cursor`, `total !== length`, etc.), identifier conflicts (`id !== _id`), duplicate IDs, and empty snapshots in `syncCatalogFromSupplier`. Cold `304` throws `SupplierCatalogUnchangedError`, persists a `FAILED` sync log, and leaves existing catalog rows intact. `store_price` fallback and `SUPPLIER_CURRENCY="USD"` are provisional compatibility assumptions until confirmed by written provider docs. |
| `GET /product/:id` | `NOT_VERIFIED` (prior note was unverified) | Validates `200 OK` single-item existence, rejects `{ success: false }` and mismatched `(product.id ?? product._id) !== requestedId`. Used before live purchase to bypass `/products` `304` ETag cache. Supported ID alphabet awaits provider confirmation. |
| `GET /balance` | `NOT_VERIFIED` (path & currency unverified) | Extracts numeric balance from caller-configured dot path (`SUPPLIER_BALANCE_JSON_PATH`), blocking empty or prototype keys. Wallet currency (`USD`) and decimal precision await written provider confirmation. Admin `GET /api/admin/supplier` in `http` mode reads only the latest persisted `SUCCEEDED` `SupplierSyncLog` balance snapshot with timestamp rather than polling upstream `/balance` directly. |
| `POST /purchase` | `NOT_VERIFIED` (idempotency **NOT guaranteed**) | **`supportsIdempotentCreate()` returns `false`.** Sending an `Idempotency-Key` header is correlation-only and is **not** a provider duplicate-purchase guarantee — `POST` is never retried automatically. Enforces `ENABLE_LIVE_SUPPLIER_PURCHASES`, `SUPPLIER_API_DOCS_VERIFIED`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED`, `SUPPLIER_CURRENCY="USD"`, DB switches, single SKU `qty === 1`, valid `@username` `buyer_info`, non-`cgpt_` SKU, and preflight cost cap `Math.min(unitSupplierCostUsd, maxCostForFloor)`. Documented error string checks (`"Insufficient balance"`, `"Not enough stock"`, `"Product not found"`) and `pending_verification` / `total_price` handling remain provisional until provider confirms non-debit guarantees. HTTP `429`, `5xx`, `3xx`, malformed responses, and `202` without `order_id` become `UNCERTAIN`. |
| `GET /order/:id` | `NOT_VERIFIED` | `reconcileOrderWithSupplier` fails closed before lookup on adapter/product `supplierSource` mismatch, multi-item `http` orders, missing `supplierRef`, conflicting unresolved attempt refs, or duplicate non-null `supplierOrderId` across orders. Maps `completed` + `codes` -> `FULFILLED`, `pending_manual` / `pending_verification` -> `PROCESSING`, `404` -> `NOT_FOUND` (not proof of non-purchase). Unmapped status strings throw for manual operator review. |
| `GET /changes?since=<cursor>` | `NOT_VERIFIED` | Rejects cursor regression (`returned.cursor < since`). `pollStockLaraChanges` runs `syncCatalogFromSupplier` (serialized/fenced in PostgreSQL via `catalog-sync-fence:<mode>`) and updates `SupplierSyncCursor` conditionally (`WHERE cursor = since`) only after sync and automation queue enqueueing succeed. |

### Webhooks & Rate Limiting Limitations
- **Live Incoming Webhook Disabled (`HTTP 503`):** [apps/web/src/app/api/supplier/webhook/route.ts](./apps/web/src/app/api/supplier/webhook/route.ts) immediately rejects live `SUPPLIER_ADAPTER_MODE="http"` traffic with `503` (`Cache-Control: no-store`) because Stock Lara's actual inbound webhook signature header and replay contract have not been verified externally. Local HMAC tests verify only local math; polling remains authoritative and no provider webhook URL should be registered until contract verification completes.
- **Rate Limiting Scope (`P06` Blocker):** Any `30 req/min` / `<= 0.45 rps` limit is an unverified operational assumption. Currently [apps/worker/src/queues.ts](./apps/worker/src/queues.ts) registers Redis fixed-window limiting (`acquireDistributedRateLimit`), clamped to `<= 0.45 rps`, whereas [apps/web](./apps/web/src/app/api/admin/supplier/route.ts) (`enforceRateLimit` per-process admin cap) and [apps/bot](./apps/bot/src/bot.ts) do not yet share one distributed Redis supplier quota across replicas. Shared distributed quota enforcement is a pre-live (`P06`) blocker.

## 3. Operational Limitations & Incident Runbook Assumptions

1. **Instant Purchase Without `order_id` Crash Window:** If `POST /purchase` completes immediately without `order_id` and the worker crashes after provider charge before PostgreSQL commits `OrderDelivery`, automated retry is blocked and `/order/:id` cannot query without a supplier reference. Operators must pause new sales, inspect the merchant portal by SKU/timestamp, record evidence, and reconcile/refund only after confirmed supplier outcome.
2. **Non-Atomic Price Check:** `POST /purchase` does not enforce an upstream atomic max-price lock; a cost hike immediately after `GET /product/:id` can either fail pre-purchase (`COST_CHANGED`) or record actual overrun cost in reconciliation incidents. Never blindly retry or auto-refund delivered orders.
3. **Manual Price Margin Guard:** Syncing `http` items whose manual `sellingPriceXtr` falls below `minProfitMarginPct` keeps the manual selling price untouched, disables `isActive`, and requires operator pricing review.

## 4. Owner-Only Read-Only Probe (`scripts/stock-lara-probe.mjs`)

> **Important:** Do **not** run against unrotated credentials or via `.env`. Keep all live gates `"false"` and `SUPPLIER_ADAPTER_MODE="mock"`. A clean read-only probe confirms ONLY `GET` response JSON shapes — it does **not** confirm currency, catalog completeness, billing/debit semantics, or authorize setting live flags (`docsVerified`, `contractConfirmed`, `catalogCompleteConfirmed`, `ENABLE_LIVE_*`).

1. **Rotate Credentials First** in the merchant portal and confirm explicit owner approval for one isolated read-only run.
2. **Verify Ignore Rule First:** Create `.env.p05.local` ONLY after confirming `git check-ignore -v .env.p05.local` matches `.gitignore` (`STOP` if unignored). Set `ENABLE_LIVE_PAYMENTS="false"`, `ENABLE_LIVE_SUPPLIER_PURCHASES="false"`, `ENABLE_TELEGRAM_LEDGER_READS="false"`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED="false"`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED="false"`, `SUPPLIER_ADAPTER_MODE="mock"`, `P05_READ_ONLY_APPROVED="true"`, `P05_CREDENTIALS_ROTATED="true"`, proposed `SUPPLIER_CURRENCY="USD"`, `SUPPLIER_BALANCE_JSON_PATH`, and rotated credentials.
3. **Build & Run Once (Isolated Machine, App/Workers Stopped):**
   ```bash
   pnpm build:packages
   git check-ignore .env.p05.local
   node --env-file=.env.p05.local scripts/stock-lara-probe.mjs
   ```
   The probe performs at most 4 spaced `GET`-only requests (`/products`, `/product/:firstId`, `/balance`, `/changes?since=0`), requires `HTTP 200`, and suppresses secrets, IDs, names, balances, and URLs.

## 5. Production GO / NO-GO Gates (Remain Blocked Pending External & P06–P09 Work)

Live payments (`ENABLE_LIVE_PAYMENTS`), live purchases (`ENABLE_LIVE_SUPPLIER_PURCHASES`), and live HTTP supplier mode remain **blocked** until all P05 external contract questions in [docs/production/P05_SUPPLIER_CONTRACT_MATRIX.md](./docs/production/P05_SUPPLIER_CONTRACT_MATRIX.md) receive dated provider evidence and P06–P09 security, distributed quota, device testing, and backup/recovery drills complete cleanly.
