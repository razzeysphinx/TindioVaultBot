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
    SUP -->|Gated: live + verified docs| LIVE["HttpStockLaraAdapter\nAuthorized Stock Lara API"]
```

## 2. Monorepo Layout

| Workspace | Responsibility |
|---|---|
| `packages/db` | Prisma schema (`postgresql`), SQL migrations, encrypted delivery field helpers (AES-256-GCM), deterministic seed script, PGlite local/test PostgreSQL harness. |
| `packages/core` | Environment validation (`zod`), secret redaction, Telegram `initData` HMAC-SHA256 verification, Admin RBAC & auth, `SupplierAdapter` contract (`MockStockLaraAdapter` + gated `HttpStockLaraAdapter`), pricing & profitability engine, domain services (`CatalogService`, `OrderService`, `PaymentService`, `FulfillmentService`, `RefundService`, `SupportService`, `AnalyticsService`). |
| `apps/bot` | `grammY` bot handling `/start`, main menu, inline catalog/categories/search, checkout with Telegram Stars (`XTR`), `pre_checkout_query` validation, `successful_payment` idempotent recording, order history/tracking, automated encrypted credential delivery, `/support`, `/paysupport`, `/terms`, refund requests, and admin alerts. |
| `apps/worker` | `BullMQ` workers and repeatable schedulers for catalog sync, stock monitoring, guarded price updates, fulfillment execution, uncertain-order reconciliation, low-balance alerting, and periodic business reports. |
| `apps/web` | `Next.js` App Router application serving `/miniapp` (Telegram Mini App storefront), `/admin` (Admin Dashboard), and `/api/*` endpoints (`/api/health`, `/api/miniapp/*`, `/api/admin/*`, `/api/telegram/webhook`, `/api/supplier/webhook`). |

## 3. Payment & Fulfillment State Machine

A core financial invariant of TindioVault is **Payment-Before-Supplier**: no order is ever transmitted to the supplier before Telegram Stars payment verification succeeds inside an atomic database transaction.

```mermaid
stateDiagram-v2
    [*] --> AWAITING_PAYMENT: Checkout created (stock + resaleAuthorized verified)
    AWAITING_PAYMENT --> EXPIRED: Invoice timeout / user canceled
    AWAITING_PAYMENT --> PAID_VERIFIED: successful_payment verified (atomic idempotent tx)
    PAID_VERIFIED --> FULFILLMENT_QUEUED: Enqueue BullMQ fulfillment job
    FULFILLMENT_QUEUED --> SUPPLIER_PROCESSING: Lock acquired + idempotencyKey assigned
    SUPPLIER_PROCESSING --> FULFILLED: Supplier returned delivery payload (encrypted at rest)
    SUPPLIER_PROCESSING --> UNCERTAIN: Ambiguous network/5xx error (DO NOT AUTO-RETRY PURCHASE)
    SUPPLIER_PROCESSING --> FAILED: Definitive supplier rejection (e.g. out-of-stock)
    UNCERTAIN --> FULFILLED: Reconciliation confirmed order fulfilled
    UNCERTAIN --> FAILED: Reconciliation confirmed supplier never accepted order
    FULFILLED --> REFUND_REQUESTED: Customer requested refund
    FAILED --> REFUND_REQUESTED: Auto/operator refund initiated
    REFUND_REQUESTED --> REFUNDED: refundStarPayment succeeded + profit updated
```

### Duplicate Payment & Uncertain Order Guarantees

1. **Duplicate Payment Protection:** `PaymentTransaction.telegramPaymentChargeId` and `idempotencyKey` are `UNIQUE` in PostgreSQL. Re-delivered `successful_payment` updates hit the existing verified transaction inside `prisma.$transaction` and return idempotently without creating a second order or second fulfillment job.
2. **No Blind Retry on Uncertain Purchases:** If placing a supplier order encounters an ambiguous failure (timeout, HTTP 502/503/504, socket reset), the order is marked `UNCERTAIN` with `OrderAttempt` recording the ambiguous result. Automatic purchase retries are blocked unless `supplierAdapter.supportsIdempotentCreate()` guarantees server-side deduplication AND reconciliation (`reconcileOrder`) checks the supplier status first. Otherwise, operators review it in `/admin/orders` (Failed & Uncertain Order Review).

## 4. Stock Lara Supplier Integration Layer

Because no official public Stock Lara REST specification exists in this repository or public developer portals:
- **Zero Invented Endpoints:** `HttpStockLaraAdapter` refuses to invent undocumented endpoints or response schemas. It requires explicit configuration (`SUPPLIER_API_BASE_URL`, `SUPPLIER_API_KEY`, `SUPPLIER_API_DOCS_VERIFIED=true`, `ENABLE_LIVE_SUPPLIER_PURCHASES=true`) and an adapter implementation mapped directly from the operator's authorized Stock Lara API documentation.
- **Full Contract Simulation:** `MockStockLaraAdapter` implements the complete `SupplierAdapter` contract (`authenticate`, `getBalance`, `listProducts`, `getProductStock`, `createOrder`, `getOrderStatus`, `verifyWebhookSignature`, `reconcileOrder`) with configurable failure modes (out-of-stock, rate-limit `429`, outage `503`, ambiguous timeout) so every resilience and reconciliation path is tested end-to-end.
- **Token-Bucket Rate Limiter & Circuit Breaker:** Guards all supplier API calls against burst throttling and trips on consecutive upstream outages.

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
