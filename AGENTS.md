# AGENTS.md — TindioVault Engineering & Safety Rules

This document governs all engineering agents and human contributors working in the **TindioVaultBot** repository.

## 1. Mission & Brand Boundary

- **Brand:** TindioVault — an automated Telegram digital-product reseller platform (Telegram Bot, Telegram Mini App, Admin Dashboard, and Background Worker).
- **Supplier Boundary:** Inspired by `@STOCK_lara_bot` and designed for authorized Stock Lara supplier integration.
- **No Unverified Endpoints:** Never invent, guess, or hardcode Stock Lara API endpoints, request parameters, or response schemas. Use `MockStockLaraAdapter` for development, staging dry-runs, and automated tests, and keep `HttpStockLaraAdapter` strictly gated behind explicit verified supplier API documentation (`SUPPLIER_API_DOCS_VERIFIED=true`).

## 2. Hard Safety Gates (Non-Negotiable)

1. **Production Payments & Supplier Purchases Disabled by Default:**
   - `ENABLE_LIVE_PAYMENTS` MUST default to `false`.
   - `ENABLE_LIVE_SUPPLIER_PURCHASES` MUST default to `false`.
   - `SUPPLIER_ADAPTER_MODE` MUST default to `mock`.
   - Never enable live mode in `.env.example`, Docker templates, CI workflows, or seed scripts.
2. **Payment-Before-Supplier Invariant:**
   - Never submit a supplier purchase order unless payment verification (`PaymentTransaction` with status `VERIFIED` and verified Telegram payment charge IDs) has succeeded inside an atomic database transaction.
3. **Idempotency & Uncertain Order Protection:**
   - Every checkout, payment confirmation, and supplier fulfillment attempt requires a deterministic idempotency key.
   - If a supplier order request fails ambiguously (network timeout, HTTP 5xx, connection reset) and transitions to `UNCERTAIN`, **NEVER automatically retry placing a new purchase**. Reconcile the existing order's status via supplier lookup/reconciliation first, or escalate to Admin Failed-Order Review.
4. **Verified Resale Authorization Gate:**
   - Products synced from the supplier MUST default to `resaleAuthorized = false` and `isActive = false` unless explicitly verified (`resaleAuthorized = true`).
   - Bot catalog, Mini App storefront, and checkout MUST reject any product where `resaleAuthorized !== true` or `isActive !== true`.
5. **Zero Secret Exposure:**
   - Never expose `BOT_TOKEN`, `SUPPLIER_API_KEY`, `SUPPLIER_API_SECRET`, `DELIVERY_ENCRYPTION_KEY`, `ADMIN_SESSION_SECRET`, `DATABASE_URL`, or `REDIS_URL` in Next.js `NEXT_PUBLIC_*` variables, client bundles, browser storage, server logs, audit logs, error responses, or documentation.
   - Redact tokens/credentials via `redactSecrets()` before writing logs or audit entries.

## 3. Repository Architecture Rules

- Monorepo managed with `pnpm` workspaces:
  - `packages/db` — Prisma schema (`postgresql`), migrations, seeders, encrypted delivery field helpers.
  - `packages/core` — Domain logic, env validation, security/RBAC, Telegram `initData` HMAC validation, supplier adapter contracts, pricing/profitability engine, payment/order/fulfillment state machines.
  - `apps/bot` — `grammY` Telegram bot (polling in local dev, webhook in staging/production).
  - `apps/worker` — BullMQ persistent background queues & scheduled jobs (catalog sync, stock monitor, safe price updates, fulfillment, reconciliation, low-balance alerts, business reports).
  - `apps/web` — Next.js App Router + Tailwind CSS + shadcn/ui serving `/miniapp` (Telegram Mini App), `/admin` (Admin Dashboard), and `/api/*` endpoints.
- Keep business rules in `packages/core` rather than duplicating logic across `apps/bot`, `apps/worker`, and `apps/web`.

## 4. UI/UX & Copy Standards

- Follow [DESIGN.md](./DESIGN.md), grounded in `ui-ux-pro-max-skill`, `awesome-design-md`, `impeccable`, and `taste-skill`.
- Maintain strict WCAG AA contrast (`>= 4.5:1`), `44x44px` minimum interactive tap targets on mobile/Mini App, `tabular-nums` on all prices/Stars/financial metrics, zero horizontal overflow across `390px`, `768px`, and `1280px+`, and explicit loading/empty/error/success states.
- Avoid decorative gradients, nested card clutter, and generic filler copy.

## 5. Verification Before Claiming Done

Do not claim any feature works until all applicable checks pass after the final edit:
- `pnpm lint`
- `pnpm typecheck`
- `pnpm test` (unit + integration tests)
- `pnpm test:e2e` (Playwright UI & responsive viewport tests)
- `pnpm build` (production build for all apps & packages)
