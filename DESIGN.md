# DESIGN.md — TindioVault Design System

Grounded in principles from `ui-ux-pro-max-skill`, `awesome-design-md`, `pbakaus/impeccable`, and `leonxlnx/taste-skill`.

## 1. Creative Direction: "Vault Paper & Graphite Instruments"

TindioVault sells verified digital products and credentials. The interface should feel like a precision ledger and vault instrument: crisp neutral surfaces, hairline borders, high-contrast ink typography, tabular financial figures, and restrained semantic color reserved strictly for status, trust verification, and primary actions.

- **Anti-Slop Rules:**
  - No purple-to-indigo marketing gradients or decorative blobs.
  - No cards nested inside cards; separate groups with `1px` hairlines (`--border`) or quiet tonal steps (`--surface-subtle`).
  - No hollow filler copy ("seamless experience", "unlock the power"). Use concrete labels: stock counts, Stars price, delivery SLA, profit margin.
  - Flat surfaces by default; subtle elevation only on interactive controls, sticky bars, and active overlays.

## 2. Color Roles & Tokens

### Admin Dashboard (Desktop/Tablet Instrument Polarity — Crisp Light with Graphite Header/Sidebar Option)
- `--bg-canvas`: `#f8fafc` (Slate 50 — quiet neutral canvas)
- `--bg-surface`: `#ffffff` (Pure instrument card/table surface)
- `--bg-subtle`: `#f1f5f9` (Recessed segmented tracks, table headers)
- `--text-primary`: `#0f172a` (Slate 900 — >= 12:1 contrast on white)
- `--text-secondary`: `#475569` (Slate 600 — >= 7:1 contrast on white)
- `--text-muted`: `#526176` (Slate 600+ — >= 5.9:1 contrast on white)
- `--border`: `#dce3e8` (1px crisp hairline)
- `--accent-primary`: `#0f766e` (Deep Teal / Patina — authoritative financial primary, >= 5.4:1 with white text)
- `--accent-primary-hover`: `#0d625b`
- `--status-verified`: `#047857` / bg `#ecfdf5` (Emerald — fulfilled, verified resale, active)
- `--status-stars`: `#92400e` / bg `#fffbeb` (Amber Gold — Telegram Stars `XTR` badges, pending reconciliation, low-stock warning; high-contrast on `#fffbeb` and `#ffffff`)
- `--status-danger`: `#be123c` / bg `#fff1f2` (Crimson/Vermilion — failed order, blocked, outage, unauthorized)

### Telegram Mini App (Scheme-Adaptive Controlled Storefront)
The Mini App selects between controlled high-contrast light and dark Vault Paper palettes driven by Telegram WebApp `colorScheme` and `themeChanged` events (falling back to OS `prefers-color-scheme` outside Telegram), rather than mixing arbitrary custom host `--tg-theme-*` foreground/background hues that may fail contrast.

## 3. Typography & Hierarchy

- **UI Sans:** `Plus Jakarta Sans` / `Inter` / system-ui fallback.
- **Mono / Machine & Money:** `JetBrains Mono` / `ui-monospace` with `font-variant-numeric: tabular-nums` for:
  - Order IDs (`TV-2026-...`), SKUs, charge IDs
  - Telegram Stars (`XTR`) amounts and USD costs/margins
  - Stock counts and timestamps
- **Scale:**
  - Page title: `1.5rem` (24px), weight `600`, tracking `-0.02em`
  - Section heading: `1.0625rem` (17px), weight `600`
  - Body: `0.875rem` (14px), line-height `1.5`
  - Dense table / badge mono: `0.75rem` (12px), floor `11px` for micro tags

## 4. Layout, Spacing & Touch Discipline

- **Minimum Tap Target:** Shared mobile interactive controls (`Button`, `Input`, `Select`, dialog Close, bottom nav items, ProductCard title link) enforce `>= 44px` height on mobile viewports (`>= 8px` gap between adjacent targets); remaining bespoke mini-app controls (cart steppers/filter chips) are tracked for subsequent phases.
- **Equal Content Edges:** `16px` horizontal gutter on mobile (`390px`), `24px` on tablet (`768px`), `32px` max-width `1360px` container on desktop (`1280px+`).
- **Mini App Bottom Navigation:** Sticky safe-area-aware bottom tab bar (`Home`, `Catalog`, `Cart`, `Orders`, `Support`) with live cart badge and zero horizontal overflow.
- **Admin Navigation:** Collapsible responsive sidebar on desktop (`>= 1024px`) transitioning cleanly to a slide-over drawer on tablet/mobile (`390px`/`768px`). Tables wrap inside horizontal scroll regions or responsive stacked rows on narrow viewports so the page itself never overflows horizontally.

- **Required Domain State Indicators:**
  - Delivery speed badge cleanly separates **`Instant`** (automated key/voucher return) from **`Manual`** (`pending_manual` fulfillment queued for operator reconciliation) without flashy gradients.
  - Stock availability displays **`Unlimited`** (`supplierStockUnlimited=true`) vs explicit numeric units remaining (`tabular-nums`), and clearly flags **`SUPPLIER_PROCESSING`** orders awaiting manual supplier completion.
  - Initial live supplier mode constrains Mini App & Bot checkout inputs cleanly to `qty = 1` and single-item cart submission while displaying `@username` fulfillment notice where applicable.

## 5. Required Interactive States

Every data-driven screen in both Mini App and Admin Dashboard MUST implement all four states:
1. **Loading:** Structural skeleton placeholders matching card/table geometry (no full-screen spinners blocking layout).
2. **Empty:** Plain statement of why it's empty + one clear action (e.g., "Clear filters" or "Browse verified products").
3. **Error:** Specific failure message + working Retry button + support/admin reference.
4. **Success / Feedback:** Inline confirmation banner or toast + deterministic receipt/status badge.

## 6. Accessibility Checklist

- WCAG 2.1 AA contrast (`>= 4.5:1` normal text, `>= 3:1` large text/UI icons).
- Visible focus ring (`2px solid var(--accent-primary)` with `2px` offset) on keyboard focus.
- Proper `<button>` / `<a>` semantics, `aria-label` on icon-only controls, `aria-live="polite"` on cart/status updates, and `alt` attributes on media.
- Mini App layout verified via headless Chromium across `320px–1440px` (`320, 375, 390, 430, 768, 1024, 1280, 1440`) in light and dark schemes; Admin verified across `390×844`, `768×1024`, and `1280×800` (expanding Admin widths and performing real Telegram client WebView testing are tracked in later phases).

## 7. Phase 01 implementation decisions (2026-12-06)

- The Mini App frame owns the palette; Telegram `colorScheme` and `themeChanged` select light/dark Vault Paper variants. Outside Telegram, OS preference is the fallback. Arbitrary custom host hues are not mixed into semantic text/background pairs in this phase. Admin remains light. `globals.css` is the canonical actual color values; the light muted text token is `#526176` and Stars text is `#92400e`.
- Radix dialogs within the Mini App mount into its theme scope. Admin dialogs still mount into the normal document. Preserve keyboard and screen-reader semantics, visible focus, Escape and focus restoration. Dialogs must fit within the available viewport and safe areas.
- CSS safe-area values account for Telegram system/content and native browser insets; fixed navigation reserves equivalent bottom space. Verify on actual mobile clients, not only browser simulation. Global horizontal overflow is no longer hidden to conceal layout defects.
- Use semantic text/background/border colors for status, skeletons and selected filters. Use sentence-case badges; no color-only statuses. Shared mobile interactive controls are at least 44px tall; desktop admin may use denser controls when appropriate. Reduced-motion preference disables nonessential animation.
- No new fonts, icon packages, images, backend calls or business rules in Phase 01. Checkout, supplier contracts and authenticated delivery remain unchanged. Public website, auth/bootstrap orchestration, product discovery, payment UI and admin workflows are subsequent phases.

## Phase 02 — Public entry and native bot navigation
- Public page: customer-oriented, no development internals, no unsupported guarantees, no fabricated inventory or prices. Primary CTA opens the verified Telegram bot. If unset, expose an honest unavailable state rather than a guessed URL.
- Native bot: Open Store (HTTPS Mini App) first when configured; Products, My Orders, Support and Terms remain directly available. Search and Categories live in the product browser. Keep all legacy callback handlers compatible.
- Search pagination must preserve the filter; callbacks fit 64 UTF-8 bytes. Long terms receive a refine action. /cancel cancels pending input only, not orders or payments.
- Keep admin access authenticated and discreet. Checkout remains in Telegram; no external payment mechanism added.

## Phase 03 — Mini App session and navigation architecture
- Phase 03: authenticate only after SDK readiness or explicit dev-only fallback. Storefront bootstrap is independent of orders/support. Use local loading/error/retry states, never fake zero counts, and preserve existing navigation labels. Session data remains in memory.

## Phase 04 — Catalog and product discovery
- Catalog uses visible search, category controls with `aria-pressed`, stock filter, sort, server-driven result count and Previous/Next. Changing filters resets page to 1. Preserve filters across tab changes; entering via a home category resets other filters. No stale rows under a new query. Errors retry the same request, and empty results provide recovery actions.
- Product cards use title as the details action, visible XTR price, explicit delivery and inventory facts, one Add action and 44px touch targets. No unsupported logos, product imagery, artificial ratings or discounts.
- Product detail prioritizes price, delivery type, stock, description, redemption and warranty. Never accept terms on the customer's behalf. Keep payment and supplier flags untouched.

## Phase 05 — Cart, checkout, and payment feedback
- Cart separates line-item management (`44x44px` steppers/remove buttons, explicit delivery badges) from the order summary (exact unit/total Stars calculations, single-unit live limit, inline Terms acceptance scroll box with visible `Accept Terms` button when unaccepted, and primary `Checkout` CTA).
- Payment feedback stays neutral until backend proof: client `openInvoice` outcomes (`paid`, `pending`, `cancelled`, `failed`, `unknown`) never claim verification; `cancelled`/`failed` unlock retries using the same idempotency key for the unchanged review, while uncertain/pending checkouts hold further checkout actions behind explicit status polling (`GET /api/miniapp/orders/[id]/status`).
- Checkout alerts are specific and actionable (directing customers to `My Orders`, cart retry, or support) and never invent or promise delivery timelines.

## Phase 06 — Orders, private delivery, and support
- Order History follows a purchase-library pattern using plain customer status vocabulary (`Awaiting payment`, `Expired`, `Payment verified`, `Preparing delivery`, `Processing delivery`, `Delivered`, `Under review`, `Delivery issue`, `Refund requested`, `Refunded`, `Status unavailable`) instead of raw internal enum codes or internal `failureReason` details.
- Customer API responses (`GET /api/miniapp/orders`, `POST /api/miniapp/checkout`, `GET/POST /api/miniapp/support`, `GET /api/miniapp/orders/[id]/delivery`) minimize exposed fields and send `Cache-Control: private, no-store`; support tickets verify order ownership server-side without revealing linked order internals or internal sender IDs.
- Order-linked support preserves order context when transitioning from Order History without clearing held checkouts or overpromising automated refunds, guaranteed delivery windows, or instant operator replies; refunded/in-review eligibility respects backend rules.
- Private delivery views escape payloads as text (`select-text`), await explicit `navigator.clipboard.writeText` resolution before confirming `Copied`, remind customers about clipboard persistence, clear unlocked payloads on close or `visibilitychange` (`hidden`), and state the 30-order recent history limit honestly (`Recent orders (up to 30)`).

## Phase 07 — Admin dashboard foundation
- Operator workspace organizes all 12 destinations into 4 task-oriented groups (`Workspace`, `Commerce`, `Finance`, `Administration`) in `admin-navigation.tsx`, gated by RBAC permissions.
- Mobile drawer uses Radix modal `Dialog` with trapped keyboard focus, desktop-breakpoint auto-close (`>= 1024px`), explicit focus restoration to the menu trigger when visible (`Escape`), and drawer dismissal on failed sign-out so alerts remain visible and announced.
- Overview (`OverviewAttention`) surfaces operational readiness and a read-only attention queue (`Needs attention` including open support tickets, duplicate payments, manual deliveries, refunds, review orders, and low stock; zero write side effects on overview navigation) above financial metrics.
- Operational readiness explicitly separates configured env/DB flags (`Configured — not ready` / `Disabled`) from backend point-in-time gate verification (`Payment readiness` -> `Ready` + `Payment gates passed`), and notes that the web process circuit state may differ from the worker.
- Overview metrics clearly frame profit figures as pre-settlement estimates (`Net profit estimate`, `Estimated net operating profit`, danger styling below zero); the volume chart displays `Order volume (XTR)` by order creation date for at most the most recent 14 active dates in the selected period with zero values left at zero and an accessible `<details>` value breakdown.
- Period switches (`7`, `30`, `90` days) abort stale requests and hide prior-period KPIs while loading; same-period refresh errors keep prior data visibly marked out of date (`Showing previously loaded data. It may be out of date.`); `GET /api/admin/overview` projects only minimal `recentOrders` fields and returns `Cache-Control: private, no-store`.

## Phase 08 — Admin operator workflows
- Admin operator panels (`CatalogPanel`, `OperationsPanel`, `GovernancePanel`) share a common panel lifecycle and write-guard foundation (`admin-panel-state.tsx`: `useAdminRead`, `useAdminActions`, `PanelStatus`) separating initial/errored reads (`loading`, `error` with `Retry records` and hidden tables) from empty datasets (`ready` with `"Records loaded. Refresh to check for changes."`) and enforcing single in-flight per-panel write locking.
- Search inputs and status filters across catalog, orders, transactions, refunds, customers, support, audit logs, and RBAC users explicitly document local loaded-record scope (`Search applies to the records returned by the server, not the entire database.` / `Showing X of Y ...`) and discard stale search responses on query or tab changes (`key={activeTab}` + monotonic request sequence); `CatalogPanel` uses a responsive single-column mobile / `sm:grid-cols-[minmax(0,1fr)_auto]` toolbar so search and filter controls stack cleanly at narrow widths (`320px`/`390px`) without overlap.
- Data tables wrap wide content in keyboard-focusable (`tabIndex={0}`), labeled `role="region"` horizontal scroll containers with explicit `<th scope="col">` headers and zero horizontal page overflow across `320px–1440px`; sensitive or mutating actions (authorization revoke/grant, publish/hide, order reconciliation, refund approval/rejection, ticket replies/resolutions, customer suspend/reinstate, supplier sync/pause, operator creation/role edits, business settings updates) require explicit operator confirmations (`window.confirm` and/or required review/evidence notes) and show target identifiers cleanly.
- Operational status labels distinguish configured env/DB flags from actual runtime readiness (`Unavailable` / `Worker heartbeat timestamp unavailable`, queued `http` sync vs inline `mock` sync), while product resale authorization (`resaleAuthorized` + mandatory audit evidence note leaving `isActive: false`) and storefront publication (`Publish`/`Hide`) remain separate actions with `http` supplier stock locked read-only and finite numeric validation enforced on edits.
- Refund execution is fail-closed in both core (`processRefundRequest` requires `livePaymentsEnabled` and `telegramRefundFn` for real Telegram Stars charge IDs prior to CAS `claim`, whereas non-live/dev charges stay isolated to mock testing) and UI (approval disabled on `UNCERTAIN` / `SUPPLIER_PROCESSING` orders); financial, transaction, and refund statuses render backend state without blind retries, `reports` day windows clamp to `1..365` with `private, no-store`, invalid `/api/admin/supplier` actions return `400 INVALID_SUPPLIER_ACTION`, and Settings keeps `termsText` read-only (`Terms editing requires a versioned release; contact the owner.`).

## Phase 09 — Final regression and controlled release
- Continuous Integration (`.github/workflows/ci.yml`) splits into two required jobs (`verify` for lint, typecheck, unit/PostgreSQL tests excluding Redis, Next.js build, and Playwright Chromium suite; `postgres-redis-worker` with disposable `postgres:16` and `redis:7` service containers, tracked migrations via `db:deploy`, and `TINDIOVAULT_REQUIRE_REDIS_TESTS=true`) with live payment/supplier gates forced `false` / `mock`.
- Server-rendered `/admin` (`apps/web/src/app/admin/page.tsx`) verifies active `AdminUser` DB state and fetches live DB role/permissions per request, redirecting disabled/revoked sessions to `/admin/login`.
- `PATCH /api/admin/settings` freezes unversioned `termsText` edits server-side (`409 TERMS_VERSION_REQUIRED`) and strips `termsText` from persistence and audit details until a versioned terms publication and acceptance workflow is approved.
- Shared `jsonError` sets `Cache-Control: private, no-store` on all error responses, and the explicit non-production dev bypass in `requireMiniAppUser` enforces the same `isBlocked` check (`403 USER_BLOCKED`) as signed Telegram sessions.
- Mobile `OverviewPanel` (`View all` control) uses a `44x44px` minimum touch target (`min-h-[44px] min-w-[44px]`), verified alongside WCAG AA contrast, 200% zoom reflow (`640px`), keyboard focus rings, and `prefers-reduced-motion`.
