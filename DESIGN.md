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
- `--text-muted`: `#64748b` (Slate 500 — >= 4.6:1 contrast on white)
- `--border`: `#e2e8f0` (1px crisp hairline)
- `--accent-primary`: `#0f766e` (Deep Teal / Patina — authoritative financial primary, >= 5.4:1 with white text)
- `--accent-primary-hover`: `#0d625b`
- `--status-verified`: `#047857` / bg `#ecfdf5` (Emerald — fulfilled, verified resale, active)
- `--status-stars`: `#b45309` / bg `#fffbeb` (Amber Gold — Telegram Stars `XTR` badges, pending reconciliation, low-stock warning; never use low-contrast yellow text on white)
- `--status-danger`: `#be123c` / bg `#fff1f2` (Crimson/Vermilion — failed order, blocked, outage, unauthorized)

### Telegram Mini App (Telegram Theme-Adaptive Mobile-First Storefront)
The Mini App consumes Telegram WebApp CSS variables (`--tg-theme-bg-color`, `--tg-theme-secondary-bg-color`, `--tg-theme-text-color`, `--tg-theme-hint-color`, `--tg-theme-button-color`, `--tg-theme-button-text-color`, `--tg-theme-section-bg-color`) with safe high-contrast fallbacks matching the Vault Paper & Graphite palette (both light and Telegram dark themes supported automatically).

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

- **Minimum Tap Target:** `44px × 44px` on every interactive button, chip, nav item, and quantity stepper in the Mini App and mobile Admin drawer (`>= 8px` gap between adjacent targets).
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
- All views verified via headless Chromium at `390×844` (mobile), `768×1024` (tablet), and `1280×800` / `1440×900` (desktop).
