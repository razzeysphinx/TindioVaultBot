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
- [x] Create `Dockerfile.web`, `Dockerfile.bot`, `Dockerfile.worker`, `docker-compose.yml`, `.github/workflows/ci.yml`, `railway.json`, `apps/web/vercel.json`, backup & rollback docs in `README.md`
- [x] Run full `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm test:e2e` cleanly
