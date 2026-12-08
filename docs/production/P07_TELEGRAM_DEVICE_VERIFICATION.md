# Production P07 Private Telegram Beta Controls & Device Verification — TindioVault

## P07 private-staging closure — 2026-12-08 (UTC)

**Disposition:** Engineering and the tested private-staging scope are accepted at application commit `d4895954a86461de19558658867241e5e2ff6398`. The full physical-device matrix remains incomplete. P08 engineering may proceed under its own authorization; public commercial launch remains blocked. This dated closure supersedes the earlier `NOT_DEPLOYED` / `NOT_RUN` hosted-status claims below without erasing their historical context.

- [CI run 47987515958](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47987515958) passed all four jobs: `verify`, `postgres-redis-worker`, `dependency-audit`, and `staging-container-smoke`. The suite passed **159 tests** (64 ordinary, 16 PostgreSQL/Redis, 79 Playwright), including nine cart regressions. The audit found no known vulnerabilities; CI verified `P06_CONTAINER_SMOKE_OK`, `P07_HOSTED_ACCESS_SMOKE_OK`, and `RAILWAY_SERVICE_CONFIG_OK`.
- An isolated private mock Railway project hosted the tested Web and Worker commit. At the final status check, Web, Worker, PostgreSQL, and Redis were online with one running replica each, zero crashed replicas, zero pending changes, and no active warning or critical notifications. PostgreSQL and Redis deployments were unchanged by the hotfixes. Earlier failed deployments remain part of the record. The platform's “production” label does not authorize public commercial use.
- The Web-only cart hotfix deployed successfully: build, server startup, and a subsequent internal health check passed after an initial startup connection refusal resolved. The owner reported successful device retesting and completion of the remaining functional checklist. The owner kept the eventual official Telegram bot for invite-only testing, registered its webhook, and verified bot identity; it must remain private while this staging test continues.
- The owner-approved Worker-only patch changed `startCommand` to `node apps/worker/dist/worker.js`, `restartPolicyType` to `ON_FAILURE`, and `restartPolicyMaxRetries` to `3`; the pre-deploy command remained empty. Deployment succeeded at 05:18:24 UTC. Its runtime log at 05:18:23 UTC reported `TindioVault worker started (adapter=mock, livePurchases=false)` with no errors or initialization markers in the inspected logs. The settled response confirmed the command and retry count but omitted policy type, so `ON_FAILURE` is verified only in the staged patch, not by a crash test. Deployment metadata reports `d489595`; the source configuration commit field still reports `3535081`. No initializer, migration, or demo reseeding was requested.
- Earlier owner-executed hosted checks passed 18/18 with corroborating request logs: health, noindex, blocked admin, absent or invalid authentication, outsider denial, signed tester fixture access, disabled dev simulation, and webhook validation. Local HMAC fixtures are not physical WebView tests. Available staging HTTP history spans deployments: 42 successful cart PUTs, 13 catalog GETs, one terms acceptance POST, one support POST, three support GETs, and twelve bootstrap GETs. One catalog request returned HTTP 499. These counts do not independently prove every UI interaction or support-ticket persistence.
- The owner reported cross-device identity and cart persistence on Telegram mobile and desktop and successful hotfix retesting. Original P07 desktop screenshots showed Mini App access, catalog, cart calculations, versioned terms, visually disabled checkout, and support form. Mobile screenshots and separate Android/iOS client-version evidence were unavailable. No real Stars invoice, payment, supplier purchase, or fulfillment was exercised.

Private staging retains hosted access restrictions and mock safety switches. No credentials were changed or retrieved during Worker normalization. Live payment, supplier, and ledger switches were not changed by either hotfix; their current secret values were not re-read. The Worker runtime confirms mock adapter and disabled live purchases. No database or volume changes, paid-plan upgrade, public production deployment, or master merge occurred in the closure work.

## P07D cart device finding — 2026-12-08

The owner reported that shared cart data, customer identity and database persistence worked across Telegram mobile and desktop. Device versions and a separate iOS/Android breakdown were not supplied, so the device matrix below is not independently marked complete. The owner also observed that every quantity adjustment inserted a green `Cart updated` banner above the cart, moving the layout, and that quantity was a non-editable span. This hotfix removes routine success banners, adds an accessible direct quantity editor with server-confirmed updates, keeps cart errors out of the layout flow, and prevents an older store refresh from replacing a confirmed cart mutation. The engineering agent did not deploy or perform a physical-device rerun; the later owner-reported retest and hosted deployment are recorded in the closure above. Live payments and supplier purchases stay disabled.

## Railway Worker Dockerfile hotfix evidence — 2026-12-08

The owner reported a Railway staging deployment attempt after the engineering verification below. Railway's Worker service was configured for `Dockerfile.worker`, but the build log showed `Dockerfile.bot` and runtime preflight failed at `P07_PREFLIGHT_FAILED stage=FILES`. Root `railway.json` selected the Bot Dockerfile and overrode the service setting. The root file is renamed to `railway.bot.json`; Railway services must explicitly select their own Dockerfile paths. CI now rejects root `railway.json`/`railway.toml`, checks Bot/Worker mappings and checks `/app/scripts/p06-staging-init.mjs` inside the built Worker image. This historical failure was followed by the successful private hosted rollout recorded above. The engineering hotfix itself did not deploy Railway, change credentials, make purchases, or access the Telegram ledger.

- **Branch:** `production/07-telegram-device-testing`
- **Baseline:** `891adcb83689a144974db038d867caed55d521e5` (`891adcb`, `production/06-staging-infrastructure`)
- **Code & Test Commits:** `f56d6e7` (hosted-test env guards, Mini App & admin lockout, Next middleware, bot allowlist & webhook init recovery), `56117a2` (owner test-bot setup CLI, hosted smoke overlay/script, CI step), `bef7706` (unit, middleware, webhook retry & bot allowlist integration tests)
- **Gate Status Disclosure:**
  - **Gate A (Engineering & Container Access Controls):** **Complete & CI-verified** (`bef7706`).
  - **Gate B (Hosted Deployment & Physical Device Verification):** **Private mock staging deployed; tested scope accepted, device matrix incomplete.** The owner provisioned and tested the hosted environment and registered the invite-only bot webhook. Desktop Telegram has screenshot evidence on the original P07 version and an owner-reported hotfix retest; mobile Telegram cross-device behavior and hotfix retest are owner-reported, with OS unspecified. Separate Android and iOS cases remain undocumented. The original engineering agent did not perform these hosted or physical-device actions.
- **Safety Posture:** `ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `ENABLE_TELEGRAM_LEDGER_READS=false`, `SUPPLIER_ADAPTER_MODE=mock`, `SUPPLIER_API_DOCS_VERIFIED=false`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED=false`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false`, `ALLOW_DEV_INITDATA_BYPASS=false`. **NOT production-ready; no payments or fulfillment claims apply on real Telegram.**

---

## 1. Gate A — Independent CI Verification (`bef7706` — All 4 Jobs Green)

Code and test commit `bef7706ec330e8228181eee6562b6fbf27821f41` passed **[CI Run 47872213818](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47872213818)** on 2026-12-07 with all four required jobs green and `0` skipped tests:

| Job | Result | Verified Evidence |
|---|---|---|
| [`verify`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47872213818/job/146814421923) | **`success`** | `pnpm install --frozen-lockfile`, `pnpm build:packages`, `pnpm lint` (`0` errors), `pnpm typecheck`, ordinary Vitest `8 passed (8)` files / **`64 passed (64)`** / `0` skipped, `pnpm build` (`35/35` pages, `Middleware 34.3 kB`), Playwright **`70 passed (3.2m)`** / `0` skipped |
| [`postgres-redis-worker`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47872213818/job/146814421380) | **`success`** | `postgres:16` + `redis:7`, `db:deploy` applied `0001_init`–`0005_versioned_terms`, required real PG/Redis suite `1 passed (1)` file / **`16 passed (16)`** / `0` skipped (`TINDIOVAULT_REQUIRE_REDIS_TESTS=true`) |
| [`dependency-audit`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47872213818/job/146814421892) | **`success`** | `pnpm audit --audit-level high`: **`No known vulnerabilities found`** (zero dependency or schema changes vs `891adcb`) |
| [`staging-container-smoke`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47872213818/job/146814422061) | **`success`** | Docker `29.4.2`, Compose `v5.1.3`; `tindiovault-p06-staging-web:latest` (`04e8a1639f16`, `sha256:04e8a1639f160002ea66e5f81bf1933e6a26479ece223da4cacf496b0caaba0`) & `tindiovault-p06-worker:local` (`c41142405757`, `sha256:c411424057577b5f79481118522576609fb8c26e77836551f1941a147d3d1322`); **`WEB_STATIC_SCAN_OK`**; `docker history` clean; failed-init gate verified; **`P06_CONTAINER_SMOKE_OK`**; recreated `web` with [compose.p07-test.yml](../../compose.p07-test.yml) -> **`P07_HOSTED_ACCESS_SMOKE_OK`** (`User` count for outsider `9900112244` verified `0`); disposable cleanup completed |

**Combined Automated Tests:** **`64 + 16 + 70 = 150 passed`**, `0` failed, `0` skipped (all `146` P06 baseline tests preserved + `+3` in [p06-staging-quota.test.ts](../../tests/unit/p06-staging-quota.test.ts) + `+1` hosted bot isolation & payment-denial test in [bot-payments.integration.test.ts](../../tests/integration/bot-payments.integration.test.ts)).

### Local Host Verification Summary (Windows)
- `pnpm build:packages`, `pnpm lint` (`0` errors), `pnpm typecheck` (`5/5` Done), `pnpm build` (`35/35` routes, `Middleware 34.1 kB`): **PASS**.
- Ordinary Vitest: **`8 passed (8)` files, `64 passed (64)`, `0` skipped**; real PG 16 + Redis 7 Vitest: **`1 passed (1)` file, `16 passed (16)`, `0` skipped**; Playwright: **`70 passed (3.3m)`, `0` skipped**; `pnpm audit --audit-level high`: **`No known vulnerabilities found`**.
- Local standalone Docker smoke (`compose.staging.yml` + `compose.p07-test.yml`): **`P06_CONTAINER_SMOKE_OK`** + **`P07_HOSTED_ACCESS_SMOKE_OK`**, `TRACKED_NON_TEST_SECRET_MATCHES=0`, `LEFT_P06_P07_CONTAINERS=0`, zero schema/dependency diff vs `891adcb`.

---

## 2. Implemented P07 Access & Integrity Controls

- **Explicit Hosted-Test Env Guard ([env.ts](../../packages/core/src/config/env.ts), [.env.example](../../.env.example)):**
  - Added `TINDIOVAULT_HOSTED_TEST` (`false` default) and `STAGING_TESTER_TELEGRAM_IDS` (`""` default), plus `isHostedTester(telegramId, env)`.
  - When `TINDIOVAULT_HOSTED_TEST=true`, `parseEnv` requires `TINDIOVAULT_MOCK_STAGING=true`, `BOT_MODE=webhook`, `DATABASE_URL` pathname `=== "/tindiovault_staging"`, empty `ADMIN_TELEGRAM_CHAT_IDS`, 1–20 unique numeric positive Telegram IDs, and `TELEGRAM_WEBHOOK_SECRET` matching `/^[A-Za-z0-9_-]{32,256}$/` (all live switches off, zero supplier credentials, zero dev bypasses).
- **Web Admin Lockout, `noindex` & Tester Allowlist ([middleware.ts](../../apps/web/src/middleware.ts), [server-auth.ts](../../apps/web/src/lib/server-auth.ts), [page.tsx](../../apps/web/src/app/page.tsx), [admin/page.tsx](../../apps/web/src/app/admin/page.tsx), [login](../../apps/web/src/app/api/admin/auth/login/route.ts), [logout](../../apps/web/src/app/api/admin/auth/logout/route.ts)):**
  - `apps/web/src/middleware.ts` enforces HTTP `404` (`Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow`) across `/admin/:path*` and `/api/admin/:path*` and sets `X-Robots-Tag: noindex, nofollow` on `/` and `/miniapp/:path*`, while passing normal non-hosted routes cleanly unchanged when `TINDIOVAULT_HOSTED_TEST !== "true"`.
  - Audited all admin routes under `apps/web/src/app/api/admin/**` and `apps/web/src/app/admin/**`: every data/mutation route enforces `requireAdminSession` (which reads `getAdminSessionFromRequest` -> returns `null` when `TINDIOVAULT_HOSTED_TEST=true`), `/admin` calls `notFound()`, and `POST /api/admin/auth/login` & `/api/admin/auth/logout` short-circuit to `404` before DB lookup or cookie issuance.
  - `requireMiniAppUser` checks `isHostedTester(verified.telegramId, env)` immediately after HMAC validation and **before** `upsertTelegramUser` (returning `403 STAGING_ACCESS_DENIED` and creating `0` outsider `User` rows).
  - Public `/` shows minimal invite-only notice without any `/admin` link when `TINDIOVAULT_HOSTED_TEST=true`.
- **Native Bot Tester Allowlist & Webhook Init Recovery ([bot.ts](../../apps/bot/src/bot.ts), [webhook/route.ts](../../apps/web/src/app/api/telegram/webhook/route.ts)):**
  - `createTelegramBot()` inserts a top-level middleware right after `bot.catch(...)`: in `TINDIOVAULT_HOSTED_TEST` mode, denies every `pre_checkout_query` (`"Payments are disabled in this test store."`), logs only a sanitized incident without payment recording/refunds/fulfillment on unexpected `successful_payment`, rejects bots, group chats, and non-allowlisted users before user/order creation (answering outsider callbacks only with `"Private test store"` alert), and allows private chats from allowlisted testers cleanly.
  - Hardened `/api/telegram/webhook` cold-start init: clears `cachedWebhookBot`/`cachedWebhookInit` cleanly on `.init()` rejection so subsequent updates retry rather than pinning a failed promise, and captures local `bot` and `ready` references across `await`.
- **Owner-Only Test Bot Utility & Standalone Container Smoke ([p07-test-bot.mjs](../../scripts/p07-test-bot.mjs), [compose.p07-test.yml](../../compose.p07-test.yml), [p07-hosted-smoke.mjs](../../scripts/p07-hosted-smoke.mjs), [ci.yml](../../.github/workflows/ci.yml)):**
  - `scripts/p07-test-bot.mjs` supports `discover`, `configure`, `inspect`, `remove` with explicit `P07_TEST_BOT_CONFIRMED=true` + `.up.railway.app` HTTPS origin validation and suppressed error output (`NOT_RUN` against real bots by agent).
  - Standalone smoke verifies canonical `/admin` / `/admin/login` / `?_rsc=` / `/api/admin/*` `404`s, trailing-slash redirect targets resolving to `404` without `set-cookie`, percent-encoded `/%61dmin` / `/api/%61dmin/overview` `404`s, POST mutation `404`s, `noindex` headers, outsider `403` (`0` DB `User` rows), allowlisted `200` with `livePaymentsEnabled: false` & `canDevSimulatePayment: false`, `dev-simulate` `403`, and unauthenticated webhook `401`.

---

## 3. Deviations From Draft Pack

1. **In-container execution path in [p07-hosted-smoke.mjs](../../scripts/p07-hosted-smoke.mjs):** Because [compose.staging.yml](../../compose.staging.yml) attaches services exclusively to `networks.default.internal: true` (preventing host `127.0.0.1:3300` port binding in Docker Compose while isolating containers from external internet access), `scripts/p07-hosted-smoke.mjs` probes `127.0.0.1:3300` first and falls back automatically to `docker compose ... exec -T web node -` against `http://127.0.0.1:3000` (feeding the check script via `stdin` so fixture tokens never appear in process arguments).
2. **Trailing-slash & percent-encoded path checks + admin logout/page defense-in-depth:** Standalone Next.js 15 returns `308 -> /admin` (trailing-slash normalization) on `/admin/` and `/admin/login/` before Edge middleware executes; [p07-hosted-smoke.mjs](../../scripts/p07-hosted-smoke.mjs) explicitly verifies both `308`/`404` without `set-cookie` on manual redirect AND final `404` after redirect, plus `?_rsc=`, percent-encoded paths, and `POST` admin mutation routes. Added defense-in-depth `404` / `notFound()` in [logout/route.ts](../../apps/web/src/app/api/admin/auth/logout/route.ts) and [admin/page.tsx](../../apps/web/src/app/admin/page.tsx).
3. **Expanded P07 test assertions:** Added non-hosted middleware preservation check, `scripts/p07-test-bot.mjs` blocked CLI test, `Mock` `@tindiovault/bot` webhook init-retry recovery test in [p06-staging-quota.test.ts](../../tests/unit/p06-staging-quota.test.ts), and outsider callback, group-chat block, pre-existing-order `pre_checkout_query` non-claim, and sanitized `successful_payment` incident logging assertions in [bot-payments.integration.test.ts](../../tests/integration/bot-payments.integration.test.ts).

---

## 4. Gate B — Hosted Staging & Physical Device Matrix (2026-12-08 closure)

The owner deployed and checked private mock staging. The eventual official Telegram bot was retained for invite-only tests, with its webhook registered and identity verified. The earlier `NOT_DEPLOYED` / `NOT_RUN` matrix represented the engineering handoff before owner execution; it is superseded by this dated evidence. The owner has not supplied a complete versioned physical-device matrix.

| Surface / Device | Result | Evidence / Limitation |
|---|---|---|
| Hosted Railway Web + Worker | **PASS — private mock staging** | Tested commit in deployment metadata; build, startup, health and service status verified; earlier failures retained above |
| Desktop Telegram | **PASS — tested scope** | Owner screenshots on original P07 version and owner-reported hotfix retest; OS and client versions unspecified |
| Mobile Telegram (OS unspecified) | **OWNER_REPORTED_PASS — tested scope** | Owner confirmed cross-device identity and cart persistence and reported hotfix working; screenshots unavailable |
| Android separately | **NOT DOCUMENTED** | No separate device/version evidence |
| iOS separately | **NOT DOCUMENTED** | No separate device/version evidence |

Deferred device coverage includes theme, safe area, keyboard and network recovery checks, shared order synchronization, and any unrecorded device cases. General owner confirmations do not independently prove each case.

---

## 5. Remaining Launch Blockers & Rollback Policy

- **Remaining blockers before public commercial launch:**
  1. Android/iOS-specific versioned evidence and deferred theme, safe-area, keyboard, network-recovery and shared-order checks; confirm bot settings and owner-controlled support contact. Remove the webhook if private staging stops.
  2. P05 unresolved Stock Lara written contract guarantees and owner credential re-rotation (`P05_SUPPLIER_CONTRACT_MATRIX.md`).
  3. P08 admin hardening, shared Redis rate limiting before enabling an HTTP admin surface, PostgreSQL backup/restore and `DELIVERY_ENCRYPTION_KEY` recovery drills, observability and branch protection across all four CI jobs.
  4. P09 owner legal review of Terms and explicit launch authorization. No live checkout or fulfillment is authorized in staging.
- **Rollback Policy:** If any Gate B defect or unexpected update occurs, run `node --env-file=... scripts/p07-test-bot.mjs remove` to delete the test bot webhook immediately, remove the public domain / stop staging services while retaining staging DB/logs without secrets for investigation, revert strictly on `production/07-telegram-device-testing`, and never deploy pre-P07 code to public staging.
