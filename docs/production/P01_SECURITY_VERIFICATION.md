# Production P01 Security Verification — TindioVault

- **Branch:** `production/01-security-hardening`
- **Baseline:** `f7d43902fb8601ae801f16056922a3625cdff895` (`f7d4390`, `uiux/09-release-verification`)
- **Verified code & dependency commits:**
  - `70c1fcb2f2a6393aa92609e40ed0c77f79a6890e` (`70c1fcb`): API payload minimization, secret redaction, enum validation, permission-before-lookup ordering, streaming `readBoundedText`/`readBoundedJson` (`413`/`400`), early `dev-simulate` `403`, operator self-lockout / last-`SUPER_ADMIN` protection, cookie flags/`no-store`, and `tests/e2e/production-hardening.e2e.spec.ts`
  - `3aeb8ed75dccb6786390371780784c1c9f023592` (`3aeb8ed`): `pnpm` overrides (`postcss@8.5.34`, `@prisma/config>effect@3.22.1`, `@prisma/config>deepmerge-ts@8.0.0`), direct `zod@^4.6.6` migration, and `tests/unit/zod-v4-schemas.test.ts`
  - `207ad02ef959eb51a8dcfadf8066502bd37ddbc3` (`207ad02`): Consistent `Cache-Control: private, no-store` / `no-store` enforcement on `apps/web/src/app/api/health/route.ts`, `apps/web/src/app/api/miniapp/products/route.ts`, and `apps/web/src/app/api/miniapp/products/[id]/route.ts`
  - `89900ce8c2d5ab59f4cd899e59c05c6560e8c157` (`89900ce`): Three-job P01 GitHub Actions CI enforcement & initial verification report
- **Safety posture:** `ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `SUPPLIER_ADAPTER_MODE=mock`, `SUPPLIER_API_DOCS_VERIFIED=false`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED=false`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false` (live commerce disabled and blocked).
- **Verified CI Run ([Run 47758118028](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47758118028) on `89900ce`):**
  - `verify` ([Job 146426017223](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47758118028/job/146426017223)) — **`success`** (`lint` 0, `typecheck` 5/5 Done, Vitest `5/5` files / `36/36` passed / `0` skipped in `4.18s`, `pnpm build` Done, Playwright `65/65` passed / `0` skipped in `2.5m`)
  - `postgres-redis-worker` ([Job 146426017026](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47758118028/job/146426017026)) — **`success`** (`postgres:16` + `redis:7` service containers, `db:deploy` applied `0001_init` & `0002_stock_lara_phase2`, Vitest `bullmq-redis.integration.test.ts` `1/1` file / `2/2` passed / `0` skipped in `1.18s` with `TINDIOVAULT_REQUIRE_REDIS_TESTS=true`)
  - `dependency-audit` ([Job 146426016771](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47758118028/job/146426016771)) — **`success`** (`pnpm audit --audit-level high`: `No known vulnerabilities found`)

---

## 1. Dependency Security Inventory, Resolution & Compatibility

### Pre-remediation baseline vs post-remediation audit

- **Pre-remediation baseline (`f7d4390`, captured via `pnpm audit --json` & `--prod --json`):**
  - Full workspace (`426` dependencies): **`0` critical, `5` high, `2` moderate, `0` low, `0` info**
  - Production dependencies (`164` dependencies): **`0` critical, `5` high, `2` moderate, `0` low, `0` info**
- **Post-remediation (`3aeb8ed` & `207ad02`):**
  - `pnpm audit --audit-level high`: exit `0` (`No known vulnerabilities found`)
  - `pnpm audit --json` (`425` dependencies): `{"info":0,"low":0,"moderate":0,"high":0,"critical":0}`
  - `pnpm audit --prod --json` (`164` dependencies): `{"info":0,"low":0,"moderate":0,"high":0,"critical":0}`

| Advisory / GHSA / CVE | Severity | Package & vulnerable range | Installed path before | Patched / resolved version | Reachability | Action taken & verification |
|---|---|---|---|---|---|---|
| `1117015` / [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93) / `CVE-2026-41305` | Moderate | `postcss` `<8.5.10` | `apps__web>next@15.5.29>postcss@8.4.31` | `8.5.34` (`>=8.5.10`) | Next.js CSS build pipeline (`postcss@8.5.34` already locked for Tailwind/Vitest) | Scoped override `"postcss@<8.5.23": "8.5.34"`; verified `apps/web/node_modules/next/dist/compiled` contains only `postcss-*` plugins (no bundled `postcss` package); `pnpm -r why postcss` confirms 1 version (`8.5.34`). |
| `1124252` / [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q) / `CVE-2026-45623` | High | `postcss` `<=8.5.11` | `apps__web>next@15.5.29>postcss@8.4.31` | `8.5.34` (`>=8.5.12`) | Next.js CSS build pipeline | Resolved via `"postcss@<8.5.23": "8.5.34"`; Next.js & Tailwind builds verified (`pnpm build`). |
| `1130709` / [GHSA-fxqj-rqcc-2cmp](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp) / `CVE-2026-69153` | Moderate | `postcss` `<=8.5.22` | `apps__web>next@15.5.29>postcss@8.4.31` | `8.5.34` (`>=8.5.23`) | Next.js CSS build pipeline | Resolved via `"postcss@<8.5.23": "8.5.34"`. |
| `1139510` / [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849) / `CVE-2026-73646` | High | `postcss` `<=8.5.17` | `apps__web>next@15.5.29>postcss@8.4.31` | `8.5.34` (`>=8.5.18`) | Next.js CSS build pipeline | Resolved via `"postcss@<8.5.23": "8.5.34"`. |
| `1145093` / [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) / `CVE-2026-40345` | High | `deepmerge-ts` `<8.0.0` | `packages__db>prisma@6.19.3>@prisma/config>deepmerge-ts@7.1.5` (also via `@prisma/client` in prod dep graph) | `8.0.0` (`>=8.0.0`) | Prisma CLI / `@prisma/config` build/migration tooling | No higher `6.x` release (`prisma@6.19.3` is latest `6.x`); applied scoped override `"@prisma/config>deepmerge-ts": "8.0.0"`; runtime import + `prisma validate`, `prisma generate`, and `prisma migrate deploy` verified cleanly. |
| `1243066` / [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) / `CVE-2023-54404` | High | `zod` `<4.6.6` | `@tindiovault/core`, `@tindiovault/web` (`zod@3.25.76`) | `4.6.6` (`>=4.6.6`) | Runtime env, Telegram auth, webhook, supplier DTO, and HTTP input validation | Direct dependency upgrade in `packages/core/package.json` & `apps/web/package.json`; adapted `packages/core/src/config/env.ts` & `apps/web/src/app/api/supplier/webhook/route.ts` for Zod v4; added `tests/unit/zod-v4-schemas.test.ts`. |
| `1248071` / [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) / `CVE-2026-121707` | High | `effect` `<=3.22.0` | `packages__db>prisma@6.19.3>@prisma/config>effect@3.21.0` | `3.22.1` (`>=3.22.1`) | Prisma CLI / `@prisma/config` | Scoped same-major override `"@prisma/config>effect": "3.22.1"`; verified `@prisma/config` load + `prisma generate`/`validate`/`migrate deploy` + Docker builds. |

### Lockfile & compatibility notes

- Root `package.json` adds `"pnpm": { "overrides": { "postcss@<8.5.23": "8.5.34", "@prisma/config>effect": "3.22.1", "@prisma/config>deepmerge-ts": "8.0.0" } }`.
- Full root `pnpm install` updated `pnpm-lock.yaml` overrides, bumped direct `@tindiovault/core` & `@tindiovault/web` `zod` dependencies to `4.6.6`, eliminated duplicate `postcss@8.4.31` (total lockfile dependencies `426 -> 425`), and pinned single versions confirmed via `pnpm -r why postcss zod deepmerge-ts effect`.
- **Zod v4 migration fix (`packages/core/src/config/env.ts`):** In Zod v4, `.default("false")` before `.transform(...)` can short-circuit default evaluation to the raw string `"false"` when omitted. `booleanString` was rewritten to `z.enum(["true", "false"]).transform((value) => value === "true").default(false)`, alongside `{ error: ... }` syntax and `code: "custom"`, plus `z.record(z.string(), z.unknown()).optional()` in `apps/web/src/app/api/supplier/webhook/route.ts`. All assertions pass in `tests/unit/zod-v4-schemas.test.ts`.
- **Remaining advisories:** `0` high/critical, `0` moderate/low remaining as of this verification run (`pnpm audit --json` & `--prod --json` clean).

---

## 2. Verification Summary (Local Post-`207ad02` & Pre-Push)

| Check | Status | Result & evidence (verified after commit `207ad02`) |
|---|---|---|
| Lockfile consistency | PASS | `pnpm install --frozen-lockfile` (`Already up to date`, `pnpm v10.34.5`) |
| Package build, lint & types | PASS | `pnpm build:packages` Done; `pnpm lint` (`eslint packages apps tests`) `0` errors; `pnpm typecheck` (`5 of 6` TypeScript workspace targets Done) |
| Ordinary Vitest suite | PASS | `pnpm exec vitest run --exclude tests/integration/bullmq-redis.integration.test.ts`: `5 passed (5)` files (`36 passed (36)` tests, `0` skipped in `3.46s`, including `tests/unit/zod-v4-schemas.test.ts`) |
| Isolated PG 16 + Redis 7 worker Vitest | PASS | Disposable DB `tindiovault_p01_test` on Docker `postgres:16-alpine` + `redis:7-alpine`, `pnpm --filter @tindiovault/db db:deploy` applied `0001_init` & `0002_stock_lara_phase2`, `TINDIOVAULT_REQUIRE_REDIS_TESTS=true`: `1 passed (1)` file (`2 passed (2)` tests, `0` skipped in `1.60s`) |
| Playwright E2E regressions | PASS | `pnpm test:e2e`: `65 passed`, `0` skipped (`2.6m`), preserving all `62` Phase 09 baseline tests + `3` tests in `tests/e2e/production-hardening.e2e.spec.ts` |
| Combined automated tests | PASS | **`36 + 2 + 65 = 103 passed`, `0` failed, `0` skipped** (baseline `96` + `7` new tests) |
| Next.js production build | PASS | `pnpm build` built all packages + Next.js `15.5.29` (`33/33` pages) |
| Dependency audits | PASS | `pnpm audit --audit-level high` exit `0`; `pnpm audit --json` (`425` deps) & `--prod --json` (`164` deps) both `{info:0,low:0,moderate:0,high:0,critical:0}` |
| Production negative auth & perf gate | PASS | `NODE_ENV=production` `next start` with ephemeral secrets & `ALLOW_DEV_INITDATA_BYPASS=false` against `seedProductionBaseline`: `GET /api/health` returned `200` (`["ok","service","timestamp"]`); `POST /api/miniapp/dev-session` `403 FORBIDDEN`; forged `initData` & `x-dev-telegram-id` `401`; `dev-simulate` `401` (forged) / `403 DEV_SIM_DISABLED` (signed); revoked admin `307 -> /admin/login` and `401` API; authenticated admin `/api/health` confirmed `environment: "production"`, `livePaymentsReady: false`, `adapterMode: "mock"`; `/` `7` reqs `122.5 kB`, `/miniapp` `12` reqs `157.9 kB`. *(Transient `42P05` prepared statement error messages printed in stdout only under embedded `startEmbeddedPostgres()` single-socket reuse; real `postgres:16` showed zero query errors.)* |
| Docker container builds | PASS | `docker build` succeeded for `Dockerfile.bot`, `Dockerfile.worker`, and `Dockerfile.web` on `node:24-alpine` (temporary `tindiovault-p01-check:*` images removed after verification). |
| Secret & bundle scan | PASS | Tracked files (`git ls-files`), `20` commits git history, and built `.next/static/**/*.js` (`0` matches in client bundles; `.env.example`, `README.md`, and docs/tests hold synthetic placeholder fixtures only; owner rotation of previously shared supplier/staging secrets still required). |

---

## 3. Route-by-Route Authorization, Request Bounds & Response Matrix

All `apps/web/src/app/api/**` handlers now avoid unguarded `req.json()`/`req.text()` calls via streaming `readBoundedText` / `readBoundedJson` (`413 PAYLOAD_TOO_LARGE` even without `Content-Length`, `400 INVALID_JSON` on malformed bodies). Authenticated JSON success and `jsonError` responses consistently set `Cache-Control: private, no-store`.

| Route | Auth & required permission | Request bound | Response projection & redaction | Cache-Control |
|---|---|---|---|---|
| `GET /api/health` | Public minimal liveness; full telemetry requires active `AdminSession` | None (`GET`) | Public: `{ ok, service, timestamp }`; Admin: operational readiness + `workerHeartbeat` + `latestSync` | `no-store` (public), `private, no-store` (admin / `503`) |
| `POST /api/admin/auth/login` | Public + IP rate limit (`15/min`) | `readBoundedJson(..., 16 KB)`; email `.max(254)`, pw `min(6).max(128)` | `{ ok, admin: { id, email, name, role, permissions } }`; sets `httpOnly`, `sameSite: "lax"`, `secure: NODE_ENV==="production"` cookie | `private, no-store` |
| `POST /api/admin/auth/logout` | Clears `tv_admin_session` cookie | None | `{ ok: true }`; cookie flags match login (`maxAge: 0`) | `private, no-store` |
| `GET /api/admin/auth/me` | `AdminSession` (`dashboard:read`) + active DB check | None (`GET`) | `{ ok, admin: { id, email, name, role, permissions } }` | `private, no-store` |
| `GET /api/admin/overview` | `AdminSession` (`dashboard:read`) | Query `days` `1..365` | Analytics + projected `recentOrders` + `supplierHealth` (`lastError: null`) + `safetyPosture` | `private, no-store` |
| `GET /api/admin/orders` | `AdminSession` (`orders:read`) | Validates `OrderStatus` (`400 INVALID_ORDER_STATUS`) | Allowlisted `orders` + `duplicateReviews`; redacts `failureReason` & attempt `errorMessage` | `private, no-store` |
| `PATCH /api/admin/orders` | `AdminSession` (`orders:reconcile`) | `readBoundedJson(..., 16 KB)`; note `3..400` | `{ ok, order: { id, orderNumber, status, requiresManualReview, reviewedAt } }` | `private, no-store` |
| `POST /api/admin/orders/[id]/reconcile` | `AdminSession` (`orders:reconcile`) | None (path param) | Reconcile outcome DTO (mock only unless live flags confirmed) | `private, no-store` |
| `GET /api/admin/products` | `AdminSession` (`products:read`) | Filter params | Explicit catalog field selection (excludes raw supplier payload blobs) | `private, no-store` |
| `PATCH /api/admin/products/[id]` | Permission-before-lookup (`resale_auth:toggle`, `pricing:write`); uniform `403` on unauthorized roles | `readBoundedJson(..., 32 KB)`; rejects mixed auth+pricing, missing note (`<3` chars), or simultaneous auth+publish (`400`/`409`) | Projected `{ id, sku, sellingPriceXtr, resaleAuthorized, isActive, supplierStock, supplierStockUnlimited }`; redacts `authorizationNote` | `private, no-store` |
| `GET, POST /api/admin/categories` | `products:read` (`GET`), `products:write` (`POST`) | `readBoundedJson(..., 16 KB)` | Explicit category list / created record | `private, no-store` |
| `GET /api/admin/transactions` | `AdminSession` (`orders:read`) | `take: 100` | Projected `{ id, amountXtr, status, telegramPaymentChargeId, verifiedAt, order }` (excludes `rawPayloadJson`) | `private, no-store` |
| `GET /api/admin/refunds` | `AdminSession` (`refunds:read`) | `take: 100` | Projected `{ id, status, requestedXtr, reason, externalRefundError, createdAt, user, order }` (excludes `idempotencyKey`, `telegramChargeId`, `adminNote`) | `private, no-store` |
| `POST /api/admin/refunds/[id]/process` | `AdminSession` (`refunds:process`) | `readBoundedJson(..., 16 KB)` | Projected `{ id, status, requestedXtr, processedAt }` (excludes `telegramChargeId` & keys) | `private, no-store` |
| `GET, PATCH /api/admin/customers` | `customers:read` (`GET`), `customers:moderate` (`PATCH`) | `readBoundedJson(..., 16 KB)` | Summarized customer rows / minimal `{ id, telegramId, isBlocked, blockReason }` | `private, no-store` |
| `GET, POST /api/admin/support` | `support:read` (`GET`), `support:reply` (`POST`) | `readBoundedJson(..., 32 KB)` | Projected tickets & messages / projected `{ id, senderType, body, createdAt }` | `private, no-store` |
| `GET /api/admin/audit-logs` | `AdminSession` (`audit:read`) | `take: 150` | Projected `{ id, actorType, actorId, actorRole, action, targetType, targetId, createdAt }` (excludes `detailsJson` & `ipAddress`) | `private, no-store` |
| `GET, POST /api/admin/reports` | `AdminSession` (`reports:read`) | `days` `1..365`; `POST` `readBoundedJson(..., 8 KB)` | Aggregated analytics / CSV export / snapshot report | `private, no-store` |
| `GET, PATCH /api/admin/settings` | `dashboard:read` (`GET`), `settings:write` (`PATCH`) | `readBoundedJson(..., 32 KB)`; enforces `TERMS_VERSION_REQUIRED` (`409`) | Operational `BusinessSetting` & non-secret env gate flags | `private, no-store` |
| `GET, POST /api/admin/supplier` | `supplier:read` (`GET`), `supplier:sync` (`POST`) | `readBoundedJson(..., 16 KB)`; strict enum `safeParse` | `health` (`lastError: null`), `syncCursor` string, projected `syncLogs`, non-secret gate booleans | `private, no-store` |
| `GET, POST, PATCH /api/admin/users` | `AdminSession` (`admin_users:manage`) | `32 KB` (`POST`, pw `10..128`), `16 KB` (`PATCH`) | Projected admin operators (never `passwordHash`); `PATCH` blocks `409 SELF_MODIFICATION_BLOCKED` & `409 LAST_SUPER_ADMIN_REQUIRED` | `private, no-store` |
| `GET /api/miniapp/bootstrap` | `requireMiniAppUser` (Telegram HMAC `initData`, `isBlocked` check) | None (`GET`) | Customer summary, safe categories/catalog, cart | `private, no-store` |
| `POST /api/miniapp/dev-session` | Strictly non-prod (`NODE_ENV !== "production" && ALLOW_DEV_INITDATA_BYPASS`); else `403` | `readBoundedJson(..., 8 KB)` | Signed test `initData` in dev bypass mode only | `private, no-store` |
| `GET /api/miniapp/products` & `[id]` | `requireMiniAppUser` | Bounded `page`/`pageSize` (`<= 50`) | Authorized & active catalog DTOs only (`resaleAuthorized && isActive && !supplierDeleted`) | `private, no-store` |
| `GET, PUT, DELETE /api/miniapp/cart` | `requireMiniAppUser` | `readBoundedJson(..., 16 KB)` | Customer cart items | `private, no-store` |
| `POST /api/miniapp/checkout` | `requireMiniAppUser` + rate limit (`15/min`) + `termsVersion` check | `readBoundedJson(..., 32 KB)` | Minimized order summary (no internal supplier/profit metrics) | `private, no-store` |
| `POST /api/miniapp/checkout/dev-simulate` | `requireMiniAppUser` + early `403 DEV_SIM_DISABLED` outside non-prod `mock` mode | `readBoundedJson(..., 16 KB)` | Projected order DTO `{ id, orderNumber, status, source, totalXtr, createdAt, paidAt, fulfilledAt, items, deliverySummary }` | `private, no-store` |
| `GET /api/miniapp/orders` | `requireMiniAppUser` (`userId` ownership scoped) | `take: 30` | Customer-safe order summary; `failureReason: null`, `deliverySummary` only, projected refunds | `private, no-store` |
| `GET /api/miniapp/orders/[id]/status` | `requireMiniAppUser` (`{ id, userId }`) | Path param | `{ id, orderNumber, status, paidAt, expiresAt, totalXtr }` | `private, no-store` |
| `GET /api/miniapp/orders/[id]/delivery` | `requireMiniAppUser` (`userId` ownership scoped) | Path param | Decrypted credentials for customer owner only | `private, no-store` |
| `POST /api/miniapp/orders/[id]/refund` | `requireMiniAppUser` (`userId` ownership scoped) | `readBoundedJson(..., 16 KB)`; reason `5..500` | Projected `{ id, status, requestedXtr }` (excludes internal charge/idempotency keys) | `private, no-store` |
| `GET, POST /api/miniapp/support` | `requireMiniAppUser` + `POST` rate limit (`10/min`) | `readBoundedJson(..., 32 KB)` | Ownership-scoped support tickets & `{ id, ticketNumber }` | `private, no-store` |
| `POST /api/miniapp/terms/accept` | `requireMiniAppUser` | None | `{ ok, acceptedTermsAt, acceptedTermsVersion }` | `private, no-store` |
| `POST /api/supplier/webhook` | Requires confirmed live docs/contract + `adapter.verifyWebhookSignature` (`http`) or `x-supplier-signature` (`mock`) | `readBoundedText(..., 256 KB)` | JSON ack (`{ ok, ... }`), `redactString()` logs, generic `400`/`401`/`503` | N/A (webhook ingress) |
| `POST /api/telegram/webhook` | `BOT_MODE === "webhook"` + `timingSafeEqual` `x-telegram-bot-api-secret-token` | `readBoundedJson(..., 512 KB)` + non-array object & numeric `update_id` check | `{ ok: true }`; redacted server logs | N/A (webhook ingress) |

---

## 4. Remaining Backend & Architecture Security Audit Findings

1. **Request bounds & parsing (Remediated in P01):** Every JSON/text API route in `apps/web/src/app/api/**` now reads bounded streams via `readBoundedText`/`readBoundedJson` (`0` unguarded `req.json()`/`req.text()` callers remain). Verified via chunked transfer (`413` without `Content-Length`), malformed JSON (`400 INVALID_JSON`), and login field limits (`129`-char password `400`). **Residual note:** `vercel.json` / reverse-proxy body limits are still platform-configured at deployment (P06), and JSON nesting depth rests on V8 `JSON.parse` / bounded body size (`8 KB–512 KB`).
2. **Response minimization & existing RBAC compatibility (Remediated in P01):** Empty-table tests cannot verify nested objects; `tests/e2e/production-hardening.e2e.spec.ts` asserts field allowlists on seeded nonempty records across orders, transactions, refunds, audit logs, support, products, supplier, and Mini App dev-simulate/refund routes. **Policy preserved intentionally:** Existing `GET` role permissions (`dashboard:read`, `orders:read`, `refunds:read`, `customers:read`, `support:read`) remain readable by assigned roles; read-only `ANALYST` uniform `403` on product mutation routes prevents SKU existence probing.
3. **Admin login CSRF / Origin / Rate Limiting & Cookies (Partial P01 + Operational Gate):** Login & logout cookies enforce `httpOnly: true`, `sameSite: "lax"`, `secure: env.NODE_ENV === "production"`, `12h` TTL, per-request `isActive` + current `role` DB validation, self-lockout protection, and last-`SUPER_ADMIN` guard. **Residual findings:**
   - Cookie-authenticated admin mutations (`POST`/`PATCH`) rely on `sameSite: "lax"` + JSON `Content-Type` preflight behavior without explicit server-side `Origin`/`Referer` header validation; adding strict same-origin verification on cookie-authenticated mutations is recommended in P06 hardening.
   - `defaultRateLimiter` (`packages/core/src/security/rate-limit.ts`) is process-local in-memory (`Map`) and `getClientIp()` trusts unvalidated `x-forwarded-for` / `x-real-ip` headers. Multi-instance deployments require trusted edge/reverse-proxy header stripping plus shared Redis rate limiting before live launch (P06).
4. **Bot & Worker Caller Audit (`apps/bot`, `apps/worker`, `packages/core`):**
   - `apps/bot/src/bot.ts`: Verifies payments strictly through `validatePreCheckout` + `verifyAndRecordSuccessfulPayment`; sends decrypted deliveries only in private chat with `protect_content: true`. **Residual findings:** `pendingInputByTelegramId` uses an in-memory `Map` (loses interactive reply context on bot restart), and `startBotCheckout()` calls `createCheckoutOrder()` directly without enforcing versioned `termsVersion` acceptance server-side (tracked in P04; note user-facing Mini App checkout enforces `termsVersion`).
   - `apps/worker`: Uses Redis Lua token-checked leases (`withRedisLease`), Redis rate limits (`acquireDistributedRateLimit`), durable `FulfillmentOutbox`, and redacted Telegram notification calls (`packages/core` / `notifications.ts` never log bot token URLs or response bodies). **Residual findings:** Concurrent `BusinessSetting` / `Product` / `Order` admin mutations lack optimistic version concurrency guards (`updatedAt`/`version`), multi-instance worker lease-expiry overlap needs P02–P03 crash/restart tests, checkout idempotency recovery across tabs/devices/bot (`AWAITING_PAYMENT`) awaits P02, and external-refund-success / DB-commit-failure (`PROCESSING` / `UNCERTAIN`) reconciliation awaits P03.
5. **Secrets, Docker packaging & GitHub governance:** `.dockerignore` excludes `.env`, `.env.*`, `.git/`, `node_modules/`, and `.next/`. Local static scans across tracked files, `20` git commits, and built `.next/static` chunks found `0` exposed secrets. `gh api repos/razzeysphinx/TindioVaultBot/branches/master/protection` returned `404 Branch not protected` — GitHub branch protection is **not enabled** yet and remains an owner requirement.

---

## 5. Readiness Decision, Blockers (P02–P09) & Rollback Plan

- **P01 dependency & backend hardening scope:** **ACCEPTED (Code & Automated Security CI Scope)** — Verified locally after `207ad02` and remotely on GitHub Actions [Run 47758118028](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/47758118028) (`verify`, `postgres-redis-worker`, and `dependency-audit` all `success`), with `0`-vulnerability `pnpm audit` results (`425` total / `164` prod deps), `103` automated tests (`36` + `2` + `65`, `0` skipped), production negative auth checks, Docker builds, and `.next/static`/repo secret scans.
- **Hosted Staging Readiness:** **NOT APPROVED** — Blocked pending owner secret rotation, Origin/edge rate-limit hardening on trusted proxy ingress, GitHub branch protection across all 3 CI checks (`verify`, `postgres-redis-worker`, `dependency-audit`), isolated backup/restore drill, and real Telegram Android/iOS/Desktop WebView tests.
- **Live Commerce / Supplier Purchases:** **BLOCKED (NOT AUTHORIZED)** — All live safety gates (`ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `SUPPLIER_ADAPTER_MODE=mock`, `SUPPLIER_API_DOCS_VERIFIED=false`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED=false`, `SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false`) remain disabled and MUST NOT be turned on until P02–P09 complete with explicit owner sign-off.
- **P02–P09 Roadmap Blockers:**
  - **P02:** Durable customer-scoped pending checkout claim across reload/device/bot paths, late payment handling, concurrency tests.
  - **P03:** Durable external Stars refund reconciliation & audit evidence; zero duplicate external refund calls.
  - **P04:** Server-enforced versioned legal terms acceptance across both bot and Mini App checkout.
  - **P05:** Owner rotation of supplier/bot/signing credentials + read-only supplier contract probe (`currency`, completeness, balance JSON path, idempotency, order lookup).
  - **P06–P09:** Isolated HTTPS staging + edge rate-limit/Origin headers + branch protections (P06), physical Telegram Android/iOS/Desktop testing on mock catalog (P07), backup/restore + key recovery + incident runbooks (P08), controlled go-live sign-off (P09).
- **Owner sign-off:** **NOT GIVEN**
- **Rollback Plan:** Revert individual commits on `production/01-security-hardening` (`git revert 207ad02 3aeb8ed 70c1fcb` as needed), re-run the full local suite and `pnpm audit --audit-level high`, and verify CI. No Prisma schema migrations were introduced in P01. Never revert to vulnerable dependency versions for production deployment, never force-push or merge to `master` without CI & owner approval, and keep all live flags `false`/`mock`.
