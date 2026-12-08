# Production P07 Private Telegram Beta Controls & Device Verification — TindioVault

## P07D cart device finding — 2026-12-08

The owner reported that shared cart data, customer identity and database persistence worked across Telegram mobile and desktop. Device versions and a separate iOS/Android breakdown were not supplied, so the device matrix below is not independently marked complete. The owner also observed that every quantity adjustment inserted a green `Cart updated` banner above the cart, moving the layout, and that quantity was a non-editable span. This hotfix removes routine success banners, adds an accessible direct quantity editor with server-confirmed updates, keeps cart errors out of the layout flow, and prevents an older store refresh from replacing a confirmed cart mutation. Live payments and supplier purchases stay disabled; no deployment or physical-device rerun was performed by the engineering agent.

## Railway Worker Dockerfile hotfix evidence — 2026-12-08

The owner reported a Railway staging deployment attempt after the engineering verification below. Railway's Worker service was configured for `Dockerfile.worker`, but the build log showed `Dockerfile.bot` and runtime preflight failed at `P07_PREFLIGHT_FAILED stage=FILES`. Root `railway.json` selected the Bot Dockerfile and overrode the service setting. The root file is renamed to `railway.bot.json`; Railway services must explicitly select their own Dockerfile paths. CI now rejects root `railway.json`/`railway.toml`, checks Bot/Worker mappings and checks `/app/scripts/p06-staging-init.mjs` inside the built Worker image. This owner-reported attempt supersedes the earlier claim below that no Railway deployment was attempted; it does not establish a successful hosted rollout or physical-device verification. No Railway deployment, credential change, purchase or Telegram ledger access was performed by this hotfix.

- **Branch:** `production/07-telegram-device-testing`
- **Baseline:** `891adcb83689a144974db038d867caed55d521e5` (`891adcb`, `production/06-staging-infrastructure`)
- **Code & Test Commits:** `f56d6e7` (hosted-test env guards, Mini App & admin lockout, Next middleware, bot allowlist & webhook init recovery), `56117a2` (owner test-bot setup CLI, hosted smoke overlay/script, CI step), `bef7706` (unit, middleware, webhook retry & bot allowlist integration tests)
- **Gate Status Disclosure:**
  - **Gate A (Engineering & Container Access Controls):** **Complete & CI-verified** (`bef7706`).
  - **Gate B (Hosted Deployment & Physical Device Verification):** **`NOT_DEPLOYED` / `NOT_RUN`** — No Railway project or database provisioned, no subscriptions/billing initiated, no real Telegram bot created or webhook registered, and zero physical Android/iOS/Desktop Telegram client tests run by the engineering agent.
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

## 4. Gate B — Hosted Staging & Physical Device Matrix (`NOT_DEPLOYED` / `NOT_RUN`)

Owner executes Railway deployment + `scripts/p07-test-bot.mjs` manually per Sections 6–8 of the P07 runbook **only after** verifying private billing limits, fresh `tindiovault_staging` DB, private Redis (`noeviction` + AOF), distinct test bot (`webhook` mode, `/setjoingroups` disabled, no payment provider), and verified allowlist IDs.

| Surface / Device | Tester Pseudonym | OS / Telegram Client Version | UTC Date | Branch / Commit SHA | Status | Evidence / Notes |
|---|---|---|---|---|---|---|
| Hosted Railway Web + Worker (`tindiovault_staging`) | Owner (Pending) | Railway Managed Containers | — | — | **`NOT_DEPLOYED`** | Zero cloud services created by engineering agent |
| Physical Android Telegram Client | Owner / Tester (Pending) | — | — | — | **`NOT_RUN`** | Pending Gate B owner execution |
| Physical iOS Telegram Client | Owner / Tester (Pending) | — | — | — | **`NOT_RUN`** | Pending Gate B owner execution |
| Desktop Telegram Client | Owner / Tester (Pending) | — | — | — | **`NOT_RUN`** | Pending Gate B owner execution |

---

## 5. Remaining Launch Blockers & Rollback Policy

- **Remaining Blockers Prior to P08 / Production:**
  1. Owner execution of Gate B (Railway staging provisioning, test bot `discover` / `configure` / `inspect`, public health & negative auth verification, Android/iOS/Desktop WebView checks, cross-device shared cart/order check, and final webhook cleanup if stopping staging).
  2. P05 unresolved Stock Lara written contract guarantees + owner credential re-rotation (`P05_SUPPLIER_CONTRACT_MATRIX.md`).
  3. P08 distributed shared Redis rate limiting across admin/login endpoints before any HTTP admin surface is enabled, PostgreSQL backup/restore & `DELIVERY_ENCRYPTION_KEY` recovery drills, Redis 61s quota outage alerting, and branch protection across all 4 CI jobs.
  4. P09 owner legal review of Terms and final go/no-go live approval.
- **Rollback Policy:** If any Gate B defect or unexpected update occurs, run `node --env-file=... scripts/p07-test-bot.mjs remove` to delete the test bot webhook immediately, remove the public domain / stop staging services while retaining staging DB/logs without secrets for investigation, revert strictly on `production/07-telegram-device-testing`, and never deploy pre-P07 code to public staging.
