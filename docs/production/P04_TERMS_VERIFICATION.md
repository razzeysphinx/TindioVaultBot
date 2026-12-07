# Production P04 Versioned Terms & Acceptance Verification — TindioVault

- **Branch:** `production/04-versioned-terms`
- **Baseline:** `63d0ac8aad0dde3b1688fea60e2937cb08d1b38a` (`63d0ac8`, `production/03-financial-reconciliation`)
- **Verified code & test commits:**
  - `2792c57` — Schema & migration `0005_versioned_terms` (`TermsRevision`, `TermsAcceptance`, `Order.termsAcceptanceId`), fail-closed `seedProductionBaseline` transaction locking, `packages/core/src/services/terms.service.ts`, removal of `acceptUserTerms`, checkout/pre-checkout/dev-sandbox enforcement, and advisory `termsOutdated` status
  - `fca36e7` — Bot (`apps/bot/src/bot.ts`), Mini App routes/UI (`/api/miniapp/terms/accept`, `/api/miniapp/bootstrap`, `/api/miniapp/checkout`, `/api/miniapp/orders`, Cart/PendingCheckout/OrderScreen/Shell), and Owner Settings publication API/UI (`/api/admin/terms`, `TermsPublication`, `GovernancePanel`)
  - `dfd3f53` — Split Vitest/Playwright acceptance helpers, fixture migrations (`acceptFixtureTerms`, `acceptFixtureTermsHttp`), and new unit/integration/real-PG concurrency/bot/E2E suites
- **Safety Posture:** `ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `ENABLE_TELEGRAM_LEDGER_READS=false`, `SUPPLIER_ADAPTER_MODE=mock`, `SUPPLIER_API_DOCS_VERIFIED=false`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED=false`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false` (zero real Telegram HTTP calls or supplier purchases executed; owner legal wording review remains outstanding).
- **Verified CI Run ([Run 47789277885](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47789277885) on `dfd3f53`):**
  - `verify` ([Job 146527198232](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47789277885/job/146527198232)) — **`success`** (`pnpm build:packages`, `pnpm lint`, `pnpm typecheck`, Vitest `6/6` files / `43 passed (43)` / `0` skipped, `pnpm build`, Playwright `70 passed (3.7m)` / `0` skipped)
  - `postgres-redis-worker` ([Job 146527198137](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47789277885/job/146527198137)) — **`success`** (`postgres:16` + `redis:7` containers, `db:deploy` applied `0001_init`–`0005_versioned_terms`, Vitest `bullmq-redis.integration.test.ts` `1/1` file / `12 passed (12)` / `0` skipped with `TINDIOVAULT_REQUIRE_REDIS_TESTS=true`)
  - `dependency-audit` ([Job 146527198230](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47789277885/job/146527198230)) — **`success`** (`pnpm audit --audit-level high`: `No known vulnerabilities found`)

---

## 1. Exact Modified & Added Paths

- **Schema, migration & seed safety:**
  - `packages/db/prisma/schema.prisma` (`TermsRevision`, `TermsAcceptance`, `User.termsAcceptances`, `Order.termsAcceptanceId` nullable `onDelete: Restrict`)
  - `packages/db/prisma/migrations/0005_versioned_terms/migration.sql` (adds tables/indexes/FK and archives existing `BusinessSetting` into `'legacy-baseline'` with `publishedAt = NULL`, zero fabricated `TermsAcceptance` records)
  - `packages/db/src/seed.ts` (transaction-wrapped `seedProductionBaseline` with `update: {}`, `SELECT ... FOR UPDATE`, fail-closed missing-archive/mismatch checks, bounded `P2002`/`P2034` concurrent-seed retry, demo seed gated off in production)
- **Core domain enforcement:**
  - `packages/core/src/services/terms.service.ts` (`TermsError`, `getCurrentTerms`, `lockCurrentTerms`, `getCurrentTermsState`, `acceptCurrentTerms`, `requireCurrentAcceptance`, `publishTerms`)
  - `packages/core/src/index.ts` (exports `terms.service.js`)
  - `packages/core/src/services/order.service.ts` (removed `acceptUserTerms`; enforces `requireCurrentAcceptance`, `INVOICE_TERMS_OUTDATED` on unapproved existing/prior invoices, binds `termsAcceptanceId` and `acceptedTermsVersion` on creation)
  - `packages/core/src/services/payment.service.ts` (`validatePreCheckout` verifies active terms & matching receipt; `verifyAndRecordSuccessfulPayment` enforces current terms for `providerPaymentChargeId === "DEV_SANDBOX"` while continuing genuine payment accounting)
  - `packages/core/src/services/checkout-safety.ts` (`getPendingCheckout` derives advisory `termsOutdated` flag without circular core imports)
- **Customer Bot & Mini App:**
  - `apps/bot/src/bot.ts` (plain-text 1500-code-point paginated `showTerms`, `terms:accept:<revisionId>`, legacy `terms:accept` / `terms:accept_buy` neutralization without acceptance/checkout, outdated `order:` detail hiding Resume while keeping Abandon, `TermsError` checkout fallback)
  - `apps/web/src/app/api/miniapp/terms/accept/route.ts` (strict `revisionId` body, rate-limited `acceptCurrentTerms`)
  - `apps/web/src/app/api/miniapp/bootstrap/route.ts` (`getCurrentTermsState`, returns `termsRevisionId` and fails closed with `503 TERMS_UNAVAILABLE` on missing archive)
  - `apps/web/src/app/api/miniapp/checkout/route.ts` (defers acceptance authority to `createCheckoutOrder`, maps `TermsError` to `400`/`409`)
  - `apps/web/src/app/api/miniapp/orders/route.ts` (exposes `acceptedTermsVersion` and `termsEvidenceRecorded` without internal IDs)
  - `apps/web/src/components/miniapp/{types.ts,cart-screen.tsx,pending-checkout.tsx,order-screen.tsx,miniapp-shell.tsx}` (strict `revisionId` submission, outdated checkout recovery card disabling Resume while keeping Abandon enabled, historical order-card version + legacy unverified label)
- **Owner Publication Interface:**
  - `apps/web/src/app/api/admin/terms/route.ts` (`settings:write` / `SUPER_ADMIN` only, rate-limited `POST`, bounded payload, `confirmed: true` literal, `Cache-Control: private, no-store`, up to 50 history rows)
  - `apps/web/src/components/admin/terms-publication.tsx` (`TermsPublication` component with confirmation checkbox, `window.confirm`, immutable archive `<details>` list)
  - `apps/web/src/components/admin/governance-panel.tsx` (renders `<TermsPublication>` outside `<PanelStatus>` so Settings refresh preserves publication confirmation state)
- **Automated Tests:**
  - `tests/helpers/accept-terms.ts` (`acceptFixtureTermsHttp` for Playwright) & `tests/helpers/accept-terms-db.ts` (`acceptFixtureTerms` for Vitest)
  - `tests/integration/platform.integration.test.ts` (migrated helpers + P04 RBAC, seed safety, blocked-user, simulated vs genuine settlement, tamper-detection tests)
  - `tests/integration/bot-payments.integration.test.ts` (migrated helpers + P04 Bot paginated terms, legacy callback neutrality, stale callback, cross-channel acceptance, blocked user, stale order detail tests)
  - `tests/integration/bullmq-redis.integration.test.ts` (migrated helpers + 2 real PG 16 / Redis 7 concurrency, deterministic lock barrier, deadlock avoidance, and post-publish historical approval tests)
  - `tests/e2e/{admin-foundation,admin-operations,checkout-experience,checkout-recovery,financial-reconciliation,orders-support,production-hardening,release-safety}.e2e.spec.ts` (updated to `acceptFixtureTermsHttp` & P04 allowlists)
  - `tests/e2e/versioned-terms.e2e.spec.ts` (end-to-end owner publication, RBAC 403/400/409, stale checkout recovery, re-acceptance, simulated checkout, order history verification, 320/390/1280 responsive checks, and baseline restoration)

---

## 2. Database Migration, Upgrade & Seed Verification

- **Clean empty PG 16 (`tindiovault_p04_fresh_v`, dropped after check):**
  - `pnpm --filter @tindiovault/db db:deploy` applied `0001_init` through `0005_versioned_terms` cleanly.
  - `prisma migrate diff --from-schema-datamodel prisma/schema.prisma --to-url ... --exit-code` exited `0` (`No difference detected`).
- **Incremental `0004 -> 0005` upgrade with pre-existing historical rows (`tindiovault_p04_upg_v`, dropped after check):**
  - Applied `0001_init`–`0004_financial_reconciliation`, inserted historical `BusinessSetting` (`'2026-12-01-hist'`), `User`, `Order` (`FULFILLED` paid & `AWAITING_PAYMENT` approved unpaid), `OrderDelivery`, `PaymentTransaction` (`VERIFIED`), and `RefundRequest` (`PROCESSED`, `attemptCount = 1`, `externalEvidenceSource = 'TELEGRAM_ACK'`).
  - Applied `packages/db/prisma/migrations/0005_versioned_terms/migration.sql` cleanly; `prisma migrate diff --exit-code` exited `0` (`No difference detected`).
  - Post-migration SQL verification returned `0|t|t|t|t|t`:
    - `TermsAcceptance` count: `0` (no fabricated consent)
    - `'legacy-baseline'` `TermsRevision`: `version = '2026-12-01-hist'`, `publishedAt IS NULL`, byte-identical (`octet_length` & exact text) to `BusinessSetting.termsText`
    - Pre-existing orders: `termsAcceptanceId IS NULL` and original `acceptedTermsVersion` preserved
    - `OrderDelivery` ciphertext/IV/tag, `PaymentTransaction`, and `RefundRequest` evidence rows: completely untouched.
- **Seed idempotency & tamper detection:**
  - Verified concurrent `Promise.all([seedDatabase(prisma), seedDatabase(prisma)])` preserves newly published terms revision and creates zero acceptances; modifying `BusinessSetting.termsText` out of band causes both `getCurrentTerms` (`TermsError`) and `seedDatabase` (`Terms settings and archive mismatch`) to fail closed.

---

## 3. Local Verification Summary (Post-Final Edit)

| Check | Status | Result & Evidence |
|---|---|---|
| Lockfile, packages, lint & types | PASS | `pnpm install --frozen-lockfile --offline`, `pnpm build:packages`, `pnpm lint` (`0` errors), `pnpm typecheck` (`5/5` targets Done) |
| Ordinary Vitest suite | PASS | `pnpm exec vitest run --exclude tests/integration/bullmq-redis.integration.test.ts`: **`6 passed (6)` files, `43 passed (43)` tests, `0` skipped** (`4.31s`; preserves `41` P03 tests + `+2` new P04 suites) |
| Real PG 16 + Redis 7 suite | PASS | `TINDIOVAULT_REQUIRE_REDIS_TESTS=true pnpm exec vitest run tests/integration/bullmq-redis.integration.test.ts`: **`1 passed (1)` file, `12 passed (12)` tests, `0` skipped** (`3.49s`; preserves `10` P03 tests + `+2` P04 concurrency/barrier tests) |
| Playwright E2E browser suite | PASS | `pnpm exec playwright test --reporter="line,html"`: **`70 passed`, `0` skipped** (`2.9m`; preserves `69` P03 browser tests + `+1` P04 full lifecycle test in [versioned-terms.e2e.spec.ts](../../tests/e2e/versioned-terms.e2e.spec.ts)) |
| Combined automated tests | PASS | **`43 + 12 + 70 = 125 passed`, `0` failed, `0` skipped** |
| Production build & negative auth gate | PASS | `pnpm build` (`35/35` Next.js routes including `/api/admin/terms`) + `verify-prod-gate.mjs` (`next start` in `NODE_ENV=production`): `dev-session` `403 FORBIDDEN`, `dev-simulate` `403 DEV_SIM_DISABLED`, revoked admin `307`/`401`, `/api/health` minimal, `livePaymentsReady: false`, `adapterMode: "mock"`, `/` `122.5 kB` (`0` long tasks), `/miniapp` `159 kB` (`0` long tasks) |
| Docker images, dependency audit & static scan | PASS | `Dockerfile.web`, `Dockerfile.bot`, `Dockerfile.worker` built cleanly on `node:24-alpine`; `pnpm audit --audit-level high` exit `0` (`No known vulnerabilities found`); `.next/static` scan `0` secret matches |

---

## 4. Terms Publication & Acceptance Race Results Verified

1. **Dual-connection parallel publication (`publishTerms`):** Two independent `PrismaClient` connections racing with the same `expectedRevisionId` settle `1` fulfilled and `1` rejected (`TERMS_CHANGED`), preserving the prior `TermsRevision` text byte-for-byte.
2. **Same-user concurrent acceptance (`acceptCurrentTerms`):** Parallel `MINIAPP` + `BOT` acceptances for the same user and revision produce one `TermsAcceptance` row preserving the first `acceptedAt` timestamp and `source`.
3. **Deterministic lock barrier (`FOR UPDATE` publish vs `FOR SHARE` accept/checkout):** Holding the settings row `FOR UPDATE` inside an uncommitted publish transaction serializes concurrent `acceptCurrentTerms` (which then rejects with `TERMS_CHANGED` upon commit) and guarantees any racing pre-publish checkout fails `validatePreCheckout` or new-order checkout fails `TERMS_NOT_ACCEPTED`.
4. **Deadlock freedom & historical preservation:** Simultaneous `publishTerms`, `acceptCurrentTerms`, and `createCheckoutOrder` across independent connections complete without PostgreSQL deadlocks (`40P01`). Unapproved invoices become unresumable (`INVOICE_TERMS_OUTDATED` / `validatePreCheckout -> false`) and abandonable (`abandonUnapprovedCheckout -> "ABANDONED"`), while previously `pre_checkout_query`-approved invoices (`LOCKED`) still complete payment verification cleanly under genuine Telegram charge settlement (`acceptedTermsVersion` stays historical) and simulated `DEV_SANDBOX` settlement rejects stale unapproved invoices.

---

## 5. Caller Audit & Responsive Screenshots

- **Caller audit (`Select-String` across `apps/`, `packages/`, `tests/`, excluding `node_modules`/`.next`/`dist`):**
  - `acceptUserTerms`: **`0` references remaining anywhere in the repository**.
  - `terms:accept` / `terms:accept_buy`: only inside `apps/bot/src/bot.ts` (displaying `terms:accept:<revisionId>`, rejecting/re-prompting generic/legacy `terms:accept` and `terms:accept_buy`) and `tests/integration/bot-payments.integration.test.ts`.
  - `termsAcceptanceId` / `acceptedTermsVersion` / `termsVersion` / `termsText`: routed strictly through `terms.service.ts`, `order.service.ts`, `payment.service.ts`, `checkout-safety.ts`, `/api/admin/terms`, `/api/admin/settings` (`409` on differing write), `/api/miniapp/{bootstrap,terms/accept,orders}`, Bot, Mini App UI, Owner UI, migrations, seed, and tests.
- **Rendered Mock Screenshots Inspected (`test-results/phase-p04/*.png`, `<= 1px` overflow across `320px`/`390px`/`1280px`):**
  - `test-results/phase-p04/p04-owner-terms-publish-desktop-1280.png` — Desktop Owner Settings & Versioned Terms archive card
  - `test-results/phase-p04/p04-owner-terms-publish-mobile-390.png` — Mobile `390px` Owner Settings & Versioned Terms archive showing `"Original publication date unknown"` on `'legacy-baseline'` and timestamped newly published revision
  - `test-results/phase-p04/p04-stale-pending-checkout-mobile-390.png` — Mobile `390px` Mini App stale pending checkout showing `"Terms changed..."`, disabled `"Resume checkout"`, and enabled `"Abandon unpaid invoice"`
  - `test-results/phase-p04/p04-stale-pending-checkout-desktop-1280.png` — Desktop `1280px` Mini App stale pending checkout recovery banner
  - `test-results/phase-p04/p04-version-bound-order-history-mobile-390.png` — Mobile `390px` Order History displaying old abandoned order bound to `Terms accepted: 2026-12-02` alongside newly fulfilled order bound to `Terms accepted: v-...`

---

## 6. Deviations From Draft Pack

1. **Separated Playwright vs Vitest test helpers (`tests/helpers/accept-terms.ts` vs `tests/helpers/accept-terms-db.ts`):** Playwright's Node runner does not resolve `"@tindiovault/core"` aliases in shared E2E helpers, so `acceptFixtureTerms` moved to `tests/helpers/accept-terms-db.ts` (for the 3 Vitest specs) while `acceptFixtureTermsHttp` remained dependency-free in `tests/helpers/accept-terms.ts` (for the 8 E2E specs).
2. **`GovernancePanel` wrapper placement (`apps/web/src/components/admin/governance-panel.tsx`):** Placed `<TermsPublication onPublished={() => void load()} />` outside `<PanelStatus>` inside `<div className="min-w-0 space-y-6">` because `<PanelStatus>` unmounts children during `state === "loading"`, which otherwise cleared `"Published v-..."` confirmation state when `load()` reloaded settings.
3. **Seed concurrency retry (`packages/db/src/seed.ts`):** Retained `SELECT ... FOR UPDATE` inside `$transaction` plus bounded retry (`P2002`/`P2034`) when concurrent seed invocations race before initial `default` row creation.
4. **E2E restoration & DTO allowlists:** Restored baseline wording in `versioned-terms.e2e.spec.ts` `finally` via a new immutable revision rather than mutating history, and extended `orders-support` / `production-hardening` DTO checks for `acceptedTermsVersion` and `termsEvidenceRecorded`.

---

## 7. Residual Blockers, Owner Legal Review & Rollout Controls

- **Owner Legal Review Outstanding:** Versioned tracking records owner-published text and explicit customer revision consent; it does **not** certify legal compliance. The owner must review and approve production Terms & Privacy wording before launch (`'legacy-baseline'` remains an unverified migration archive until an owner publishes reviewed terms via `/admin`).
- **Open Release Scope & P05–P09 Blockers (Live Commerce Disabled):**
  - Keep `ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `ENABLE_TELEGRAM_LEDGER_READS=false`, and `SUPPLIER_ADAPTER_MODE=mock` in staging/production until P05–P09 complete.
  - History pagination beyond the 50 most recent `TermsRevision` entries in `/api/admin/terms` is deferred (documented backlog enhancement).
  - Real Telegram Android/iOS/Desktop WebView testing (`openInvoice`, safe areas, `protect_content`), distributed edge rate limiting & concurrent business-settings optimistic locking, supplier credential rotation / live Stock Lara contract verification, and backup/restore + encryption key drills remain open (`P05`–`P09`).
- **Deployment order constraint:** Before any future live rollout, take a full database backup, apply `0005_versioned_terms` migration + initial seed **first**, deploy all updated writers (`web`, `bot`, `worker`) together (never mix legacy `acceptUserTerms` writers with `TermsRevision` writers), and **never** drop `TermsRevision`/`TermsAcceptance` or `Order.termsAcceptanceId` after financial activity.
