# Production P02 Checkout & Payment Safety Verification — TindioVault

- **Branch:** `production/02-checkout-safety`
- **Baseline:** `7eaae16d928d451f1c2b666b8321a28d4195b7bc` (`7eaae16`, `production/01-security-hardening`)
- **Verified code & docs commits:**
  - `9137bd245f03fa0393f91664e86ca2adde3c7e73` (`9137bd2`) — Schema migration `0003_checkout_safety`, `checkout-safety.ts`, core order/payment/fulfillment hardening, Mini App recovery APIs & `PendingCheckoutCard`, native bot hardening, Playwright recovery E2E, bot harness checks, and dual-client PostgreSQL 16 concurrency tests
  - `d9213d01b437397df6183547eae58fff6f5abc0b` (`d9213d0`) — Verification evidence (`P02_CHECKOUT_VERIFICATION.md` & `TASKS.md`)
- **Safety posture:** `ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `SUPPLIER_ADAPTER_MODE=mock`, `SUPPLIER_API_DOCS_VERIFIED=false`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED=false`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false` (live commerce and external financial transactions disabled and blocked).
- **Verified CI Run ([Run 47766192140](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47766192140) on `d9213d0`):**
  - `verify` ([Job 146451808004](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47766192140/job/146451808004)) — **`success`** (`lint` 0, `typecheck` 5/5 Done, Vitest `5/5` files / `37/37` passed / `0` skipped in `4.29s`, `pnpm build` Done, Playwright `67/67` passed / `0` skipped in `2.6m`)
  - `postgres-redis-worker` ([Job 146451807673](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47766192140/job/146451807673)) — **`success`** (`postgres:16` + `redis:7` service containers, `db:deploy` applied `0001_init`, `0002_stock_lara_phase2`, `0003_checkout_safety`, Vitest `bullmq-redis.integration.test.ts` `1/1` file / `5/5` passed / `0` skipped in `1.81s` with `TINDIOVAULT_REQUIRE_REDIS_TESTS=true`)
  - `dependency-audit` ([Job 146451808010](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47766192140/job/146451808010)) — **`success`** (`pnpm audit --audit-level high`: `No known vulnerabilities found`)

---

## 1. Exact Modified & Added Paths

- **Schema & tracked SQL migration:**
  - `packages/db/prisma/schema.prisma` (`Order.preCheckoutQueryId` `@unique`, `Order.preCheckoutApprovedAt`, `@@index([userId, status, expiresAt])`, `model CheckoutRequestAlias`)
  - `packages/db/prisma/migrations/0003_checkout_safety/migration.sql`
- **Core domain, payment & fulfillment safety:**
  - `packages/core/src/services/checkout-safety.ts` (`lockCheckoutCustomer`, `pendingCheckoutWhere`, `getPendingCheckout`, `abandonUnapprovedCheckout`)
  - `packages/core/src/index.ts`
  - `packages/core/src/services/order.service.ts` (customer `FOR UPDATE` serialization, alias lookup & creation, expiry of only unapproved customer invoices, single active unpaid checkout enforcement, sorted `Product` row locks, approved reservation preservation, DB-only `P2002`/`P2034` retry)
  - `packages/core/src/services/payment.service.ts` (customer `FOR UPDATE` serialization before `existingCharge` & validation, durable `preCheckoutQueryId` claim prior to approving, same-query replay vs distinct-query rejection, `P2002` fail-closed catch, late/blocked/missing-claim/non-live held payment recording, conservative exact-item Mini App cart clear, deterministic `DEV-SIM-XTR-${orderNumber}` reuse & state guard)
  - `packages/core/src/services/fulfillment.service.ts` (`requiresManualReview` skip + atomic claim predicate `requiresManualReview: false`)
- **Worker & Web API / UI / Bot:**
  - `apps/worker/src/outbox.ts` (`drainFulfillmentOutbox` checks `requiresManualReview` alongside status)
  - `apps/web/src/app/api/admin/orders/route.ts` (`PATCH` transaction prevents blindly clearing `requiresManualReview` on `PAID_VERIFIED` / `UNCERTAIN` / `SUPPLIER_PROCESSING` via `409 RECONCILIATION_REQUIRED` while allowing note-only updates when `clearManualReview: false`)
  - `apps/web/src/app/api/miniapp/checkout/route.ts` (`GET` pending checkout, `DELETE` explicit unapproved abandon, `409` conflict mapping, cart array/ID bounds, `preCheckoutApprovedAt` guard)
  - `apps/web/src/app/api/miniapp/bootstrap/route.ts` (returns `pendingCheckout`)
  - `apps/web/src/app/api/miniapp/orders/[id]/status/route.ts` (returns `paymentPending` and `requiresManualReview`)
  - `apps/web/src/components/miniapp/types.ts` (`PendingCheckout` DTO)
  - `apps/web/src/components/miniapp/pending-checkout.tsx` (`PendingCheckoutCard`)
  - `apps/web/src/components/miniapp/checkout-flow.ts` (`paymentPending` & `requiresManualReview` fields)
  - `apps/web/src/components/miniapp/cart-screen.tsx` (`hasPendingCheckout` checkout lock without blocking terms acceptance)
  - `apps/web/src/components/miniapp/miniapp-shell.tsx` (cross-session `PendingCheckoutCard`, `handleAbandonCheckout`, explicit recovery flow, `refreshCore()` on checkout outcomes, held-status notice)
  - `apps/web/src/app/admin/login/page.tsx` (cold SSR hydration guard preventing premature unhydrated form submission)
  - `apps/web/src/components/admin/admin-shell.tsx` (deterministic full-navigation `window.location.assign("/admin/login")` sign-out clearing in-memory admin client state)
  - `apps/bot/src/bot.ts` (callback-keyed idempotency, post-create payable check, redacted errors, `checkout_abandon:${order.id}` callback, one-item unapproved resume button with displayed XTR price guard, `pre_checkout_query.id` claim isolated from answer errors, unblocked-customer requirement removed before genuine `successful_payment` accounting, duplicate/held safety without credential reveal)
- **Automated tests & verification docs:**
  - `tests/integration/bullmq-redis.integration.test.ts` (fixed `worker_hardening` fixture sequencing + added dual-client real PostgreSQL 16 concurrency & deterministic suites + idempotent teardown)
  - `tests/integration/bot-payments.integration.test.ts` (added `CheckoutRequestAlias` truncate + durable `q.id`, abandon lock, blocked customer held payment, and duplicate-charge non-disclosure bot harness checks)
  - `tests/e2e/checkout-recovery.e2e.spec.ts` (cross-session Mini App recovery, abandon, dev-simulate settlement, terminal key replay `409`, responsive `390x844`/`1280x800` screenshots, and admin `409 RECONCILIATION_REQUIRED` check)
  - `TASKS.md`, `docs/production/P02_CHECKOUT_VERIFICATION.md`

---

## 2. Database Migration & Rollback Boundary Evidence

- **Clean empty PG 16 (`tindiovault_p02_fresh`):**
  - `pnpm --filter @tindiovault/db db:deploy` applied `0001_init`, `0002_stock_lara_phase2`, and `0003_checkout_safety` cleanly.
  - `pnpm --filter @tindiovault/db exec prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code` returned exit `0` (`No difference detected`).
- **Incremental `0002 -> 0003` upgrade with pre-existing financial rows (`tindiovault_p02_upgrade`):**
  - Applied `0001_init` and `0002_stock_lara_phase2`, resolved baseline history, inserted pre-upgrade `User`, `Category`, `Product`, `FULFILLED` `Order` (`TV-LEG-001`), `VERIFIED` `PaymentTransaction` (`chg_leg_1`), and `OrderDelivery` (`enc_leg_payload`).
  - Ran `pnpm --filter @tindiovault/db db:deploy` (`0003_checkout_safety`) -> exit `0`; `prisma migrate diff ... --exit-code` -> `No difference detected`; post-upgrade query confirmed `TV-LEG-001|chg_leg_1|enc_leg_payload|NULL` unchanged.
- **No partial unique index on unpaid `Order`:** Deliberately omitted in `0003_checkout_safety` so legacy unresolved orders cannot fail migration. Application logic serializes on `"User"` row lock (`FOR UPDATE`) and fails closed (`CHECKOUT_REVIEW_REQUIRED` / `"Unresolved checkout requires review"`) if more than one unresolved order already exists for a customer.
- **Rollback boundaries:** Before live payments, individual commits on `production/02-checkout-safety` can be reverted on disposable environments; **do not** drop `preCheckoutQueryId`, `preCheckoutApprovedAt`, or `CheckoutRequestAlias` once financial writes occur, never deploy old and new checkout writers together, and audit/reconcile any legacy multiple unpaid invoices before enabling live payments.

---

## 3. Verification Summary (Local Post-Final-Edit)

| Check | Status | Result & evidence |
|---|---|---|
| Lockfile, packages, lint & types | PASS | `pnpm install --frozen-lockfile`, `pnpm build:packages`, `pnpm lint` (`0` errors), `pnpm typecheck` (`5/5` TypeScript targets Done) |
| Ordinary Vitest suite | PASS | `pnpm exec vitest run --exclude tests/integration/bullmq-redis.integration.test.ts`: **`5 passed (5)` files, `37 passed (37)` tests, `0` skipped** (`3.34s`, preserving all `36` P01 tests + expanded [bot-payments.integration.test.ts](../../tests/integration/bot-payments.integration.test.ts)) |
| Real PG 16 + Redis 7 concurrency & worker suite | PASS | `TINDIOVAULT_REQUIRE_REDIS_TESTS=true pnpm exec vitest run tests/integration/bullmq-redis.integration.test.ts`: **`1 passed (1)` file, `5 passed (5)` tests, `0` skipped** (`2.45s`, preserving both P01 tests + 3 dual-client PostgreSQL race/deterministic suites with `globalThis.fetch` network isolation) |
| Playwright E2E browser suite | PASS | `pnpm test:e2e`: **`67 passed`, `0` skipped** (`2.5m`), preserving all `65` P01 tests + `2` tests in [checkout-recovery.e2e.spec.ts](../../tests/e2e/checkout-recovery.e2e.spec.ts) |
| Combined automated tests | PASS | **`37 + 5 + 67 = 109 passed`, `0` failed, `0` skipped** (`103` P01 baseline tests preserved + `6` new tests) |
| Production build & negative auth gate | PASS | `pnpm build` (`33/33` pages) + `verify-prod-gate.mjs` (`NODE_ENV=production` `next start`): `publicHealth` `200` (`["ok","service","timestamp"]`), `dev-session` `403 FORBIDDEN`, forged `initData` & dev bypass `401`, `dev-simulate` `401`/`403 DEV_SIM_DISABLED`, revoked admin `307 -> /admin/login` & `401`, admin health `livePaymentsReady: false`; `/` `7` reqs `122.5 kB` (`64ms` FCP), `/miniapp` `12` reqs `158.7 kB` (`148ms` FCP) |
| Docker builds, audit & secret scan | PASS | `Dockerfile.bot`, `Dockerfile.worker`, `Dockerfile.web` built cleanly on `node:24-alpine`; `pnpm audit --audit-level high` exit `0` (`425` total / `164` prod deps `0` advisories); `.next/static/**/*.js` scan `0` matches |
| Responsive screenshots (`mock` fixtures only) | PASS | Captured `test-results/phase-p02/miniapp-pending-recovery-390.png` (`390x844`, `<= 1px` overflow) and `test-results/phase-p02/miniapp-pending-recovery-1280.png` (`1280x800`, `<= 1px` overflow) |

---

## 4. Concurrency, Race & Caller Audit Outcomes

- **Two independent PostgreSQL clients (`prisma` + `second = createPrismaClient(dbUrl)`):**
  - **Simultaneous Mini App + Bot checkout for one customer:** Serialized via `SELECT "id" FROM "User" ... FOR UPDATE`; produces `1` `Order` + original `invoicePayload` + `1` `CheckoutRequestAlias` row (`order.count === 1`, `alias.count === 1`).
  - **Concurrent `pre_checkout_query` approvals:** Exactly `1` succeeds and sets `preCheckoutQueryId`/`preCheckoutApprovedAt` before approval return; same `queryId` replay returns `{ ok: true }`; distinct `queryId` returns `{ ok: false }`; colliding `queryId` across another order catches `P2002` and fails closed.
  - **Concurrent abandon vs pre-checkout approval + deterministic both orderings:** Serialized via customer row lock and `preCheckoutApprovedAt IS NULL` CAS predicate (`count(ABANDONED) + count(approval.ok) === 1`); once abandoned, subsequent approvals fail and a fresh purchase is allowed; once approved, abandon returns `LOCKED` (`409` on HTTP) and stays held indefinitely across expiry.
  - **Late payments & blocked customers:** Expired unapproved orders expire (`EXPIRED`) so new checkouts proceed while a genuine late `successful_payment` is still recorded (`VERIFIED` `PaymentTransaction`) and held (`PAID_VERIFIED`, `requiresManualReview: true`, `0` `FulfillmentOutbox`, `SKIPPED` in fulfillment, `0` supplier calls). Bot `successful_payment` records blocked-customer payments and duplicate distinct charges without revealing credentials (`protect_content: true` count `0`).
  - **Parallel same-charge settlement & distinct charges:** Two concurrent payment deliveries with identical `telegramPaymentChargeId` yield `1` new settlement, `1` replay, `1` `PaymentTransaction`, `1` `FulfillmentOutbox`, `0` `DuplicatePaymentReview`; distinct second charge creates `DuplicatePaymentReview` without extra fulfillment; conservative cart deletion removes only exact purchased `(productId, quantity)` pairs.
  - **Parallel finite last-unit contention across customers:** Serialized via sorted `SELECT "id" FROM "Product" ... FOR UPDATE`; `1` succeeds and `1` fails with `OUT_OF_STOCK`.
- **Caller & Writer Audit (`Order.status`, `createCheckoutOrder`, `validatePreCheckout`, `verifyAndRecordSuccessfulPayment`):**
  - Inspected all callers across `packages/core`, `apps/web`, `apps/bot`, and `apps/worker`: only `order.service.ts` creates `Order` rows (`apps/web/src/app/api/miniapp/checkout/route.ts` and `apps/bot/src/bot.ts`); only `payment.service.ts` approves pre-checkout (`validatePreCheckout`), settles payments (`verifyAndRecordSuccessfulPayment`), and expires unapproved customer invoices during checkout; `abandonUnapprovedCheckout` expires only unapproved `AWAITING_PAYMENT` orders under `User` row lock; `admin/orders` `PATCH` blocks blind clear on `PAID_VERIFIED` / `UNCERTAIN` / `SUPPLIER_PROCESSING` (`409 RECONCILIATION_REQUIRED`).

---

## 5. Deviations, Residual Risks & Remaining Blockers

- **Intentional / discovered deviations:**
  - Exposed `requiresManualReview: boolean` on `GET /api/miniapp/orders/[id]/status` (and `OrderPaymentStatus` in `checkout-flow.ts`) so held `PAID_VERIFIED` orders show `"Payment recorded for ...; order under review."` without changing the normal `"Payment verified..."` expectation verified by existing P01 browser tests.
  - Fixed a cold SSR hydration race on [admin/login/page.tsx](../../apps/web/src/app/admin/login/page.tsx) (`readOnly`/`disabled` until client hydration) and switched logout navigation in [admin-shell.tsx](../../apps/web/src/components/admin/admin-shell.tsx) to `window.location.assign("/admin/login")` so explicit sign-out clears client memory and avoids dev router refresh races caught during full E2E execution.
  - Updated `worker_hardening` test setup in [bullmq-redis.integration.test.ts](../../tests/integration/bullmq-redis.integration.test.ts) to mark `staleOrder` as `FULFILLMENT_QUEUED` prior to creating `guardedOrder`, complying with the new single unpaid checkout invariant per customer, and added `cleanupP02Users` for idempotent re-execution.
- **Residual boundaries & P03–P09 blockers (Live Commerce NOT APPROVED):**
  - Indefinite held `preCheckoutApprovedAt` orders and external Stars refund success / DB failure reconciliation await **P03** operator resolution workflows (do not add timeout auto-release).
  - Cross-device stale intent after an intervening settled order remains indistinguishable without an intent dialog; manual operator review stays authoritative.
  - Server-side `termsVersion` enforcement in native bot checkout awaits **P04**; rotated supplier credentials & live contract probe await **P05**; HTTPS staging Origin/edge rate limits & branch protection await **P06**; physical Telegram device tests await **P07**; backup/restore & runbooks await **P08**; controlled owner go-live sign-off awaits **P09**.
