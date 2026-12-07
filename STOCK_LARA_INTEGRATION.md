# STOCK_LARA_INTEGRATION.md — Stock Lara Supplier Contract Assumptions & Safety Controls

> **Safety Gate Status:** Live payments, live supplier purchases, live webhooks, and live Telegram ledger reads remain **DISABLED BY DEFAULT** (`ENABLE_LIVE_PAYMENTS="false"`, `ENABLE_LIVE_SUPPLIER_PURCHASES="false"`, `ENABLE_TELEGRAM_LEDGER_READS="false"`, `SUPPLIER_ADAPTER_MODE="mock"`, `SUPPLIER_API_DOCS_VERIFIED="false"`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED="false"`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED="false"`, `SUPPLIER_CURRENCY=""`, `SUPPLIER_BALANCE_JSON_PATH=""`).
>
> **P05 evidence update (2026-12-07):** The owner supplied API documentation and reported four successful read-only requests: 75 products, one detail response, a nonnegative numeric balance path and 12 change events. This is owner-reported shape evidence, not independent live purchase, billing or resale verification. The supplied document contained credentials and is not stored here. See the [contract matrix](./docs/production/P05_SUPPLIER_CONTRACT_MATRIX.md).

## 1. Transport & Credential Boundary

- **Host & Path Restriction:** [credentials.ts](./packages/core/src/supplier/credentials.ts) (`resolveStockLaraCredentials`) parses a Base64-encoded `conn_` string (`{"k":"<apiKey>","u":"<baseUrl>"}`) or standalone `SUPPLIER_API_BASE_URL` + `SUPPLIER_API_KEY`.
- **Validation:** Enforces `https:`, exact hostname `larastock.store`, non-root merchant path `/^[A-Za-z0-9_/-]+$/`, no ports/userinfo/query/hash components, and equality if both formats are supplied.
- **Secret Hygiene:** Never reuse previously pasted or unrotated credentials. Rotate credentials in the merchant portal first and store them only in gitignored secret storage (never commit or paste raw credentials, `conn_` tokens, or merchant URLs). [redact.ts](./packages/core/src/security/redact.ts) scrubs `conn_...`, `sk_...`, `https://larastock.store/...`, `Bearer ...`, `codes`, `keys`, and `buyer_info` from persisted logs and error strings.

## 2. Provisional Endpoint Mappings & Fail-Closed Code Behavior (`StockLaraAdapter`)

Implemented in [stock-lara-adapter.ts](./packages/core/src/supplier/stock-lara-adapter.ts) with streaming 2 MB decompressed JSON body bounds (`readBoundedJson`), `CircuitBreaker`, `redirect: "error"`, `AbortSignal.timeout`, strict URL-safe identifier regex (`/^[A-Za-z0-9_-][A-Za-z0-9_.:-]*$/`), and worker-scoped distributed rate limiting hook:

| Method & Path | External Status | Fail-Closed Code Mapping |
|---|---|---|
| `GET /products` | `DOCUMENTED` + `OWNER_READ_SHAPE_PASS`; completeness `NOT_VERIFIED` | Requires full `200 OK` `{ success: true, products: [...] }` (or `304 Not Modified` paired strictly with a previously validated ETag + snapshot cache on the same instance). Rejects `206`, pagination/completeness metadata (`has_more`, `next_cursor`, `total !== length`, etc.), identifier conflicts (`id !== _id`), duplicate IDs, and empty snapshots in `syncCatalogFromSupplier`. Cold `304` throws `SupplierCatalogUnchangedError`, persists a `FAILED` sync log, and leaves existing catalog rows intact. `store_price` fallback and `SUPPLIER_CURRENCY="USD"` are provisional compatibility assumptions until confirmed by written provider docs. |
| `GET /product/:id` | `DOCUMENTED` + `OWNER_READ_SHAPE_PASS` | Validates `200 OK` single-item existence, rejects `{ success: false }` and mismatched `(product.id ?? product._id) !== requestedId`. Used before live purchase to bypass `/products` `304` ETag cache. Supported ID alphabet awaits provider confirmation. |
| `GET /balance` | `DOCUMENTED` + `OWNER_READ_SHAPE_PASS`; wallet denomination `NOT_VERIFIED` | Extracts numeric balance from caller-configured dot path (`SUPPLIER_BALANCE_JSON_PATH`), blocking empty or prototype keys. Wallet currency (`USD`) and decimal precision await written provider confirmation. Admin `GET /api/admin/supplier` in `http` mode reads only the latest persisted `SUCCEEDED` `SupplierSyncLog` balance snapshot with timestamp rather than polling upstream `/balance` directly. |
| `POST /purchase` | `DOCUMENTED`, purchase `NOT_VERIFIED` | Provider document states same-key deduplication; retention/scope have no controlled replay proof, so `supportsIdempotentCreate()` remains `false` and no automatic re-POST occurs. Live env/DB gates, one unit, `@username`, cost preflight and authorization remain required. After POST, documented error strings (`"Insufficient balance"`, `"Not enough stock"`, `"Product not found"`) are `UNCERTAIN` because no no-debit guarantee is stated. HTTP `429`, `5xx`, `3xx`, malformed responses and `202` without `order_id` remain `UNCERTAIN`. |
| `GET /order/:id` | `DOCUMENTED`; live reconciliation `NOT_VERIFIED` | `reconcileOrderWithSupplier` fails closed before lookup on adapter/product `supplierSource` mismatch, multi-item `http` orders, missing `supplierRef`, conflicting unresolved attempt refs, or duplicate non-null `supplierOrderId` across orders. Maps `completed` + `codes` -> `FULFILLED`, `pending_manual` / `pending_verification` -> `PROCESSING`, `404` -> `NOT_FOUND` (not proof of non-purchase). Unmapped status strings throw for manual operator review. |
| `GET /changes?since=<cursor>` | `DOCUMENTED` + `OWNER_READ_SHAPE_PASS` | Worker requests `limit=500`; adapter rejects partial, invalid or contradictory pages. A saturated page refreshes the catalog, queues reconciliation, records an incident and preserves the cursor. Initial or 24h retention gaps also refresh and reconcile; successful partial/empty polls use cursor plus last-poll CAS. Same-second ordering remains unverified. |

### Webhooks & Rate Limiting Limitations
- **Live Incoming Webhook Disabled (`HTTP 503`):** The supplied document states timestamp plus raw-body HMAC-SHA256, and local tests verify the math. The live receiver stays `503` until replay-resistant processing and staging delivery proof exist. Polling remains authoritative; do not register a live URL.
- **Rate Limiting Scope (`P06` Blocker):** The document states 30 requests/minute per API key. The worker's Redis fixed-window limiter is clamped to `<= 0.45 rps`; web and bot do not yet share a rolling per-key quota. P06 must cover all callers, Redis outage fail closed and account isolation without putting the key in Redis names or logs.

## 3. Operational Limitations & Incident Runbook Assumptions

1. **Instant Purchase Without `order_id` Crash Window:** If `POST /purchase` completes immediately without `order_id` and the worker crashes after provider charge before PostgreSQL commits `OrderDelivery`, automated retry is blocked and `/order/:id` cannot query without a supplier reference. Operators must pause new sales, inspect the merchant portal by SKU/timestamp, record evidence, and reconcile/refund only after confirmed supplier outcome.
2. **Non-Atomic Price Check:** `POST /purchase` does not enforce an upstream atomic max-price lock; a cost hike immediately after `GET /product/:id` can either fail pre-purchase (`COST_CHANGED`) or record actual overrun cost in reconciliation incidents. Never blindly retry or auto-refund delivered orders.
3. **Manual Price Margin Guard:** Syncing `http` items whose manual `sellingPriceXtr` falls below `minProfitMarginPct` keeps the manual selling price untouched, disables `isActive`, and requires operator pricing review.
4. **Change Gap or Saturation:** Preserve cursor and incident audit. Pause sales if the backlog persists, inspect the provider portal, refresh authoritative catalog and reconcile open orders by verified supplier reference. A queued reconciliation job is not settled evidence. Never jump the cursor, match orders by time/name/amount, blindly retry purchase, or auto-refund based on absence.
5. **Contract Limits:** The document states USD prices, 24-hour change/webhook retention, and reseller customization endpoints, but does not establish wallet denomination and fees, `store_price` merchant debit, same-second paging, atomic max-price control, historical key lookup, no-debit POST errors or third-party resale licenses. Written provider reply or authorized controlled sandbox proof is still required.

## 4. Owner-Only Read-Only Probe (`scripts/stock-lara-probe.mjs`)

> **Important:** Do **not** run against unrotated credentials or via `.env`. Keep all live gates `"false"` and `SUPPLIER_ADAPTER_MODE="mock"`. A clean read-only probe confirms ONLY `GET` response JSON shapes — it does **not** confirm currency, catalog completeness, billing/debit semantics, or authorize setting live flags (`docsVerified`, `contractConfirmed`, `catalogCompleteConfirmed`, `ENABLE_LIVE_*`).
> The owner already ran the four-call probe on 2026-12-07. Do not rerun without separate approval. Rotate the exposed credential again if still active, and remove temporary `p05.env` privately if no longer needed.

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
