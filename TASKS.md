# TASKS.md — TindioVault Implementation Roadmap

## Phase 0: Audit & Documentation
- [x] Inspect existing workspace and environment capabilities
- [x] Research reference UI/UX guidance (`ui-ux-pro-max-skill`, `awesome-design-md`, `impeccable`, `taste-skill`)
- [x] Verify Stock Lara API documentation availability (none public; enforce mock adapter + zero invented schemas)
- [x] Author `AGENTS.md`, `ARCHITECTURE.md`, `DESIGN.md`, `TASKS.md`, and `README.md`

## Phase 1: Monorepo Bootstrap & Database Schema (`packages/db`)
- [x] Initialize root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, ESLint config, `.gitignore`, `.env.example`
- [x] Create `packages/db` with PostgreSQL Prisma schema (`User`, `AdminUser`, `Category`, `Product`, `CartItem`, `Order`, `OrderItem`, `OrderDelivery`, `PaymentTransaction`, `RefundRequest`, `SupplierSyncLog`, `SupplierOrderAttempt`, `SupportTicket`, `TicketMessage`, `BusinessSetting`, `AuditLog`, `BusinessReport`)
- [x] Generate Prisma Client, initial SQL migration (`0001_init`), AES-256-GCM encryption utilities, PGlite local PostgreSQL harness, and deterministic seed script

## Phase 2: Core Domain, Security & Supplier Layer (`packages/core`)
- [x] Implement `zod` environment validation, safety defaults (`ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`), and secret redaction
- [x] Implement Telegram `initData` HMAC-SHA256 validation, Admin password hashing (`scrypt`), signed session cookies, RBAC matrix, and sliding-window rate limiter
- [x] Implement `SupplierAdapter` contract, token-bucket rate limiter, circuit breaker, `MockStockLaraAdapter`, and strictly gated `HttpStockLaraAdapter`
- [x] Implement pricing & profitability engine (percentage + fixed + hybrid markup, FX, Telegram Stars payout ratio, refunds, hosting cost allocation)
- [x] Implement core domain services (`CatalogService`, `CartService`, `OrderService`, `PaymentService`, `FulfillmentService`, `RefundService`, `SupportService`, `AnalyticsService`, `AuditService`)

## Phase 3: Telegram Bot & Automation Worker (`apps/bot`, `apps/worker`)
- [x] Implement `grammY` bot (`/start`, main menu, categories, catalog pagination, search, product details, checkout with `XTR` invoice, `pre_checkout_query`, `successful_payment`, order history/tracking, encrypted delivery view, `/support`, `/paysupport`, `/terms`, refund request flow, admin notifications)
- [x] Implement `BullMQ` worker & scheduler (catalog sync, stock monitoring, guarded price updates, fulfillment with idempotency + non-retry on `UNCERTAIN`, reconciliation, low-balance alerts, business reports) with Redis/inline execution mode

## Phase 4: Telegram Mini App & Admin Dashboard (`apps/web`)
- [x] Build Tailwind CSS + shadcn/ui component primitives adhering strictly to `DESIGN.md`
- [x] Build Telegram Mini App (`/miniapp`: home, categories, search/filter, product details, cart, checkout, customer profile, order history & credential reveal, support center, Telegram theme bridge, loading/empty/error/success states)
- [x] Build Admin Dashboard (`/admin`: login, overview KPIs + trend chart, estimated/realized profit ledger, sales reports + CSV export, products & resale authorization, categories, markups, inventory, customers, orders & failed/uncertain review, transactions, supplier status, refunds, audit logs, RBAC users, business settings)
- [x] Build API routes (`/api/health`, `/api/miniapp/*`, `/api/admin/*`, `/api/telegram/webhook`, `/api/supplier/webhook`)

## Phase 5: Security, Unit, Integration & E2E Tests
- [x] Unit tests: env validation, secret redaction, HMAC `initData` verification, AES-256-GCM delivery encryption, pricing & profit math, RBAC permissions, unverified supplier guard (`tests/unit/core-security-pricing.test.ts`)
- [x] Integration tests (against real PostgreSQL via PGlite + Prisma): resale authorization gate, catalog sync, successful checkout & Stars payment verification, duplicate payment events, out-of-stock products, supplier API outages, uncertain supplier orders + reconciliation, successful & failed delivery, refund processing, grammY bot `/start`, `/paysupport`, `pre_checkout_query`, and `successful_payment` (`tests/integration/*.test.ts`)
- [x] E2E Playwright tests: Mini App & Admin flows, unauthorized access boundaries, and responsive viewport verification across `390px`, `768px`, and `1280px` (`tests/e2e/platform.e2e.spec.ts`)

## Phase 6: Deployment Configs & Final Verification
- [x] Create `Dockerfile.web`, `Dockerfile.bot`, `Dockerfile.worker`, `docker-compose.yml`, `.github/workflows/ci.yml`, `railway.json`, `railway.worker.json`, `apps/web/vercel.json`, backup & rollback docs in `README.md`
- [x] Run full `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm test:e2e` cleanly

## Phase 7: Stock Lara Live Integration Hardening (Phase 2)
- [x] Add `packages/core/src/supplier/credentials.ts`, `stock-lara-adapter.ts` (`/products`, `/balance`, `/purchase`, `/order/:id`, `/changes`), extended `redactSecrets()`, fail-closed `env.ts` checks, and `scripts/stock-lara-probe.mjs`
- [x] Create Prisma migration `0002_stock_lara_phase2` (`DeliveryMode`, `SupplierSource`, `supplierStockUnlimited`, `supplierDeleted`, nullable `supplierOrderId`, `SupplierSyncCursor`, `FulfillmentOutbox`, `DeliveryNotification`, `DuplicatePaymentReview`, `WorkerHeartbeat`), multi-migration PGlite runner, and `seedProductionBaseline`
- [x] Harden `CatalogService`, `CartService`, `OrderService` (customer-scoped SHA-256 idempotency + P2002 race handling), `PaymentService` (fail-closed `isLivePaymentsEnabled` + outbox + distinct charge review), `FulfillmentService`, and `RefundService` (blocking pending/uncertain approvals + `UNCERTAIN` Telegram refund protection + multi-item override)
- [x] Upgrade `apps/worker` with Redis `SET NX PX` locks, distributed Redis supplier rate-limit lease, `FulfillmentOutbox` drain, 60s attempt-free stranded order recovery, private `DeliveryNotification` sender (`protect_content: true`), 30s `/changes` poller, and `WorkerHeartbeat`
- [x] Update `apps/bot`, Mini App (`/miniapp`), Admin Dashboard (`/admin`), API routes (`/api/health`, `/api/supplier/webhook`, `/api/telegram/webhook`, admin/miniapp routes), `.github/workflows/ci.yml`, and `docker-compose.yml` (`127.0.0.1` DB/Redis bindings)
- [x] Add `tests/unit/stock-lara-adapter.test.ts` and expand unit, PGlite integration, Redis/BullMQ integration, and Playwright E2E coverage
- [x] Create `STOCK_LARA_INTEGRATION.md`, `AUDIT.md`, and update `AGENTS.md`, `ARCHITECTURE.md`, `DESIGN.md`, `TASKS.md`, `README.md`
- [ ] Operator Sign-Off (Outside Scope — Live Flags Remain Disabled): Rotate credentials, run read-only `scripts/stock-lara-probe.mjs`, verify initial live `http` sync & balance, and execute GO/NO-GO launch checklist in `STOCK_LARA_INTEGRATION.md`

## UI/UX Phase 02 — Website and Telegram entry
- [x] Phase 01 baseline tests verified and CI branch trigger corrected.
- [x] Public landing, validated Telegram entry and fallback tested.
- [x] Native menu, search pagination and cancel behavior verified.
- [x] Eight-width screenshots, keyboard and legacy bot/payment regression results recorded.
- [ ] Code reviewed and pushed for lead engineer acceptance.

## UI/UX Phase 03 — Mini App session and navigation architecture
- [x] Implement SDK readiness context (`sdk-state.ts`) and propagate readiness/timeout fallback in `miniapp-frame.tsx`.
- [x] Extract authenticated request and session initialization hook (`use-miniapp-data.ts`) with in-memory token retention and localized `useRemoteList` fetching.
- [x] Extract lazy orders/support state UI (`resource-state.tsx`) and shared accessible bottom bar (`store-navigation.tsx`).
- [x] Patch `miniapp-shell.tsx` to decouple bootstrap from `/orders` and `/support`, remove fake zero counts, and fix `Retry Connection` / localized retries.
- [x] Verify Phase 03 browser E2E tests (`miniapp-architecture.e2e.spec.ts`), full Playwright suite, unit/integration suite, production build, and mock screenshots (`390px` & `1440px`).
- [ ] Real Telegram Android/iOS WebView device check and lead engineer acceptance pending push/CI review.

## UI/UX Phase 04 — Catalog and product discovery
- [x] Extract `catalog-state.ts`, `product-card.tsx`, `catalog-screen.tsx`, and `store-home.tsx` with server-driven pagination (`page`/`totalPages`) and isolated query cancellation.
- [x] Refactor `miniapp-shell.tsx` to use `<StoreHome />`, `<CatalogScreen />`, explicit product-detail terms guard, and restrained preview header status.
- [x] Harden `apps/web/src/app/api/miniapp/products/route.ts` pagination bounds and add `{ id: "asc" }` tie-breaker in `packages/core/src/services/catalog.service.ts`.
- [x] Add `tests/e2e/catalog-discovery.e2e.spec.ts` and verify full local build, lint, typecheck, Vitest (`34/34`), and Playwright E2E (`30/30`) suites.
- [ ] Outstanding launch gates: CI Redis/BullMQ queue integration coverage (skipped on CI runners without Redis, though passing locally with Docker), real Telegram Android/iOS WebView device check, and CI verification on `uiux/04-catalog-discovery`.

## UI/UX Phase 05 — Cart, checkout, and payment feedback
- [x] Harden `packages/core/src/services/order.service.ts` (`expectedTotalXtr` check throwing `PRICE_CHANGED` across idempotent, new-order, and `P2002` winner paths) and `apps/web/src/app/api/miniapp/checkout/route.ts` (`ORDER_NOT_PAYABLE` 409 guard and clean invoice/generic error messages).
- [x] Add owner-scoped `GET /api/miniapp/orders/[id]/status` route with `private, no-store` headers and extract `apps/web/src/components/miniapp/checkout-flow.ts` + `cart-screen.tsx`.
- [x] Integrate idempotent checkout locks, `heldOrder` cross-tab guard, backend status verification (`checkPayment`), explicit terms gating, and preview-dialog guards in `apps/web/src/components/miniapp/miniapp-shell.tsx`.
- [x] Add `tests/e2e/checkout-experience.e2e.spec.ts` (320px cart layout & stable idempotency key, `PRICE_CHANGED`, private status 404, and all four `openInvoice` callback regressions) and verify `uiux/05-checkout`.
- [ ] Outstanding launch gates & limitations: GitHub CI runners without Redis still skip the 2 BullMQ/Redis integration tests (passing locally with Docker), live payments and live supplier purchases remain disabled (`false` / `mock`), single-unit live mode stays enforced (`qty = 1`), cross-session cart/pending-checkout state still relies on database orders + manual `My Orders` checks after full app close, automatic Stars/supplier reconciliation stays gated in worker/admin flows, and real Telegram Android/iOS WebView device check (`openInvoice`) remains open.

## UI/UX Phase 06 — Orders, private delivery, and support
- [x] Minimize customer order/checkout/support responses and add owner-scoped `orderId` verification in `packages/core/src/services/support.service.ts` plus `Cache-Control: private, no-store` headers on `GET /api/miniapp/orders`, `GET /api/miniapp/orders/[id]/delivery`, and `/api/miniapp/support`.
- [x] Extract `customer-order-status.ts`, `order-screen.tsx`, `support-screen.tsx`, and `delivery-dialog.tsx` with plain-language customer status labels, search/filters, labeled support inputs, explicit clipboard status, and tab-visibility dismissal.
- [x] Refactor `miniapp-shell.tsx` cleanly to wire the extracted tabs/delivery dialog, clear stale cross-version terms acceptance (`acceptedTermsVersion !== termsVersion` in both `cart-screen.tsx` and `miniapp-shell.tsx`), label the 30-order history cap honestly, and keep admin/internal services unchanged.
- [x] Add `tests/e2e/orders-support.e2e.spec.ts` (including stale-terms, clipboard copy & visibility dismissal, unknown status, manual delivery, refund badge, and 8-width responsive checks) and update `tests/e2e/platform.e2e.spec.ts` customer status locators; verify full local build, lint, typecheck, Vitest (`34/34`), and Playwright E2E (`41/41`) suites.
- [ ] Outstanding release gates & limitations: GitHub CI runners without Redis still skip the 2 BullMQ/Redis integration tests (passing locally with Docker), live payments and live supplier purchases remain disabled (`false` / `mock`), cross-device payment idempotency and supplier live contract verification remain release blockers, terms-version TOCTOU between read and accept remains a future server check, the 30-order customer list remains intentionally capped without older-order pagination, customer support ticket reply endpoints are out of scope, and real Telegram Android/iOS WebView verification remains open.

## UI/UX Phase 07 — Admin dashboard foundation
- [x] Extract grouped RBAC navigation (`apps/web/src/components/admin/admin-navigation.tsx`) and read-only attention & operational readiness section (`apps/web/src/components/admin/overview-attention.tsx`).
- [x] Replace `apps/web/src/components/admin/admin-shell.tsx` with grouped desktop sidebar, Radix modal mobile drawer with focus restoration & desktop auto-close, period selector (`7`/`30`/`90`), aborted stale reads, HTTP error/stale-refresh banners, and guarded sign-out.
- [x] Patch `apps/web/src/components/admin/overview-panel.tsx` (attention queue above metrics, pre-settlement estimate labels & negative danger tone, honest 14-day UTC order creation XTR chart with accessible `<details>` values, permission-checked `View all`) and replace `apps/web/src/app/api/admin/overview/route.ts` with minimized `recentOrders` projection, nulled `lastError`, and `Cache-Control: private, no-store`.
- [x] Add `tests/e2e/admin-foundation.e2e.spec.ts` covering grouped navigation, modal focus/Escape/Tab containment, error/retry, stale same-period refresh, period isolation, readiness distinction, minimized `recentOrders` on nonempty fixture, RBAC `SUPPORT_AGENT` restrictions, read-only overview guarantees, 8 responsive widths, and desktop/mobile/failed logout while preserving `admin-layout.e2e.spec.ts` and `platform.e2e.spec.ts`.
- [x] Phase 07 completed and pushed to `uiux/07-admin-foundation` (`61ee9ce`).

## UI/UX Phase 08 — Admin operator workflows
- [x] Prioritize refund fail-closed guard in `packages/core/src/services/refund.service.ts` (real Stars `telegramPaymentChargeId` requires `livePaymentsEnabled` + `telegramRefundFn` before CAS `claim`) and add integration regression in `tests/integration/platform.integration.test.ts`; harden `apps/web/src/app/api/admin/supplier/route.ts` (`400 INVALID_SUPPLIER_ACTION` via `safeParse`) and `apps/web/src/app/api/admin/reports/route.ts` (`boundedDays` `1..365` + `Cache-Control: private, no-store`).
- [x] Add shared admin lifecycle/write-lock helper (`apps/web/src/components/admin/admin-panel-state.tsx`: `useAdminRead`, `useAdminActions`, `PanelStatus`) and refactor `CatalogPanel` (mobile CSS grid search/filter stack, `Showing X of Y`, separate `Authorize` vs `Publish`/`Hide` confirmations, `http` stock lock), `OperationsPanel` (orders/inspect/transactions/refunds/customers/support with `UNCERTAIN`/`SUPPLIER_PROCESSING` refund guards, 3–400 char review notes, target confirmations), `GovernancePanel` (supplier/reports/audit/users/settings with synchronized `reportDays`, `Unavailable` readiness, paused `termsText`), and `AdminShell` (`canCreateCategory`, `key={activeTab}`).
- [x] Add `tests/e2e/admin-operations.e2e.spec.ts` (8 tests) and update `tests/e2e/platform.e2e.spec.ts` confirmations; verify full local build, lint (`0`), typecheck, Vitest (`34/34` across `5/5` files), Next.js production build, Playwright E2E (`58/58` passed), and desktop (`1280px`/`1440px`) + mobile (`320px`/`390px`) screenshots across all 12 admin destinations (`0px` overflow).
- [x] Phase 08 completed and pushed to `uiux/08-admin-operations` (`5a3691f`; CI run `47737109111` green).

## UI/UX Phase 09 — Final regression and controlled release
- [x] Replace `.github/workflows/ci.yml` with two required jobs (`verify` + disposable `postgres:16` / `redis:7` `postgres-redis-worker`) and harden `tests/integration/bullmq-redis.integration.test.ts` (`TINDIOVAULT_REQUIRE_REDIS_TESTS`, fail-closed external fetch blocking, worker stop between tests, verified charge/attempt counts, sanitized Telegram stub assertions).
- [x] Harden `apps/web/src/app/admin/page.tsx` (current DB identity & `isActive` check), `apps/web/src/app/api/admin/settings/route.ts` (`409 TERMS_VERSION_REQUIRED` server freeze on `termsText`), `apps/web/src/lib/server-auth.ts` (`Cache-Control: private, no-store` on `jsonError` & `isBlocked` check on dev bypass), and `apps/web/src/components/admin/overview-panel.tsx` (`44x44px` mobile `View all` target).
- [x] Add `tests/e2e/release-safety.e2e.spec.ts` (4 tests covering live role reload/revocation, unversioned terms rejection, checkout double-click + `openInvoice` exception handling, and blocked-user / unauthorized-SKU rejection) plus `docs/uiux/RELEASE_VERIFICATION.md`.
- [x] Verify locally and on GitHub Actions CI ([`47742828532`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47742828532) on commit `25226b0`): CI `verify` (`32/32` non-Redis Vitest + `62/62` Playwright E2E + lint/typecheck/build) and CI `postgres-redis-worker` (`2/2` real PostgreSQL 16 + Redis 7 BullMQ worker tests), plus `verify-prod-gate` against production `next start`, WCAG AA contrast/keyboard/zoom/44px target/CDP perf checks, static & 16-commit git secret scan, and `pnpm audit --json`, recording all evidence and `BLOCKED` device/supplier items in `docs/uiux/RELEASE_VERIFICATION.md`.
- [ ] Release & launch blockers (UI/UX code verified in mock/CI; **Live Commerce BLOCKED**; `ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `SUPPLIER_ADAPTER_MODE=mock`):
  - Owner rotation of supplier credentials, API probe (`scripts/stock-lara-probe.mjs`), confirmed currency/balance path, idempotency semantics, and explicit owner approval.
  - [x] Durable cross-device/reload server-side checkout idempotency, pre-checkout claim persistence, and unapproved invoice recovery (`P02` on `production/02-checkout-safety`, mock-verified; legacy DB audit + P03 operator resolution still required before live mode).
  - External refund success followed by DB commit failure durable reconciliation procedure (`P03`).
  - Multi-instance worker lease crash/restart audit and distributed API write protection (beyond component lock + single-process rate limiter) (`P02` PostgreSQL row-locks done for checkout/payment; worker/settings/edge rate-limits remain).
  - Version-bound legal terms publication & displayed-version acceptance enforcement completed across Bot, Mini App & Owner UI (`P04` on `production/04-versioned-terms`); owner legal wording review & concurrent settings optimistic locking (`P06`) remain open.
  - Real Telegram Android, iOS, and Desktop test bot verification (non-emulated safe areas, WebView keyboard, back button, isolated payment test) (`P07`).
  - Isolated staging backup/restore & encryption key recovery drill, and GitHub branch protection requiring `verify`, `postgres-redis-worker`, and `dependency-audit` (`P06`/`P08`).

## Production Readiness — P01 & P02
- [x] **P01 Dependency Security & Backend Hardening** (`7eaae16` on `production/01-security-hardening`; CI Run `47758739988` all 3 jobs green): remediated `postcss`/`zod@4.6.6`/`deepmerge-ts`/`effect` advisories (`0` vulnerabilities across 425 total / 164 prod deps), enforced streaming JSON/text size limits (`413`/`400`), projection allowlists, permission-before-lookup checks, `Cache-Control: private, no-store`, self-lockout/last-`SUPER_ADMIN` guards, and three-job CI enforcement (`docs/production/P01_SECURITY_VERIFICATION.md`).
- [x] **P02 Durable Checkout & Payment Safety** (`9137bd2` / `d9213d0` on `production/02-checkout-safety`; CI Run [`47766192140`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47766192140) all 3 jobs green: `verify` `37/37` + `67/67`, `postgres-redis-worker` `5/5`, `dependency-audit` clean): added `0003_checkout_safety` (`Order.preCheckoutQueryId`, `Order.preCheckoutApprovedAt`, `CheckoutRequestAlias`), `packages/core/src/services/checkout-safety.ts`, PostgreSQL `FOR UPDATE` customer & sorted-product serialization across checkout, abandonment, `validatePreCheckout`, and `verifyAndRecordSuccessfulPayment`, late/blocked/unclaimed payment hold + fulfillment guard, `409 RECONCILIATION_REQUIRED` admin hold protection, native bot `pre_checkout_query` claim & `checkout_abandon:` support, `PendingCheckoutCard` cross-session Mini App recovery, dual-client real PG concurrency tests, expanded bot harness & Playwright recovery tests (`docs/production/P02_CHECKOUT_VERIFICATION.md`).
- [x] **P03 Durable Financial Reconciliation** (`23fa612`..`70b3e76` on `production/03-financial-reconciliation`; CI Run [`47780412021`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47780412021) all 3 jobs green: `verify` `41/41` + `69/69`, `postgres-redis-worker` `10/10`, `dependency-audit` clean): added `0004_financial_reconciliation` (`RefundRequest` claim/evidence/status snapshot columns & `DuplicatePaymentReview` resolution evidence columns), `financial-lock.ts`, two-stage `persistRefundEvidence` + `finalizeConfirmedRefund` refund lifecycle, `attemptCount > 0` claim block, read-only `telegram-ledger.ts` (`ENABLE_TELEGRAM_LEDGER_READS=false` default, 2 MB cap, strict partner/nanostar/direction checks), `financial-reconciliation.ts` (`reconcileRefund`, `recoverCheckoutPayment`, `reconcileDuplicateRefund`), worker/fulfillment CAS & refund-exclusion guards, `FULFILLED`-only customer delivery reveal, 3 admin reconciliation routes + `LedgerReconciliation` UI & note-only safeguard, unit/real-PG concurrency & PL/pgSQL trigger crash-recovery + Playwright E2E tests (`docs/production/P03_RECONCILIATION_RUNBOOK.md`, `docs/production/P03_RECONCILIATION_VERIFICATION.md`).
- [x] **P04 Versioned Terms & Acceptance** (`2792c57`..`dfd3f53` on `production/04-versioned-terms`; CI Run [`47789277885`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47789277885) all 3 jobs green: `verify` `43/43` + `70/70`, `postgres-redis-worker` `12/12`, `dependency-audit` clean): added `0005_versioned_terms` (`TermsRevision`, `TermsAcceptance`, `Order.termsAcceptanceId` nullable `onDelete: Restrict`, `'legacy-baseline'` archive with `publishedAt = NULL` and zero fabricated consent), `terms.service.ts`, fail-closed `seedProductionBaseline`, removal of `acceptUserTerms`, checkout/pre-checkout/`DEV_SANDBOX` version-bound enforcement (`INVOICE_TERMS_OUTDATED` vs preserved genuine settlement accounting), paginated Bot `showTerms` / `terms:accept:<id>` + neutral legacy callbacks, Mini App strict revision acceptance & outdated pending-checkout card, Owner `/api/admin/terms` & `TermsPublication` UI, real PG 16 / Redis 7 lock-barrier & deadlock tests, and Playwright E2E coverage (`docs/production/P04_TERMS_VERIFICATION.md`). Owner legal wording review remains required prior to launch.
