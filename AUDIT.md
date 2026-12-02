# AUDIT.md — TindioVault Phase 2 Engineering, Security & Readiness Audit

## 1. Scope & Baseline

- **Branch:** `phase2/stock-lara-integration` (branched from `master` commit `7b86fd1`)
- **Objective:** Integrate the verified Stock Lara supplier API contract into TindioVaultBot's existing TypeScript monorepo (`packages/db`, `packages/core`, `apps/bot`, `apps/worker`, `apps/web`) while preserving all mock dev/test flows, TindioVault UI branding (`DESIGN.md`), and fail-closed production safety gates.
- **Safety Gate Posture:** `ENABLE_LIVE_PAYMENTS="false"`, `ENABLE_LIVE_SUPPLIER_PURCHASES="false"`, `SUPPLIER_ADAPTER_MODE="mock"`, `SUPPLIER_API_DOCS_VERIFIED="false"`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED="false"`, and `SUPPLIER_CATALOG_COMPLETE_CONFIRMED="false"` remain enforced in `.env.example`, local `.env`, Docker templates, CI, and seeds.

## 2. Architecture & Schema Delta Summary

### Database (`packages/db`)
- Added migration `packages/db/prisma/migrations/0002_stock_lara_phase2/migration.sql`:
  - `Product`: added `deliveryMode` (`INSTANT` | `MANUAL` | `UNKNOWN`), `supplierSource` (`mock` | `http`), `supplierStockUnlimited`, and `supplierDeleted`.
  - `OrderItem`: added `deliveryModeSnapshot`.
  - `Order`: added `expiresAt`; preserved nullable `supplierOrderId` (`String?`).
  - `RefundRequest`: added `telegramChargeId`, `attemptCount`, `externalRefundError`, and `PROCESSING` / `UNCERTAIN` enum values.
  - Added operational durability tables: `SupplierSyncCursor`, `FulfillmentOutbox`, `DeliveryNotification`, `DuplicatePaymentReview`, and `WorkerHeartbeat`.
  - Enforced non-negative stock constraint (`CHK_product_stock_non_negative`).
- Updated `packages/db/src/pglite-server.ts` to apply all numbered Prisma SQL migrations lexicographically (`0001_init`, `0002_stock_lara_phase2`, ...) and added `seedProductionBaseline` (separating admin/baseline bootstrap from dev demo catalog).

### Core Domain & Supplier Hardening (`packages/core`)
- **`credentials.ts` & `stock-lara-adapter.ts`:** Strictly decodes `conn_` credentials, locks transport to `https://larastock.store/<merchant-path>`, blocks redirects and >2 MB responses, coordinates distributed RPS limits (`<= 0.45 rps` / `<= 27 req/min` to stay beneath Stock Lara's `30 req/min` limit) + 5-failure circuit breaker, validates Zod response schemas for `/products` (`id` or `_id`, `cgpt_` ChatGPT Business marked `UNKNOWN`), `/balance` (`"balance"`), `/purchase` (`Idempotency-Key`, `HTTP 202` `pending_verification`, `"Product not found"`), `/order/:id` (flat or wrapped), `/changes`, and verified `HMAC-SHA256` webhook signatures (`X-Webhook-Timestamp` + `X-Webhook-Signature`).
- **`redact.ts` & `env.ts`:** Scrubs `conn_`, `sk_`, `https://larastock.store/...`, bot tokens, DB/Redis credentials, `codes`, `keys`, and `buyer_info`, prevents `parseEnv()` errors from echoing secret values, rejects placeholder `BOT_TOKEN` patterns containing `REPLACE_WITH` in production, and validates `SUPPLIER_CONNECTION_CODE` / `SUPPLIER_ADAPTER_MODE=http` credentials immediately on boot.
- **Services (`catalog`, `cart`, `order`, `payment`, `fulfillment`, `refund`, `analytics`):**
  - Customer-scoped SHA-256 checkout idempotency + P2002 concurrency recovery + 30-minute invoice expiration + reservation counting for finite stock.
  - Fail-closed `isLivePaymentsEnabled()` requiring all env gates, DB toggles, `supplierFxToUsd === 1`, recent `http` sync with positive USD balance, and fresh `WorkerHeartbeat` (`<= 120s`).
  - Atomic `FulfillmentOutbox` persistence, `DuplicatePaymentReview` capture for distinct duplicate Telegram charge IDs, encrypted AES-256-GCM delivery + `DeliveryNotification` enqueueing, and protection blocking refunds/retries while orders or refunds sit in `SUPPLIER_PROCESSING` or `UNCERTAIN`.

### Worker, Bot, Web & Deployment (`apps/worker`, `apps/bot`, `apps/web`, infra)
- **`apps/worker`:** Redis `SET NX PX` lease locks with Lua token verification, distributed `rate-limit` minute/second slot acquisition, 10s `FulfillmentOutbox` drain, 60s stranded recovery (strictly skipping orders with existing `SupplierOrderAttempt` rows), 15s private `protect_content: true` Telegram delivery notifications with 403 backoff, 30s `/changes` poller, 5m catalog sync, 30s reconciliation sweep, and 20s `WorkerHeartbeat`.
- **`apps/bot` & `apps/web`:** Private-chat enforcement, `protect_content: true` credential messages, allowlisted private `/sync` & `/supplierbalance`, minimal public `GET /api/health` (detailed readiness gated behind admin session), verified Stock Lara HMAC webhook handling on `/api/supplier/webhook` when live contract confirmed, Mini App & Admin badges (`Instant`/`Manual`/`Unlimited`), single-unit live checkout UI, and admin reconciliation / refund / supplier status actions.
- **Deployment & DevOps:** Bound Docker Compose PostgreSQL and Redis host ports to `127.0.0.1`, added `railway.worker.json`, and updated `.github/workflows/ci.yml` branch triggers.

## 3. Verified Security & Financial Invariants

1. **Payment-Before-Supplier:** `processOrderFulfillment` rejects any order lacking a verified `PaymentTransaction`.
2. **Non-Retry on Ambiguity:** `UNCERTAIN` and `SUPPLIER_PROCESSING` orders and `UNCERTAIN` refund requests block automatic retries.
3. **Fail-Closed Live Switch:** Checkout, Telegram pre-checkout, webhook acceptance, and `StockLaraAdapter.createOrder()` independently verify non-default live gates.
4. **Resale Gate & Provenance Isolation:** Storefront & checkout reject unauthorized, inactive, `supplierDeleted`, wrong-source (`mock` vs `http`), or `UNKNOWN` delivery-mode SKUs.
5. **No Secret Exposure:** Verified by automated `redactSecrets` unit tests and static repository scan across `packages/`, `apps/`, `scripts/`, and `.env.example` (no `conn_`, `sk_`, or secret supplier paths stored in tracked files or client bundles).

## 4. Known Residual Risks & Pre-Launch Blockers

| Finding / Gap | Severity | Mitigation & Operator Action Required |
|---|---|---|
| Instant `POST /purchase` may omit `order_id` | High (Operational) | `supplierOrderId` is persisted as `null`; `UNCERTAIN` crash mid-flight cannot auto-reconcile via `/order/:id`. Require manual portal verification (`STOCK_LARA_INTEGRATION.md`). |
| Pre-purchase price check not supplier-atomic | Medium | `StockLaraAdapter` verifies `your_price <= expectedMaxUnitCostUsd` immediately before `POST /purchase`, but supplier price could change mid-request. Keep safe margin floors and short sync intervals. |
| Supplier webhook signature unverified | Info (Controlled) | Incoming supplier webhook endpoint fails closed (`403`) in `http` mode; 30s `/changes` + 30s reconciliation polling is authoritative. |
| Live Stock Lara schema verification pending rotated credentials | Blocker (Launch) | Operator must rotate credentials into secret manager / `.env` and run `node --env-file=.env scripts/stock-lara-probe.mjs` before enabling live sync or live purchases. |
