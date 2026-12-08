# ARCHITECTURE.md — TindioVault Platform Architecture

## 1. System Overview

**TindioVault** is an automated digital-product reseller platform under TindioVault branding, inspired by `@STOCK_lara_bot` and architected for authorized Stock Lara supplier integration.

```mermaid
flowchart LR
    TG["Telegram User\n(Bot & Mini App)"] -->|Bot Updates / Stars XTR| BOT["apps/bot\n(grammY Framework)"]
    TG -->|HTTPS + initData HMAC| MINI["apps/web (/miniapp)\nNext.js Mobile Storefront"]
    ADMIN["Operator / Support\n(Browser)"] -->|HTTPS + Session Cookie + RBAC| DASH["apps/web (/admin)\nNext.js Admin Console"]

    BOT --> CORE["packages/core\nDomain, Pricing, Security, Supplier"]
    MINI --> CORE
    DASH --> CORE

    CORE --> DB[("PostgreSQL / Supabase\nvia Prisma ORM")]
    CORE --> REDIS[("Redis\nRate Limit & BullMQ")]

    BOT -->|Enqueue Fulfillment| REDIS
    DASH -->|Enqueue Sync / Refund / Report| REDIS
    REDIS --> WORKER["apps/worker\n(BullMQ Scheduled & Async Jobs)"]
    WORKER --> CORE

    CORE --> SUP{"SupplierAdapter\n(Mode Gate)"}
    SUP -->|Default: mock| MOCK["MockStockLaraAdapter\nDeterministic Dev/Test"]
    SUP -->|Gated: http + verified config| LIVE["StockLaraAdapter\nAuthorized Stock Lara API"]
```

## 2. Monorepo Layout

| Workspace | Responsibility |
|---|---|
| `packages/db` | Prisma schema (`postgresql`), SQL migrations (`0001_init`, `0002_stock_lara_phase2`), AES-256-GCM delivery encryption, deterministic baseline & dev seeding, PGlite multi-migration test harness. |
| `packages/core` | Environment validation (`zod` + credential decode check), secret redaction (`conn_`, `sk_`, `larastock.store`, `codes`), Telegram `initData` HMAC-SHA256 verification, Admin RBAC & auth, `SupplierAdapter` contract (`MockStockLaraAdapter` + `StockLaraAdapter` + legacy unverified `HttpStockLaraAdapter` stub), `resolveStockLaraCredentials`, pricing/profitability engine, and domain services (`CatalogService`, `CartService`, `OrderService`, `PaymentService`, `FulfillmentService`, `RefundService`, `SupportService`, `AnalyticsService`). |
| `apps/bot` | `grammY` bot (private chat guard, `/start`, main menu, inline catalog/categories/search with `Unlimited`/`Instant`/`Manual` display, single-unit live checkout UI, `pre_checkout_query` validation, `successful_payment` + outbox dispatch, `protect_content: true` private credential delivery, `/support`, `/paysupport`, `/terms`, refunds, allowlisted `/sync` & `/supplierbalance`). |
| `apps/worker` | `BullMQ` workers, Redis `SET NX PX` lease locks, distributed Redis rate limiting (`rate-limit:stock-lara`), 10s `FulfillmentOutbox` drain, 60s attempt-free stranded order recovery, 15s private `DeliveryNotification` delivery with 403 backoff, 30s `/changes` cursor polling, 5m catalog sync, 30s reconciliation sweep, 20s `WorkerHeartbeat`, and daily reports. |
| `apps/web` | `Next.js` App Router serving `/miniapp`, `/admin`, and `/api/*` (`/api/health` with minimal public readiness; `/api/admin/health` with current-session RBAC diagnostics, `/api/miniapp/*`, `/api/admin/*`, `/api/telegram/webhook`, `/api/supplier/webhook` rejected in live `http` polling-first mode). |

## 3. Payment & Fulfillment State Machine

A core financial invariant of TindioVault is **Payment-Before-Supplier**: no order is ever transmitted to the supplier before Telegram Stars payment verification succeeds inside an atomic database transaction.

```mermaid
stateDiagram-v2
    [*] --> AWAITING_PAYMENT: Checkout created (idempotent + auth + stock + USD verified)
    AWAITING_PAYMENT --> EXPIRED: expiresAt invoice window elapsed
    AWAITING_PAYMENT --> PAID_VERIFIED: Payment settled while live gate paused (hold for review)
    AWAITING_PAYMENT --> FULFILLMENT_QUEUED: successful_payment verified + FulfillmentOutbox written
    FULFILLMENT_QUEUED --> SUPPLIER_PROCESSING: Atomic CAS claim + IN_FLIGHT SupplierOrderAttempt
    SUPPLIER_PROCESSING --> FULFILLED: Instant completed (codes encrypted + DeliveryNotification)
    SUPPLIER_PROCESSING --> SUPPLIER_PROCESSING: Supplier returned pending_manual (reconcile /order/:id)
    SUPPLIER_PROCESSING --> UNCERTAIN: 429/5xx/timeout/unrecognized (AUTO-RETRY BLOCKED)
    SUPPLIER_PROCESSING --> FAILED: Definitive supplier error (Insufficient balance / Not enough stock)
    UNCERTAIN --> FULFILLED: /order/:id confirmed completed + codes
    UNCERTAIN --> FAILED: Verified failure / operator resolution
    FULFILLED --> REFUND_REQUESTED: Customer refund request (blocked if UNCERTAIN/SUPPLIER_PROCESSING)
    FAILED --> REFUND_REQUESTED: Operator/customer refund initiated
    REFUND_REQUESTED --> REFUNDED: Atomic PROCESSING claim + Telegram Stars refund succeeded
```

### Duplicate Payment, Outbox & Uncertain Order Guarantees

1. **Duplicate Payment Protection & Distinct Charge Review:** `PaymentTransaction.telegramPaymentChargeId` and `idempotencyKey` are `UNIQUE` in PostgreSQL. Identical charge replays return idempotently; distinct charge IDs arriving against an already-claimed order create a `DuplicatePaymentReview` record and audit log without double-fulfillment.
2. **Fail-Closed `FulfillmentOutbox` & Stranded Recovery:** Verified live-ready payments insert a `FulfillmentOutbox` row inside the payment transaction. A 10s worker sweep dispatches queued jobs, while a 60s stranded-order sweep ONLY recovers `FULFILLMENT_QUEUED` orders older than 60s that have **zero** `SupplierOrderAttempt` rows (`UNCERTAIN` and `IN_FLIGHT` orders are never touched).
3. **No Blind Retry on Uncertain Purchases or Refunds:** Ambiguous supplier calls or Telegram `refundStarPayment` calls transition to `UNCERTAIN`, blocking automatic retries. Note that instant `POST /purchase` responses without an `order_id` (`supplierOrderId: null`) cannot be reconciled by `/order/:id` if a crash occurs mid-flight; operator manual portal verification is required (`STOCK_LARA_INTEGRATION.md`).

## 4. Stock Lara Supplier Integration Layer

- **Verified Live Client (`StockLaraAdapter`):** Implements `GET /products`, `GET /balance` (strict `SUPPLIER_BALANCE_JSON_PATH` dot traversal), `POST /purchase` (`qty: 1`, `@username` `buyer_info`, pre-purchase `your_price <= expectedMaxUnitCostUsd` check), `GET /order/:id`, and `GET /changes?since=<cursor>`. Protected by `resolveStockLaraCredentials` (`https://larastock.store/<merchant-path>`), Redis distributed RPS coordination, token-bucket fallback, 5-failure circuit breaker, redirect blocks, 2 MB response caps, and full secret redaction.
- **Simulation & Polling Authoritativeness:** `MockStockLaraAdapter` remains the default (`SUPPLIER_ADAPTER_MODE=mock`). Incoming supplier webhooks return `403` when `SUPPLIER_ADAPTER_MODE=http` because webhook signing is not confirmed by Stock Lara documentation; cursor polling (`/changes` every 30s) and reconciliation sweeps (`/order/:id` every 30s) are authoritative.

## 5. Resale Authorization & Safe Pricing Engine

- **Resale Authorization Gate:** Every synced `Product` starts with `resaleAuthorized = false` and `isActive = false`. Customers in Bot and Mini App only see and can only purchase products where `resaleAuthorized === true && isActive === true`.
- **Markup Calculation:** Supports `PERCENTAGE` and `FIXED_XTR` rules (or hybrid `PERCENTAGE` + `FIXED_XTR` floor), converting supplier cost currency (`supplierCostUsd` or supplier currency via `fxRate`) to Telegram Stars (`XTR`) using configured `xtrUsdPayoutRate` and safety margin floors (`minProfitMarginPct`, `maxAutoPriceSwingPct` to prevent erratic sync jumps).
- **Profitability Formula (Estimated & Realized):**
  - `Gross Revenue (USD)` = `totalXtrCollected * xtrUsdPayoutRate` (net Telegram Stars payout after Telegram/store share)
  - `Supplier Cost (USD)` = `supplierUnitCost * fxToUsd * quantity`
  - `Refunded Impact (USD)` = `refundedXtr * xtrUsdPayoutRate`
  - `Allocated Hosting Cost (USD)` = `monthlyHostingCostUsd * (periodDays / 30)`
  - `Estimated Profit` = `Gross Revenue (non-refunded paid orders) - Supplier Cost`
  - `Realized Profit` = `Net Settled Revenue (fulfilled minus refunded) - Settled Supplier Cost - Allocated Hosting Cost`

## 6. Security Model

- **Telegram Mini App Auth:** Every `/api/miniapp/*` request validates `X-Telegram-Init-Data` using HMAC-SHA256 (`WebAppData` key derived from `BOT_TOKEN`) and checks `auth_date` freshness (`<= 3600s` configurable). Local test bypass (`ALLOW_DEV_INITDATA_BYPASS=true`) is strictly blocked when `NODE_ENV === 'production'`.
- **Admin Dashboard Auth & RBAC:** Email + salted `scrypt` password verification, signed `HttpOnly` + `SameSite=Lax` + `Secure` (in prod) session tokens, enforced server-side across roles: `SUPER_ADMIN`, `OPS_MANAGER`, `SUPPORT_AGENT`, `ANALYST`.
- **Encrypted Delivery Storage:** Delivered credentials/keys (`OrderDelivery.encryptedPayload`) are encrypted at rest using AES-256-GCM (`DELIVERY_ENCRYPTION_KEY`) with per-record random IV and auth tag, decrypted only for the owning customer or authorized `SUPER_ADMIN` / `SUPPORT_AGENT` audit actions.
- **Audit Logging & Secret Redaction:** Every admin mutation, price override, authorization toggle, refund, and failed-order resolution writes an immutable `AuditLog` entry with all secrets scrubbed via `redactSecrets()`.

## 7. Deployment Topology

- **Local Development:** Node.js + embedded `PGlite` PostgreSQL (or `docker compose up` for PostgreSQL 16 + Redis 7) + `MockStockLaraAdapter` + `ENABLE_LIVE_PAYMENTS=false`.
- **Staging:** Vercel preview/staging (`apps/web`) + Railway staging (`apps/bot`, `apps/worker`) + Supabase staging DB + Redis, running Telegram Test Environment / dry-run checkout with `MockStockLaraAdapter`.
- **Production (Requires Explicit Owner Approval):** Vercel (`apps/web`), Railway (`apps/bot` webhook mode, `apps/worker`), Supabase PostgreSQL (PITR backups enabled), managed Redis, `ENABLE_LIVE_PAYMENTS=true` & `ENABLE_LIVE_SUPPLIER_PURCHASES=true` enabled only after integration tests pass and owner authorizes Stock Lara API specs.

## P08 Reliability

PostgreSQL is the authoritative store for admin sessions and financial data. P08 admin sessions use hashed opaque tokens, server-side revocation and credential epochs. Admin browser mutations require the configured same origin. Redis enforces shared rate limits in deployed runtimes; public health is minimal. See `docs/production/P08_RUNBOOK.md` for owner-operated encrypted recovery and rollout gates.
