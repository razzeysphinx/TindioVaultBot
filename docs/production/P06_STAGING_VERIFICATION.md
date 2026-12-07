# Production P06 Staging Infrastructure, Shared Supplier Quota & Deployment Rehearsal — TindioVault

- **Branch:** `production/06-staging-infrastructure`
- **Baseline:** `4b30d4c6becb8bb197dc1de85f339a707a74abc5` (`4b30d4c`, `production/05-stock-lara-verification`)
- **Code & Test Commits:** `ec0cb71` (core shared Redis quota & `TINDIOVAULT_MOCK_STAGING` gates), `f0e2530` (Dockerfiles, `.dockerignore`, `compose.staging.yml`, init/smoke scripts, CI smoke job), `07d2d72` (P06 unit + Redis regression tests)
- **Hosted Deployment Status:** **`NOT_DEPLOYED`** — All container builds, migrations, seeds, outage/recovery tests, and safety checks ran strictly in disposable local Docker (`29.10.1` / Compose `v5.8.1`) and isolated GitHub Actions CI (`29.4.2` / Compose `v5.1.3`). Zero paid hosting provisioned, zero public ingress opened, zero production DB mutations, and zero real Telegram or Stock Lara requests executed.
- **Overall Live Commerce Status:** **`BLOCKED / NOT_READY FOR LIVE`** (`ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `ENABLE_TELEGRAM_LEDGER_READS=false`, `SUPPLIER_ADAPTER_MODE=mock`, `SUPPLIER_API_DOCS_VERIFIED=false`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED=false`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false`).

---

## 1. CI Verification Evidence (`07d2d72` — All 4 Jobs Green)

Code and test commit `07d2d7296a1ca00ac5fe91b7a9e8a21737025cce` passed **[CI Run 47860071995](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47860071995)** cleanly with all four required jobs succeeding and `0` skipped tests:

| Job | Result | Verified Scope & Output |
|---|---|---|
| [`verify`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47860071995/job/146771468286) | **`success`** | `pnpm install --frozen-lockfile`, `pnpm build:packages`, `pnpm lint` (`0` errors), `pnpm typecheck`, ordinary Vitest `8 passed (8)` files / **`60 passed (60)`** / `0` skipped, `pnpm build` (`Generating static pages (35/35)`), Playwright **`70 passed`** (`3.7m`) / `0` skipped |
| [`postgres-redis-worker`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47860071995/job/146771468963) | **`success`** | `postgres:16` + `redis:7`, `db:deploy` applied `0001_init`–`0005_versioned_terms` (`All migrations have been successfully applied`), required real PG/Redis suite `1 passed (1)` file / **`16 passed (16)`** / `0` skipped (`TINDIOVAULT_REQUIRE_REDIS_TESTS=true`) |
| [`dependency-audit`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47860071995/job/146771468857) | **`success`** | `pnpm audit --audit-level high`: **`No known vulnerabilities found`** (includes `ioredis@^5.8.0` / `5.11.1` added to `@tindiovault/core`) |
| [`staging-container-smoke`](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47860071995/job/146771468853) | **`success`** | Docker `29.4.2`, Compose `v5.1.3`, `.gitignore:10` confirmed on `.env.p06-smoke`; `tindiovault-p06-staging-web:latest` (`8f1b426e3f00`, `sha256:8f1b426e3f002cbda7aa070d8503da8b6f7e4aea51267fafe05906b8a158cbff`) & `tindiovault-p06-worker:local` (`7b05e46567c8`, `sha256:7b05e46567c8ff6e4a80cca1c8279d2e853ef8b2742502969905a16441e315c5`); **`WEB_STATIC_SCAN_OK`**; `docker history` secret scan clean; failed-init gate blocked `web`/`worker`; healthy startup after init migrations & seed; **`P06_CONTAINER_SMOKE_OK`**; full disposable cleanup (`down -v --remove-orphans` + `rm -f .env.p06-smoke`) |

**Combined Automated Tests:** **`60 + 16 + 70 = 146 passed`**, `0` failed, `0` skipped (preserving all `139` P05 baseline tests + `+4` unit tests in [p06-staging-quota.test.ts](../../tests/unit/p06-staging-quota.test.ts) + `+3` real Redis tests in [bullmq-redis.integration.test.ts](../../tests/integration/bullmq-redis.integration.test.ts)).

---

## 2. Local Verification Summary

Executed on the Windows development host against local Docker `29.10.1` / Compose `v5.8.1` and local Docker PostgreSQL 16 + Redis 7 containers cleanly before push:

- `pnpm build:packages`, `pnpm lint` (`0` errors), `pnpm typecheck` (`5/5` targets Done), `pnpm build` (`35/35` routes): **PASS**.
- Ordinary Vitest (`--exclude tests/integration/bullmq-redis.integration.test.ts`): **`8 passed (8)` files, `60 passed (60)`, `0` skipped**.
- Real PG 16 + Redis 7 Vitest (`TINDIOVAULT_REQUIRE_REDIS_TESTS=true`): **`1 passed (1)` file, `16 passed (16)`, `0` skipped**.
- Playwright browser regression (`PLAYWRIGHT_HTML_OPEN=never pnpm test:e2e '--reporter=line,html'`): **`70 passed (3.5m)`, `0` skipped**.
- `pnpm audit --audit-level high`: **`No known vulnerabilities found`**.
- Local Docker smoke rehearsal (`compose.staging.yml`): built `tindiovault-p06-staging-web:latest` (`b68ecdf51ad7`, `sha256:b68ecdf51ad721c62c8f2f49da5aa86606e4a61b373ab608850c2b262a0a500a`) and `tindiovault-p06-worker:local` (`161042c6f40f`, `sha256:161042c6f40f87255295b495817c8d42d66a78aa2912a0767de9763d0b2ace14`); `WEB_STATIC_SCAN_OK`; `docker history` clean (`0` secret env matches); failed-init test `tindiovault-p06-failgate` exited `1` with only `[postgres redis]` running (blocking `web` and `worker` via `service_completed_successfully`); full smoke passed **`P06_CONTAINER_SMOKE_OK`**.
- Non-test tracked secret scan (`TRACKED_NON_TEST_SECRET_MATCHES=0`) and Prisma schema/migration diff vs `4b30d4c` (`0` lines changed): **PASS**.

---

## 3. Security, Quota, Health & Container Verification Details

### A. Distributed Shared Supplier Quota ([distributed-quota.ts](../../packages/core/src/supplier/distributed-quota.ts), [factory.ts](../../packages/core/src/supplier/factory.ts))
- **Atomic Redis `TIME` + `ZSET` rolling window (`61_000` ms):** Enforces `cap = Math.max(1, Math.min(27, Math.floor(rps * 60)))` per SHA-256 fingerprint (`tindiovault:supplier:rolling:v1:<sha256(apiKey)>`). Two independent `ioredis` connections sharing one key converged on exactly `27` admissions and `33` denials across `60` concurrent `0.45` rps attempts (`6` of `8` at `0.1` rps), isolated separate API keys, expired `> 61s` entries deterministically without wall-clock minute boundary bursts, and kept raw API keys out of all Redis keys.
- **Dedicated bounded Redis client:** Uses `lazyConnect: true`, `connectTimeout: 2000`, `commandTimeout: 2000`, `enableReadyCheck: false`, `enableOfflineQueue: false`, `maxRetriesPerRequest: 0`, `autoResendUnfulfilledCommands: false`, `retryStrategy: () => null`, and a `2500` ms connect deadline. Outage errors sanitize URLs, passwords, and API keys cleanly.
- **No HTTP per-process fallback & runtime factory audit:** Removed `setSupplierRateLimitAcquirer` and worker `enableDistributedSupplierRateLimit()`. Static scan across `apps/bot/src`, `apps/web/src`, and `apps/worker/src` verifies zero direct `StockLaraAdapter`/`HttpStockLaraAdapter` constructors and zero runtime calls to legacy `acquireDistributedRateLimit` (legacy helper kept only in [locks.ts](../../apps/worker/src/locks.ts)). When Redis is unreachable, `createSupplierAdapter()` in live `http` mode sends **`0` upstream HTTP requests** (`authenticate()` returns `ok: false`, reads throw `Shared supplier quota unavailable`, `createOrder()` returns `DEFINITIVE_FAILURE` `PRE_PURCHASE_READ_FAILED` with zero `POST` calls).
- **Explicit operational assumptions:** Quota admission is conservative pacing, not proof of upstream rate guarantees or receipt; HTTP timeouts may still consume a rolling slot; Redis must run non-evicting (`--maxmemory-policy noeviction`) with persistence (`--appendonly yes`), and Redis failover/state loss requires a mandatory `61s` cooldown before live supplier calls.

### B. Explicit Mock Staging Env, Health & Container Stack
- **`TINDIOVAULT_MOCK_STAGING` ([env.ts](../../packages/core/src/config/env.ts), [.env.example](../../.env.example)):** Disabled by default (`false`). When enabled (`true`), `parseEnv` requires explicit `DATABASE_URL` and `REDIS_URL`, `NODE_ENV=production`, `QUEUE_MODE=bullmq`, `SUPPLIER_ADAPTER_MODE=mock`, `ALLOW_DEV_INITDATA_BYPASS=false`, all live gates `false`, strong non-default secrets/bot token, HTTPS public URLs, and empty trimmed supplier credential fields.
- **Readiness & Outage Recovery ([health/route.ts](../../apps/web/src/app/api/health/route.ts)):** Executes `SELECT 1` on PostgreSQL followed by `pingSharedQuotaRedis(env.REDIS_URL)` when `QUEUE_MODE=bullmq` (preserving `inline` dev behavior). In containerized production staging, stopping `redis` caused `GET /api/health` to fail closed with **`HTTP 503`** (`ok: false`, `no-store`) and recover cleanly to **`HTTP 200`** (`['ok','service','timestamp']`) upon restart; stopping and restarting `postgres` exhibited the identical **`503 -> 200`** readiness transition.
- **Disposable Init, Migrations, Seed & Dev Bypass Lockout ([p06-staging-init.mjs](../../scripts/p06-staging-init.mjs), [compose.staging.yml](../../compose.staging.yml), [p06-smoke.mjs](../../scripts/p06-smoke.mjs)):**
  - `init` checks `P06_INIT_APPROVED === "true"`, `/tindiovault_staging` pathname, Redis connectivity, `current_database() === "tindiovault_staging"`, and SQL pre-migration safety (`_prisma_migrations`, app tables, zero non-mock products/payments/live toggles) before invoking `prisma migrate deploy` and `seedDatabase(prisma, { includeDemoProducts: true })`. Refuses non-staging DBs and foreign tables without running `db push` or resets.
  - Smoke script verified `POST /api/miniapp/dev-session` -> `403`, unauthenticated `/api/miniapp/checkout/dev-simulate` -> `401`, forged `x-dev-telegram-id` -> `401`, valid HMAC-signed `initData` on `/api/miniapp/checkout/dev-simulate` -> **`403 DEV_SIM_DISABLED`**, SSR `/` -> `200`, `WorkerHeartbeat` (`worker-primary`) freshness, `mock` catalog persistence across `worker` restart + heartbeat advancement, and idempotent second `init` execution.
  - Docker network is marked `internal: true` with no exposed PG/Redis ports and disposable hex fixture env deleted cleanly in `always()` cleanup.

---

## 4. Deviations From Draft Pack

1. **Pre-migration SQL identity & schema guard in [p06-staging-init.mjs](../../scripts/p06-staging-init.mjs):** Exported `inspectExistingStagingDatabase(client, expectedDbName)` (and `runStagingInit()` behind an entrypoint guard) so target DB identity (`SELECT current_database()`), existing `_prisma_migrations`/app table membership, and zero non-mock row checks run **before** `prisma migrate deploy`, preventing migration attempts on foreign databases. PGlite unit coverage seeds a minimal `_prisma_migrations` table alongside `pg.applyMigrations()` cleanly.
2. **No `apps/web/public` copy in [Dockerfile.web](../../Dockerfile.web):** Inspected repository (`apps/web/public` does not exist), so no copy layer for a nonexistent directory was added.
3. **Signed vs. unauthenticated `dev-simulate` smoke assertion in [p06-smoke.mjs](../../scripts/p06-smoke.mjs):** Because `/api/miniapp/checkout/dev-simulate` calls `requireMiniAppUser(req)` before checking `NODE_ENV === "production"`, unauthenticated requests return `401` rather than `403`. Smoke testing verifies BOTH unauthenticated `401` AND a valid HMAC-signed `initData` request (using the container's runtime fake `BOT_TOKEN`) returning `403 DEV_SIM_DISABLED` without weakening the assertion or leaking env values to host CLI arguments.
4. **Expanded smoke & CI checks:** Added `tindiovault-p06-failgate` (proving init failure blocks `web` and `worker` startup via `service_completed_successfully`), Redis `503 -> 200` and PostgreSQL `503 -> 200` recovery probes, worker restart heartbeat verification, idempotent re-init check, image digest logging, `WEB_STATIC_SCAN_OK`, and `docker history` scanning directly into CI job `staging-container-smoke`.
5. **Whitespace credential trim & PGlite unit import:** `env.ts` trims supplier credential strings before evaluating `TINDIOVAULT_MOCK_STAGING`; `p06-staging-quota.test.ts` uses an explicit closed client `{ eval: reject }` interface mock in workspace-isolated Vitest while `bullmq-redis.integration.test.ts` tests a real disconnected `ioredis` duplicate client cleanly.

---

## 5. Hosted Staging Plan & Remaining Launch Blockers

### Hosted Staging Plan (Requires Owner Approval — Currently `NOT_DEPLOYED`)
- Separate isolated cloud environment (e.g., Railway or equivalent owner-approved provider) with private managed PostgreSQL 16 (`tindiovault_staging`, finite connect/pool timeouts) and private durable Redis 7 (`noeviction`, persistence enabled), plus separate production-strength secrets and separate `Dockerfile.web` / `Dockerfile.worker` service configs (do **not** reuse root `railway.json` which points to `Dockerfile.bot`).
- Run one-off private pre-deploy/init job with worker image (`node scripts/p06-staging-init.mjs`, `P06_INIT_APPROVED="true"`) before routing traffic; pass public HTTPS `NEXT_PUBLIC_APP_URL` / `NEXT_PUBLIC_MINIAPP_URL` as Docker build args only after staging hostname allocation; keep `TINDIOVAULT_MOCK_STAGING=true`, all live gates `false`, no supplier credentials, and **restrict web/admin edge access** until P08 distributed admin throttling ships.

### Remaining Launch Blockers
1. **P05 External Supplier & Credential Hygiene (Critical):** Owner re-rotation of any exposed supplier credentials (keep original docs out of repo); written provider verification / controlled sandbox proof of open items in [P05_SUPPLIER_CONTRACT_MATRIX.md](./P05_SUPPLIER_CONTRACT_MATRIX.md) (historical pre-probe `NOT_RUN` sections in [P05_SUPPLIER_VERIFICATION.md](./P05_SUPPLIER_VERIFICATION.md) are superseded by that report's `Final contract alignment — 2026-12-07` header and final contract matrix).
2. **P06 Operational Hosting Approval:** Owner approval for staging infrastructure/budget and execution of real HTTPS hosted smoke (TLS cookies, zero redirect loops, edge auth gate, real device screenshots).
3. **P07 Real Telegram Device & Test Bot Verification:** Distinct test bot token in isolated `webhook` OR `polling` mode (never both), real Android, iOS, and Desktop WebView safe-area/keyboard/back-button/payment rehearsal.
4. **P08 Reliability, Distributed Admin Throttling & DR:** Replace in-process `defaultRateLimiter` on `/api/admin/auth/login` and admin mutation routes with shared Redis rate limiting before any public admin access; verify PostgreSQL backup/restore + `DELIVERY_ENCRYPTION_KEY` recovery drills; enable alerts on 61s Redis quota resets/outages; configure GitHub branch protection requiring all four CI jobs (`verify`, `postgres-redis-worker`, `dependency-audit`, `staging-container-smoke`).
5. **P09 Final Go-Live Authorization:** Explicit owner legal review of Terms and formal go/no-go sign-off before enabling live payments or live supplier mode.

---

## 6. Failure Handling & Rollback Policy

- If mock staging verification fails: stop web/worker services immediately, preserve the isolated staging database volume for inspection (unless disposing an explicitly ephemeral smoke fixture), keep `ENABLE_LIVE_PAYMENTS=false` and `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, and revert/fix strictly on `production/06-staging-infrastructure` without downgrading schema or touching production state.
