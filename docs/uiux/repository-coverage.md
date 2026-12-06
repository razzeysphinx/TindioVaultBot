# Repository Coverage Audit — Phase 01 Baseline

- **Baseline Commit:** `43330f2c397afd4768e16ea20df315e8c0373994` (`master`)
- **Total Tracked Files:** 147
- **Secret Discipline:** Local `.env` and `fixtures/local/` excluded from audit and AI context.

| Path | Status | Reason |
|---|---|---|
| `.dockerignore` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `.env.example` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `.github/workflows/ci.yml` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `.gitignore` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `AGENTS.md` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `ARCHITECTURE.md` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `AUDIT.md` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `DESIGN.md` | `reviewed` | Directly inspected before Phase 01 edits |
| `Dockerfile.bot` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `Dockerfile.web` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `Dockerfile.worker` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `README.md` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `STOCK_LARA_INTEGRATION.md` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `TASKS.md` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `TindioVaultBot_Phase2_Implementation_Pack.md` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/bot/package.json` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/bot/src/bot.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/bot/src/index.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/bot/tsconfig.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/next-env.d.ts` | `generated/lockfile` | Lockfile / generated framework or migration metadata |
| `apps/web/next.config.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/package.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/postcss.config.mjs` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/admin/login/page.tsx` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/web/src/app/admin/page.tsx` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/audit-logs/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/auth/login/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/auth/logout/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/auth/me/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/categories/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/customers/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/orders/[id]/reconcile/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/orders/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/overview/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/products/[id]/route.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/web/src/app/api/admin/products/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/refunds/[id]/process/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/refunds/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/reports/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/settings/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/supplier/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/support/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/transactions/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/admin/users/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/health/route.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/web/src/app/api/miniapp/bootstrap/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/cart/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/checkout/dev-simulate/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/checkout/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/dev-session/route.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/web/src/app/api/miniapp/orders/[id]/delivery/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/orders/[id]/refund/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/orders/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/products/[id]/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/products/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/support/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/miniapp/terms/accept/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/api/supplier/webhook/route.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/web/src/app/api/telegram/webhook/route.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/app/globals.css` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/app/layout.tsx` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/web/src/app/miniapp/page.tsx` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/app/page.tsx` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/web/src/components/admin/admin-shell.tsx` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/components/admin/catalog-panel.tsx` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/components/admin/governance-panel.tsx` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/components/admin/operations-panel.tsx` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/components/admin/overview-panel.tsx` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/components/admin/types.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/components/miniapp/miniapp-shell.tsx` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/components/miniapp/types.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/components/ui/badge.tsx` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/components/ui/button.tsx` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/components/ui/card.tsx` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/components/ui/dialog.tsx` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/components/ui/input.tsx` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/components/ui/skeleton.tsx` | `reviewed` | Directly inspected before Phase 01 edits |
| `apps/web/src/lib/server-auth.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/src/lib/utils.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/tailwind.config.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/web/tsconfig.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/web/vercel.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/worker/package.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/worker/src/index.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/worker/src/locks.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/worker/src/notifications.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/worker/src/outbox.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/worker/src/queues.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/worker/src/stock-lara-sync.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `apps/worker/src/worker.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `apps/worker/tsconfig.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `docker-compose.yml` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `eslint.config.mjs` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `package.json` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/package.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/config/env.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/index.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/pricing/pricing-engine.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/security/admin-auth.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/security/rate-limit.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/security/rbac.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/security/redact.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/security/telegram-auth.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/services/analytics.service.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/services/audit.service.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/services/cart.service.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/services/catalog.service.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/services/fulfillment.service.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/services/inventory-policy.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/services/order.service.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/services/payment.service.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/services/refund.service.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/services/support.service.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/supplier/credentials.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/supplier/factory.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/supplier/http-adapter.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/supplier/mock-adapter.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/core/src/supplier/resilience.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/supplier/stock-lara-adapter.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/src/supplier/types.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/core/tsconfig.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/db/package.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/db/prisma/migrations/0001_init/migration.sql` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/db/prisma/migrations/0002_stock_lara_phase2/migration.sql` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/db/prisma/migrations/migration_lock.toml` | `generated/lockfile` | Lockfile / generated framework or migration metadata |
| `packages/db/prisma/schema.prisma` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/db/src/client.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/db/src/crypto.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/db/src/index.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/db/src/pglite-server.ts` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `packages/db/src/seed.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `packages/db/tsconfig.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `playwright.config.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `pnpm-lock.yaml` | `generated/lockfile` | Lockfile / generated framework or migration metadata |
| `pnpm-workspace.yaml` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `railway.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `railway.worker.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `scripts/stock-lara-probe.mjs` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `tests/e2e/e2e-server.mjs` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `tests/e2e/platform.e2e.spec.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `tests/integration/bot-payments.integration.test.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `tests/integration/bullmq-redis.integration.test.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `tests/integration/platform.integration.test.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `tests/unit/core-security-pricing.test.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `tests/unit/stock-lara-adapter.test.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
| `tsconfig.base.json` | `structural-only` | Indexed in git tree; protected outside Phase 01 UI foundation scope |
| `vitest.config.ts` | `reviewed` | Reviewed in session prior to or during Phase 01 preflight |
