# TindioVaultBot — Automated Digital-Product Reseller Platform

TindioVault is an automated Telegram digital-product reseller platform under TindioVault's own branding, inspired by `@STOCK_lara_bot` and architected for authorized Stock Lara supplier integration.

> **Production Safety Gates (Active by Default):**
> - `ENABLE_LIVE_PAYMENTS="false"` — Real Telegram Stars (`XTR`) invoicing is disabled until tests pass and the owner explicitly approves activation.
> - `ENABLE_LIVE_SUPPLIER_PURCHASES="false"` & `SUPPLIER_ADAPTER_MODE="mock"` — No live upstream purchases occur until verified Stock Lara API documentation (`SUPPLIER_API_DOCS_VERIFIED="true"`) is configured.
> - **Verified Resale Gate:** Synced products default to `resaleAuthorized=false` and `isActive=false` until explicitly approved in `/admin`.

The owner completed the [single-sale private runtime pilot on 2026-12-12](docs/production/OWNER_PILOT_ACTIVATION_2026-12-12.md): one Claude product/unit, one verified 78-Star payment, one supplier purchase recorded at USD 0.75, encrypted delivery and owner retrieval. The owner privately confirmed the product works. The [status-refresh correction](docs/production/POST_PILOT_STATUS_REFRESH_VERIFICATION.md) is now deployed on both services at `906fc77`.

The owner subsequently authorized the [initial public storefront release](docs/production/PUBLIC_STOREFRONT_RELEASE_2026-12-12.md), deployed on Web and Worker at `933eeca`. Its verification at 18:23 Asia/Shanghai found 63 real supplier products listed, 57 in stock, working catalog/support screens at 390px and 1280px, and Internet admin routes disabled. Supplier test inventory remained hidden; 236 tests and all four CI jobs passed. Payments and supplier purchases were held pending further owner authorization. The permanent pilot grant and financial history remain intact. Defaults/templates/CI stay live-off; this is not a permanent activation instruction.

The [base MVP automation and notification release](docs/production/MVP_AUTOMATION_NOTIFICATIONS_2026-12-12.md) at `6138ae3` introduced floating, swipeable/dismissible Mini App notices, durable support notifications and private read-only `/status` and `/reviews` commands. All 255 tests, production build and four CI jobs passed. Live checks covered six viewport/theme combinations and Telegram-acknowledged owner-only support notifications.

**Public sales are enabled following the owner's explicit authorization on 2026-12-12.** [Activation verification](docs/production/PUBLIC_SALES_ACTIVATION_2026-12-12.md) records the audited database change at 20:52 Asia/Shanghai, both runtime financial gates, fresh balance/Worker checks and enabled storefront purchase controls. Per-order funding and stock checks remain enforced; listings do not guarantee wallet coverage. Public admin, Telegram ledger reads and incoming supplier webhooks remain disabled. No new purchase was made during activation, and no credentials, schema or template defaults changed.

The [bot category release](docs/production/BOT_PRODUCT_GROUPS_AND_TELEGRAM_SPACES_2026-12-12.md) at `973122d` added two-column product-family browsing, variant lists and stock/price filters, with 278 tests and four CI jobs passing. Updates/community links are optional and hidden until configured; no public channel publisher is enabled.

The [numbered product list](docs/production/BOT_LEFT_ALIGNED_LIST_VERIFICATION_2026-12-13.md) at `cc75c9e` was deployed and passed 280 tests/four CI jobs, then superseded at the owner's request. **Directly clickable product buttons are restored**, with Web pinned to `973122d` and Worker retained at `6138ae3`. [Restoration evidence](docs/production/BOT_CLICKABLE_BUTTONS_RESTORATION_2026-12-13.md) records the preserved channel link, live sales and validation results. Send `/start` → Products → a category for the current layout.

The bot's Stock Updates button is now connected to [TindioVault Updates](https://t.me/TindioVaultUpdates). [Channel verification](docs/production/UPDATES_CHANNEL_CONNECTION_2026-12-13.md) confirmed the owner's channel and the existing bot's administrator/posting rights. Send `/start` to refresh the menu. Automatic channel posts are not enabled yet.

## Documentation

- [Bot product groups and Telegram spaces](docs/production/BOT_PRODUCT_GROUPS_AND_TELEGRAM_SPACES_2026-12-12.md) — family browsing, optional updates/community links and owner channel setup.
- [Bot left-aligned product list](docs/production/BOT_LEFT_ALIGNED_LIST_VERIFICATION_2026-12-13.md) — approved numbered message layout with centered selection/navigation controls and verification evidence.

- [AGENTS.md](./AGENTS.md) — Engineering rules, safety invariants, and verification standards
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Architecture diagrams, state machines, security model, and profit formula
- [STOCK_LARA_INTEGRATION.md](./STOCK_LARA_INTEGRATION.md) — Verified Stock Lara API contract, crash-risk disclosure, read-only probe guide, and GO/NO-GO checklist
- [AUDIT.md](./AUDIT.md) — Security & Phase 2 readiness audit summary
- [DESIGN.md](./DESIGN.md) — Design system tokens, accessibility rules, and UI anti-slop standards
- [TASKS.md](./TASKS.md) — Implementation roadmap and completion log

## Architecture Summary

- `packages/db` — PostgreSQL Prisma ORM schema, SQL migrations (`0001_init`, `0002_stock_lara_phase2`), AES-256-GCM delivery payload encryption, seed script (`seedProductionBaseline` + dev catalog), and embedded PGlite multi-migration test harness
- `packages/core` — Zod environment validation, secret redaction (`conn_`, `sk_`, `larastock.store`, `codes`), Telegram `initData` HMAC-SHA256 verification, Admin RBAC, pricing/profitability engine, `MockStockLaraAdapter`, verified `StockLaraAdapter` (`https://larastock.store`), and hardened domain services
- `apps/bot` — `grammY` Telegram bot (`/start` private-chat guard, catalog/categories/search with `Unlimited`/`Instant`/`Manual` labels, single-unit live Stars `XTR` invoicing, `pre_checkout_query` & `successful_payment`, private `protect_content: true` credential delivery, `/support`, `/paysupport`, `/terms`, refunds, allowlisted `/sync` & `/supplierbalance`)
- `apps/worker` — BullMQ background workers with Redis leases, distributed supplier RPS limiting, `FulfillmentOutbox` draining, attempt-free stranded order recovery, private delivery notifications, `/changes` cursor polling, reconciliation sweep, `WorkerHeartbeat`, and daily business reports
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
- **Railway (`apps/bot`, `apps/worker`):** Use separate services rooted at the repository root. In each service's Railway build settings, explicitly select the Dockerfile builder and set the Dockerfile path: `Dockerfile.bot` for Bot, `Dockerfile.worker` for Worker. If hosting Web on Railway, select `Dockerfile.web` explicitly. `railway.bot.json` and `railway.worker.json` are service-specific references; neither is an automatically discovered root config. Do not add a root `railway.json` or `railway.toml`: the former selected `Dockerfile.bot` during a Worker build despite the Worker service setting, causing `P07_PREFLIGHT_FAILED stage=FILES`. Confirm the effective Dockerfile in each service's build log and the Worker image's `/app/scripts/p06-staging-init.mjs` before any owner-controlled staging rollout. Connect services only to the intended managed PostgreSQL and Redis. Local Docker Compose binds PostgreSQL (`5432`) and Redis (`6379`) to `127.0.0.1`.
- **Health Checks:** `GET /api/health` returns minimal unauthenticated liveness (`{ ok: true }`) and detailed readiness (`livePaymentsReady`, `workerHeartbeat`, `supplierAdapter`) only to authenticated admin sessions.

### Database Backup Instructions (Supabase / PostgreSQL)
1. Enable Point-in-Time Recovery (PITR) and automated daily snapshots in Supabase.
2. Before any schema migration or production release, take a manual logical backup:
   ```bash
   pg_dump "$DIRECT_URL" --format=custom --no-owner --file="backup_$(date +%Y%m%d_%H%M%S).dump"
   ```
3. Store `DELIVERY_ENCRYPTION_KEY` in an offline vault/secret manager; encrypted order deliveries cannot be decrypted without the matching key version.

### Production Activation Checklist (Requires Explicit Owner Approval)
The default-off [owner sale pilot](docs/production/OWNER_ONLY_SALE_PILOT_VERIFICATION.md) restricts the first trial to one privately configured owner, one approved SKU and at most 78 Stars. It requires a separate reviewed activation; P07 hosted mock mode continues to reject all real payments. See the [pilot design](docs/production/OWNER_ONLY_SALE_PILOT_DESIGN.md) for its permanent one-sale reservation and limitations.

See [STOCK_LARA_INTEGRATION.md](./STOCK_LARA_INTEGRATION.md) for the full GO / NO-GO gate:
1. Confirm `pnpm build:packages`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm test:e2e` all pass.
2. Rotate any exposed Stock Lara credentials into secret manager / gitignored `.env`, then execute read-only `node --env-file=.env scripts/stock-lara-probe.mjs`.
3. Set confirmed `SUPPLIER_CURRENCY="USD"`, `SUPPLIER_BALANCE_JSON_PATH`, `SUPPLIER_API_DOCS_VERIFIED="true"`, `SUPPLIER_LIVE_CONTRACT_CONFIRMED="true"`, and `SUPPLIER_CATALOG_COMPLETE_CONFIRMED`.
4. Generate fresh production secrets (`DELIVERY_ENCRYPTION_KEY`, `ADMIN_SESSION_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `ADMIN_SEED_PASSWORD`) and HTTPS URLs.
5. Verify initial `http` catalog sync, fresh `WorkerHeartbeat`, positive supplier USD balance, and explicit `resaleAuthorized=true` approval in `/admin`.
6. Only after explicit owner approval, enable `SUPPLIER_ADAPTER_MODE="http"`, `QUEUE_MODE="bullmq"`, `ENABLE_LIVE_SUPPLIER_PURCHASES="true"`, `ENABLE_LIVE_PAYMENTS="true"`, and toggle both live switches in Admin Settings.

### Rollback Procedure
1. **Immediate Kill Switch:** Set `ENABLE_LIVE_PAYMENTS=false` and `ENABLE_LIVE_SUPPLIER_PURCHASES=false` in Railway/Vercel and restart services to immediately halt new charges and upstream purchases while preserving order tracking and refunds.
2. **Application Rollback:** Redeploy the previous healthy Vercel deployment and Railway container image tag.
3. **Database Rollback:** Restore from the pre-release `pg_dump` or Supabase PITR timestamp if a migration introduced incompatible data changes:
   ```bash
   pg_restore --clean --if-exists --no-owner --dbname="$DIRECT_URL" backup_YYYYMMDD_HHMMSS.dump
   ```

### Public website entry
Set `TINDIOVAULT_PUBLIC_BOT_USERNAME` in the web service environment to the official BotFather-confirmed bot username (without @). The homepage constructs the public `https://t.me/…` link; if omitted or invalid, it shows an unavailable message. This is a public identifier, not a bot token. The Mini App is launched through the bot's HTTPS Web App button and still requires signed Telegram initData. The operator link uses existing admin authentication. `/cancel` clears a pending bot input without cancelling any order. Keep real purchases disabled until production sign-off.
