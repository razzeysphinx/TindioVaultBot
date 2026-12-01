# TindioVaultBot — Automated Digital-Product Reseller Platform

TindioVault is an automated Telegram digital-product reseller platform under TindioVault's own branding, inspired by `@STOCK_lara_bot` and architected for authorized Stock Lara supplier integration.

> **Production Safety Gates (Active by Default):**
> - `ENABLE_LIVE_PAYMENTS="false"` — Real Telegram Stars (`XTR`) invoicing is disabled until tests pass and the owner explicitly approves activation.
> - `ENABLE_LIVE_SUPPLIER_PURCHASES="false"` & `SUPPLIER_ADAPTER_MODE="mock"` — No live upstream purchases occur until verified Stock Lara API documentation (`SUPPLIER_API_DOCS_VERIFIED="true"`) is configured.
> - **Verified Resale Gate:** Synced products default to `resaleAuthorized=false` and `isActive=false` until explicitly approved in `/admin`.

## Documentation

- [AGENTS.md](./AGENTS.md) — Engineering rules, safety invariants, and verification standards
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Architecture diagrams, state machines, security model, and profit formula
- [DESIGN.md](./DESIGN.md) — Design system tokens, accessibility rules, and UI anti-slop standards
- [TASKS.md](./TASKS.md) — Implementation roadmap and completion log

## Architecture Summary

- `packages/db` — PostgreSQL Prisma ORM schema, SQL migration (`0001_init`), AES-256-GCM delivery payload encryption, seed script, and embedded PGlite test harness
- `packages/core` — Zod environment validation, secret redaction, Telegram `initData` HMAC-SHA256 verification, Admin RBAC (`SUPER_ADMIN`, `OPS_MANAGER`, `SUPPORT_AGENT`, `ANALYST`), pricing/profitability engine, `MockStockLaraAdapter`, strictly gated `HttpStockLaraAdapter`, and domain services
- `apps/bot` — `grammY` Telegram bot (`/start`, inline catalog, categories, search, checkout, Stars `XTR` `pre_checkout_query` & `successful_payment`, encrypted delivery, `/support`, `/paysupport`, `/terms`, refunds, admin alerts)
- `apps/worker` — BullMQ background workers and repeatable schedulers (catalog sync, stock alerts, reconciliation of uncertain orders, daily business reports)
- `apps/web` — Next.js App Router storefront (`/miniapp`), administration console (`/admin`), and authenticated API routes (`/api/health`, `/api/miniapp/*`, `/api/admin/*`, `/api/telegram/webhook`, `/api/supplier/webhook`)

## Local Development Setup

### Prerequisites
- Node.js `>= 22` (tested on `24.19.0`)
- `pnpm` `10.x`
- Optional: Docker Desktop (for full local PostgreSQL 16 + Redis 7 stack)

### 1. Configure Environment
```bash
cp .env.example .env
```
Keep `ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, and `SUPPLIER_ADAPTER_MODE=mock` during development and QA.

### 2. Install & Build Packages
```bash
pnpm install
pnpm build:packages
```

### 3. Run Database Migrations & Seed
With PostgreSQL running (Docker Compose or Supabase):
```bash
docker compose up -d postgres redis
pnpm db:migrate
pnpm db:seed
```

### 4. Start Services
```bash
# Terminal 1: Next.js Mini App (/miniapp) & Admin Console (/admin)
pnpm dev:web

# Terminal 2: grammY Bot (requires valid dev BOT_TOKEN in .env)
pnpm dev:bot

# Terminal 3: BullMQ Automation Worker (requires REDIS_URL & QUEUE_MODE=bullmq)
pnpm dev:worker
```

## Quality Assurance & Testing

All unit and PostgreSQL integration tests run self-contained via `@electric-sql/pglite` without requiring external database daemons:
```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

## Staging & Production Deployment

### Topology
- **Vercel (`apps/web`):** Deploy using `apps/web/vercel.json`. Set `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_MINIAPP_URL`, `DATABASE_URL`, `BOT_TOKEN` (server-only), `DELIVERY_ENCRYPTION_KEY`, `ADMIN_SESSION_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, and `SUPPLIER_WEBHOOK_SECRET`.
- **Railway (`apps/bot`, `apps/worker`):** Deploy separate services using `Dockerfile.bot` and `Dockerfile.worker` connected to managed PostgreSQL (Supabase) and Redis.
- **Health Checks:** `GET /api/health` verifies database connectivity and exposes non-sensitive adapter/safety state (`200 OK` healthy, `503` degraded).

### Database Backup Instructions (Supabase / PostgreSQL)
1. Enable Point-in-Time Recovery (PITR) and automated daily snapshots in Supabase.
2. Before any schema migration or production release, take a manual logical backup:
   ```bash
   pg_dump "$DIRECT_URL" --format=custom --no-owner --file="backup_$(date +%Y%m%d_%H%M%S).dump"
   ```
3. Store `DELIVERY_ENCRYPTION_KEY` in an offline vault/secret manager; encrypted order deliveries cannot be decrypted without the matching key version.

### Production Activation Checklist (Requires Explicit Owner Approval)
1. Confirm `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, and `pnpm build` all pass.
2. Obtain official Stock Lara supplier API documentation and populate `HttpStockLaraAdapter` (`StockLaraVerifiedApiSpec`) with verified endpoints and response schemas.
3. Generate fresh production secrets (`DELIVERY_ENCRYPTION_KEY`, `ADMIN_SESSION_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `SUPPLIER_WEBHOOK_SECRET`).
4. Verify at least one authorized product has `resaleAuthorized=true` in the Admin Console.
5. Only after explicit approval, set `SUPPLIER_API_DOCS_VERIFIED=true`, `SUPPLIER_ADAPTER_MODE=http`, `ENABLE_LIVE_SUPPLIER_PURCHASES=true`, and `ENABLE_LIVE_PAYMENTS=true`.

### Rollback Procedure
1. **Immediate Kill Switch:** Set `ENABLE_LIVE_PAYMENTS=false` and `ENABLE_LIVE_SUPPLIER_PURCHASES=false` in Railway/Vercel and restart services to immediately halt new charges and upstream purchases while preserving order tracking and refunds.
2. **Application Rollback:** Redeploy the previous healthy Vercel deployment and Railway container image tag.
3. **Database Rollback:** Restore from the pre-release `pg_dump` or Supabase PITR timestamp if a migration introduced incompatible data changes:
   ```bash
   pg_restore --clean --if-exists --no-owner --dbname="$DIRECT_URL" backup_YYYYMMDD_HHMMSS.dump
   ```
