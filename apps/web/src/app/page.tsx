import Link from "next/link";
import { ShieldCheck, ShoppingBag, SlidersHorizontal, Star } from "lucide-react";

export default function HomePage() {
  return (
    <main className="min-h-screen bg-canvas text-ink">
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-hairline pb-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-hairline bg-surface">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-6 w-6 text-accent"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <circle cx="12" cy="12" r="3" />
                <path d="M12 9v-2M12 17v-2M15 12h2M7 12h2" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-ink">TindioVault</h1>
              <p className="font-mono text-xs text-ink-muted">
                DIGITAL RESELLER PLATFORM · XTR LEDGER
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-stars-bg px-3 py-1.5 font-mono text-xs font-semibold text-stars">
            <ShieldCheck className="h-4 w-4" />
            SAFE MODE · MOCK SUPPLIER
          </span>
        </header>

        <section className="mt-10 grid gap-6 md:grid-cols-2">
          <div className="flex flex-col justify-between rounded-2xl border border-hairline bg-surface p-6">
            <div>
              <div className="inline-flex items-center gap-2 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 font-mono text-xs font-semibold text-accent">
                <ShoppingBag className="h-3.5 w-3.5" />
                MODULE 2 · STOREFRONT
              </div>
              <h2 className="mt-4 text-2xl font-semibold tracking-tight text-ink">
                Telegram Mini App Storefront
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Mobile-first digital catalog with verified resale authorization filtering, Telegram
                Stars (XTR) checkout validation, encrypted credential reveal, and support tickets.
              </p>
            </div>
            <div className="mt-6">
              <Link
                href="/miniapp"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[var(--accent-primary)] px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-95"
              >
                <Star className="h-4 w-4" />
                Open Mini App Storefront
              </Link>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-hairline bg-surface p-6">
            <div>
              <div className="inline-flex items-center gap-2 rounded-md border border-hairline bg-subtle px-2.5 py-1 font-mono text-xs font-semibold text-ink-secondary">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                MODULE 5 · OPERATIONS
              </div>
              <h2 className="mt-4 text-2xl font-semibold tracking-tight text-ink">
                Administration & Profit Console
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Role-based console for estimated vs realized profitability, supplier catalog sync,
                resale authorization approvals, uncertain-order reconciliation, and Stars refunds.
              </p>
            </div>
            <div className="mt-6">
              <Link
                href="/admin"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-hairline bg-surface px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-subtle"
              >
                Open Admin Dashboard
              </Link>
            </div>
          </div>
        </section>

        <footer className="mt-10 rounded-xl border border-hairline bg-surface p-5">
          <div className="grid gap-4 text-xs text-ink-secondary sm:grid-cols-3">
            <div>
              <p className="font-mono font-semibold uppercase tracking-wider text-ink">
                Payment Invariant
              </p>
              <p className="mt-1">
                Supplier orders never execute prior to verified Telegram Stars payment confirmation.
              </p>
            </div>
            <div>
              <p className="font-mono font-semibold uppercase tracking-wider text-ink">
                Idempotency & Reconciliation
              </p>
              <p className="mt-1">
                Uncertain supplier timeouts never auto-retry purchases before upstream lookup.
              </p>
            </div>
            <div>
              <p className="font-mono font-semibold uppercase tracking-wider text-ink">
                Resale Authorization
              </p>
              <p className="mt-1">
                Catalog items require explicit verified resale authorization before listing.
              </p>
            </div>
          </div>
        </footer>
      </div>
    </main>
  );
}
