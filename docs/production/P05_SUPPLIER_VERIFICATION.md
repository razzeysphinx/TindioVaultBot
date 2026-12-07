# Production P05 Stock Lara Contract Verification & Hardening — TindioVault

## Final contract alignment — 2026-12-07

This section supersedes the earlier pre-probe status and claims below. The owner reported a successful read-only probe: four GET requests, 75 catalog products, one validated product detail, a nonnegative numeric balance path, and 12 change events with a nonnegative cursor. The owner-supplied API document states USD prices, hidden-product exclusion, same-key purchase deduplication, order references, manual and pending-verification states, raw-body HMAC webhook signing, 30 requests/minute/API key, and 24-hour event retention. These are **DOCUMENTED** or **OWNER_READ_SHAPE_PASS** evidence, not independently reproduced real purchase, resale, wallet or crash-recovery proof. The source document contained credentials and is intentionally not copied here.

The final source alignment changes three post-POST supplier error classifications to `UNCERTAIN` while retaining definitive preflight rejection; keeps automatic re-POST disabled; bounds `/changes` to 500 events with strict response consistency checks; and has the worker refresh catalog, queue order reconciliation and audit initial baselines, retention gaps and saturated pages. Saturation preserves the cursor for operator review. A gap cannot recover expired events. No live gate is enabled.

The final [contract matrix](./P05_SUPPLIER_CONTRACT_MATRIX.md) separates documented guarantees, owner-reported reads, mock tests and remaining unverified behavior. The original credentials need another rotation if still active; no rotation or probe rerun is assumed. The owner should remove temporary `p05.env` privately if no longer needed. No real request was made by this implementation.

### Final verification results

The source commit `21d304b` passed [CI run 47849884002](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47849884002) on 2026-12-07:

| Job | Result | Actual checks |
|---|---|---|
| [verify](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47849884002/job/146735439818) | **success** | Frozen lockfile install, package build, lint, typecheck, production build; Vitest 7 files / **56 passed**, Playwright **70 passed** |
| [postgres-redis-worker](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47849884002/job/146735439762) | **success** | Disposable PostgreSQL 16 and Redis 7, tracked migrations, required real integration suite **13 passed** |
| [dependency-audit](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47849884002/job/146735439257) | **success** | `pnpm audit --audit-level high`: **No known vulnerabilities found** |

Total **139 passed**, with the original 135 preserved. Four new unit tests cover bounded/contradictory change pages, uncertain documented POST errors and a completed response with reference; the existing real-PG test adds retention-gap, saturation, initial-baseline, no-POST and recovery queue-failure scenarios. The existing prior-poll fixtures now set `lastPolledAt`; the recovery fixture supplies a valid catalog. No schema or dependency changes were made.

Locally, `pnpm build:packages`, `pnpm lint`, `pnpm typecheck`, non-Redis Vitest (56 passed) and `pnpm build` passed. Docker was unavailable for local PostgreSQL/Redis execution; local audit could not reach the registry (EACCES). Local Playwright printed 70 successful cases but did not exit after teardown on Windows and was interrupted; the Linux CI job supplies the completed browser result. No live supplier calls, purchases, webhooks or Telegram ledger reads were made.

### Remaining launch blockers

Written provider confirmation or authorized controlled sandbox evidence is still needed for wallet denomination/fees, `store_price` debit fallback, no-debit POST error semantics, idempotency replay scope/retention, same-second paging, atomic max-price control, historical key lookup and SKU resale licenses. P06 must provide a shared rolling API-key quota across web/bot/worker, Redis outage fail closed, account isolation, alert throttling and durable readiness metrics. Webhooks require replay-resistant staging proof. Live payments, purchases, webhooks and Telegram ledger access remain disabled; no merge, deployment or P06 work is part of this alignment.

---

## Pre-Probe Baseline History (Superseded by Final Contract Alignment Above)

- **Branch:** `production/05-stock-lara-verification`
- **Baseline:** `826b5d7cc4f917e2447413226efdde25d58825c0` (`826b5d7`, `production/04-versioned-terms`)
- **Milestone Separation (Explicit Disclosure):**
  1. **Code & Mock/Harness Hardening Milestone:** **Complete & CI-verified** (`bdf296d`, `ab1ae1f`, `16447ff`).
  2. **External Provider Verification Milestone:** **`NOT_RUN` / `BLOCKED`** — No authoritative public Stock Lara documentation exists, real probe (`scripts/stock-lara-probe.mjs`) was **not** executed against real credentials (`0` real supplier `GET`/`POST` calls), and every live flag remains disabled (`ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `ENABLE_TELEGRAM_LEDGER_READS=false`, `SUPPLIER_ADAPTER_MODE=mock`, `SUPPLIER_API_DOCS_VERIFIED=false`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED=false`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false`, `SUPPLIER_CURRENCY=""`, `SUPPLIER_BALANCE_JSON_PATH=""`). Green mocked tests do **not** verify external provider compatibility.
- **Verified CI Run ([Run 47822679617](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47822679617) on `16447ff`):**
  - `verify` ([Job 146640933262](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47822679617/job/146640933262)) — **`success`** (`pnpm build:packages`, `pnpm lint`, `pnpm typecheck`, Vitest `7/7` files / `52 passed (52)` / `0` skipped, `pnpm build`, Playwright `70 passed` / `0` skipped)
  - `postgres-redis-worker` ([Job 146640934139](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47822679617/job/146640934139)) — **`success`** (`postgres:16` + `redis:7` containers, `db:deploy` applied `0001_init`–`0005_versioned_terms`, Vitest `bullmq-redis.integration.test.ts` `1/1` file / `13 passed (13)` / `0` skipped in `2.33s` with `TINDIOVAULT_REQUIRE_REDIS_TESTS=true`)
  - `dependency-audit` ([Job 146640933928](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47822679617/job/146640933928)) — **`success`** (`pnpm audit --audit-level high`: `No known vulnerabilities found`)

---

## 1. Before / After Safety & Contract Invariants (`bdf296d` & `ab1ae1f`)

- **`StockLaraAdapter` ([packages/core/src/supplier/stock-lara-adapter.ts](../../packages/core/src/supplier/stock-lara-adapter.ts)):**
  - **Idempotency honesty:** `supportsIdempotentCreate()` changed from `true` to **`false`** (client-sent `Idempotency-Key` is correlation-only and never guarantees upstream dedupe or allows POST retries).
  - **Identifier & JSON bounds:** Restricted `identifier` to `/^[A-Za-z0-9_-][A-Za-z0-9_.:-]*$/` (blocking slashes, dot segments, control chars), required `id === _id` when both exist, and replaced string buffering in `readBoundedJson` with streaming byte-capped reading (`MAX_RESPONSE_BYTES = 2 MB`, canceling oversized streams cleanly).
  - **ETag / `304` cache isolation & single-product verification:** Removed unconditional ETag recording in `request()`; `authenticate()` rejects cold `304`; `readCatalogSnapshot()` requires strict `200`, rejects partial `206` and pagination/completeness fields (`has_more`, `next_cursor`, `total !== length`, etc.), commits `lastProductsCache` + `lastProductsEtag` together only after full validation, and serializes concurrent `listProducts()` calls; `getSingleProduct()` requires `200 OK`, rejects `{ success: false }`, and enforces `(product.id ?? product._id) === supplierProductId`.
- **`CatalogService` ([packages/core/src/services/catalog.service.ts](../../packages/core/src/services/catalog.service.ts)):**
  - **Cold `304` & invalid snapshots fail closed:** Removed `SupplierCatalogUnchangedError` `SUCCEEDED` fallback so cold `304`, empty snapshots (`products.length === 0`), and unverified/non-USD balances fail closed, persist `FAILED` sync logs with `redactString()`, and leave existing catalog rows untouched.
  - **Monotonic sync epoch fencing:** Added atomic `SupplierSyncCursor` fence (`catalog-sync-fence:<mode>`) minted before network fetch and verified `FOR UPDATE` inside `$transaction` so overlapping older syncs cannot overwrite newer committed snapshots without holding DB locks over HTTP.
  - **Manual price margin erosion guard:** Live `http` products with `autoSyncPrice: false` whose gross price margin falls below `minProfitMarginPct` are auto-disabled (`isActive: false`) with review notes without mutating `sellingPriceXtr`.
- **`FulfillmentService` ([packages/core/src/services/fulfillment.service.ts](../../packages/core/src/services/fulfillment.service.ts)) & Worker (`apps/worker/src/queues.ts`):**
  - **Tighter purchase cap & completeness gate:** `liveAllowed` requires `SUPPLIER_CATALOG_COMPLETE_CONFIRMED`; live `http` preflight unit cost cap changed from `Math.max(...)` to `Math.min(Number(item.unitSupplierCostUsd), maxCostForFloor)` so live cost rises above snapshot cost fail cleanly pre-purchase (`COST_CHANGED`).
  - **Reconciliation invariants:** Added provenance (`item.product.supplierSource !== adapter.mode`), multi-item `http` order guard, conflicting unresolved attempt reference check, duplicate non-null `supplierOrderId` cross-order check, and P03 `lockFinancialOrder` customer -> order lock order inside `FULFILLED` / `FAILED` commit transactions.
  - **Worker rate limit clamp:** Fixed `enableDistributedSupplierRateLimit()` in [apps/worker/src/queues.ts](../../apps/worker/src/queues.ts) to clamp `Math.min(env.SUPPLIER_RATE_LIMIT_RPS, 0.45)`.
- **Live Webhook Disabled, Admin Supplier Hardening & Probe (`apps/web`, `scripts/`, `STOCK_LARA_INTEGRATION.md`):**
  - [apps/web/src/app/api/supplier/webhook/route.ts](../../apps/web/src/app/api/supplier/webhook/route.ts): Immediately returns `HTTP 503` (`Cache-Control: no-store`) in `SUPPLIER_ADAPTER_MODE="http"` before reading request body or verifying signatures.
  - [apps/web/src/app/api/admin/supplier/route.ts](../../apps/web/src/app/api/admin/supplier/route.ts) & [governance-panel.tsx](../../apps/web/src/components/admin/governance-panel.tsx): `GET` reads only persisted `SUCCEEDED` `SupplierSyncLog` balance + timestamp in `http` mode (labeled `"Last synced supplier balance"` in UI), and `POST` applies `enforceRateLimit`.
  - [scripts/stock-lara-probe.mjs](../../scripts/stock-lara-probe.mjs): Enforces explicit `false` gates, `P05_READ_ONLY_APPROVED="true"`, `P05_CREDENTIALS_ROTATED="true"`, strict 4-call `GET`-only whitelist requiring `200 OK` with 3s spacing, zero secret/ID/balance logging, and suppressed failure details (exports `runStockLaraProbe` for isolated mock harness verification; real execution `NOT_RUN`).
  - [STOCK_LARA_INTEGRATION.md](../../STOCK_LARA_INTEGRATION.md): Corrected all historical contradictions cleanly.

---

## 2. Local Verification Summary (Post-Final Code/Test Edit)

| Check | Status | Result & Evidence |
|---|---|---|
| Packages, lockfile, lint & types | PASS | `pnpm install --frozen-lockfile --offline`, `pnpm build:packages`, `pnpm lint` (`0` errors), `pnpm typecheck` (`5/5` targets Done) |
| Ordinary Vitest suite | PASS | `pnpm exec vitest run --exclude tests/integration/bullmq-redis.integration.test.ts`: **`7 passed (7)` files, `52 passed (52)` tests, `0` skipped** (`16.27s`; preserves all `43` P04 tests + `+4` [stock-lara-adapter.test.ts](../../tests/unit/stock-lara-adapter.test.ts), `+4` [p05-supplier-hardening.test.ts](../../tests/unit/p05-supplier-hardening.test.ts), `+1` [platform.integration.test.ts](../../tests/integration/platform.integration.test.ts)) |
| Real PG 16 + Redis 7 suite | PASS | `TINDIOVAULT_REQUIRE_REDIS_TESTS=true pnpm exec vitest run tests/integration/bullmq-redis.integration.test.ts`: **`1 passed (1)` file, `13 passed (13)` tests, `0` skipped** (`4.78s`; preserves all `12` P04 tests + `+1` P05 concurrent sync-fence & `/changes` cursor safety test) |
| Playwright E2E browser suite | PASS | `pnpm exec playwright test --reporter="line,html"`: **`70 passed`, `0` skipped** (`3.2m`) |
| Combined automated tests | PASS | **`52 + 13 + 70 = 135 passed`, `0` failed, `0` skipped** |
| Production build, negative auth gate & secret scans | PASS | `pnpm build` (`35/35` routes), `verify-prod-gate.mjs` (`next start` in `NODE_ENV=production`: `dev-session` `403`, `dev-simulate` `403`, revoked admin `307`/`401`, `/api/health` minimal, `livePaymentsReady: false`, `adapterMode: "mock"`), `apps/web/.next/static` scan (`0` matches), non-test tracked-repo scan (`0` secret matches), `pnpm audit --audit-level high` (`No known vulnerabilities found`), zero schema/migration/dependency diff vs `826b5d7` |
| External read-only Stock Lara probe | **`NOT_RUN`** | Validated strictly in [p05-supplier-hardening.test.ts](../../tests/unit/p05-supplier-hardening.test.ts) with fake env, injected mock `fetch`, and blocked CLI subprocess; `.env.p05.local` does not exist and is covered by `.gitignore:10` |

---

## 3. Deviations From Draft Pack

1. **Test-harness export on [scripts/stock-lara-probe.mjs](../../scripts/stock-lara-probe.mjs):** Exported `runStockLaraProbe(env, fetcher, sleep)` behind an `isEntry` CLI guard so [p05-supplier-hardening.test.ts](../../tests/unit/p05-supplier-hardening.test.ts) validates blocked flags, strict 4-GET paths, and secret suppression both via injected `fetcher` and subprocess CLI execution (`node scripts/stock-lara-probe.mjs`) without touching `larastock.store`.
2. **`vitest.config.ts` path aliases:** Added `@`, `next/server`, and `next/headers` aliases in [vitest.config.ts](../../vitest.config.ts) so Route Handlers (`/api/supplier/webhook`, `/api/admin/supplier`) execute directly in Vitest under synthetic PGlite/env fixtures without modifying app dependencies.
3. **Cold `304` assertion update in [platform.integration.test.ts](../../tests/integration/platform.integration.test.ts):** Replaced the pre-P05 cold `304` `SUCCEEDED` expectation with explicit failure verification (`SupplierCatalogUnchangedError` + `FAILED` `SupplierSyncLog` created cleanly with redacted error persistence).
4. **PostgreSQL monotonic sync fence in [catalog.service.ts](../../packages/core/src/services/catalog.service.ts) & worker RPS clamp in [queues.ts](../../apps/worker/src/queues.ts):** Implemented schema-free `catalog-sync-fence:<mode>` row epoch checking in `SupplierSyncCursor` to block stale concurrent sync commits cleanly, and clamped worker distributed rate-limit registration (`Math.min(env.SUPPLIER_RATE_LIMIT_RPS, 0.45)`).

---

## 4. Remaining Audit Findings & Launch Blockers

| Finding / Blocker | Exact Location | Severity | Fail-Closed Mitigation & Gate |
|---|---|---|---|
| **External Supplier Contract Unverified** | [P05_SUPPLIER_CONTRACT_MATRIX.md](./P05_SUPPLIER_CONTRACT_MATRIX.md) | **Critical** | `SUPPLIER_API_DOCS_VERIFIED=false`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED=false`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false`, `SUPPLIER_ADAPTER_MODE=mock`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false` |
| **Non-Atomic Cross-Replica Supplier Quota** | [apps/web/src/app/api/admin/supplier/route.ts:90-115](../../apps/web/src/app/api/admin/supplier/route.ts), [apps/web/src/app/api/admin/orders/[id]/reconcile/route.ts:36](../../apps/web/src/app/api/admin/orders/%5Bid%5D/reconcile/route.ts), [apps/worker/src/locks.ts:32-52](../../apps/worker/src/locks.ts) | **Medium / P06 Blocker** | Only worker registers Redis rate limiting (fixed-minute window); web routes use per-process `TokenBucketRateLimiter` + `enforceRateLimit`. Mitigated while live `http` mode is disabled; shared distributed quota required in P06 |
| **Instant `order_id` Omission & Non-Atomic Price Overrun** | [stock-lara-adapter.ts:510-518](../../packages/core/src/supplier/stock-lara-adapter.ts) | **High (Upstream Design)** | Automatic POST retry strictly blocked; post-success price overrun retains delivery and actual cost for manual operator audit (`UNRECOVERED`/`MANUAL`) |
| **Legacy `HttpStockLaraAdapter` Dead Code** | [http-adapter.ts:65](../../packages/core/src/supplier/http-adapter.ts) | **Low (Mitigated)** | Audited callers: never constructed by [factory.ts](../../packages/core/src/supplier/factory.ts) and permanently fails closed behind `UnverifiedSupplierSpecError` |

---

## 5. Operational Incident Runbook & Rollback

### Ambiguous Purchase / Sync Anomaly / Cost Overrun Incident Procedure
1. **Pause New Sales Immediately:** Trigger **Pause New Sales** in `/admin` (or set `ENABLE_LIVE_PAYMENTS="false"` and `ENABLE_LIVE_SUPPLIER_PURCHASES="false"` and restart services).
2. **Preserve Payment & Never RetryBlindly:** Leave verified `PaymentTransaction` intact; never call `POST /purchase` again or trigger auto-refund while `Order.status` is `UNCERTAIN` or `SUPPLIER_PROCESSING`.
3. **Inspect Supplier Portal Manually:** Use a verified supplier order reference and portal evidence; do not automatically match by timestamp, SKU, amount or idempotency key. Capture only a private non-secret incident note in Admin Review.
4. **Reconcile or Refund Strictly After Confirmed Evidence:** Commit fulfillment ONLY upon confirmed supplier delivery (storing encrypted delivery + realized cost), or process refund ONLY upon confirmed supplier non-purchase / non-debit evidence. Never paste supplier credentials, merchant paths, or delivered keys/codes into customer support tickets.
5. **Empty-Catalog Sync Failure:** If live `/products` returns empty (`FAILED` log), keep sales paused, confirm catalog status with supplier support, and review/re-authorize SKUs manually before resuming — never flip completeness flags to bypass the check.
6. **Saturated Page or Retention Gap:** Preserve the cursor and audit evidence, pause sales if backlog persists, refresh authoritative catalog, and reconcile open orders by verified reference. A queued job is not settled proof. Never reset the cursor, blindly re-POST or auto-refund based on absence.

### Rollback
- In mock staging (`SUPPLIER_ADAPTER_MODE="mock"`), revert P05 commits safely if needed; preserve all P01–P04 PostgreSQL tables, financial records, and `TermsAcceptance` audit history cleanly, and **never** redeploy older writers with optimistic `supportsIdempotentCreate() === true` or retryable purchase loops.
