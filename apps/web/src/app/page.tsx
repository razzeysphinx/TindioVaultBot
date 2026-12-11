import Link from "next/link";
import {
  ArrowRight, Clock3, KeyRound, MessageCircle, ShieldCheck, ShoppingBag, Star
} from "lucide-react";

export const dynamic = "force-dynamic";

function publicBotUrl(): string | null {
  const name = process.env.TINDIOVAULT_PUBLIC_BOT_USERNAME?.trim().replace(/^@/, "") ?? "";
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(name) || !/bot$/i.test(name)) return null;
  return `https://t.me/${name}`;
}

const steps = [
  { icon: ShoppingBag, title: "Choose a product", text: "Browse the available catalog in Telegram. Check the price, stock and delivery type before ordering." },
  { icon: Star, title: "Pay with Telegram Stars", text: "Review your total and confirm the payment inside Telegram when checkout is available." },
  { icon: KeyRound, title: "Receive your purchase", text: "Find your delivery or track a pending order in My Orders." }
];
const questions = [
  { q: "How do I shop?", a: "Open our Telegram bot, select Products or Open Store, then choose an available item. Your order history stays with your Telegram account." },
  { q: "What is the difference between instant and manual delivery?", a: "Instant items are intended for automated delivery after verified payment. Manual items need additional processing; check My Orders for updates. Actual delivery depends on availability and order processing." },
  { q: "How do payments work?", a: "Eligible digital purchases inside the Telegram store use Telegram Stars (XTR). The store will show your total before payment. If checkout is paused, do not send money to anyone claiming to take payment for us." },
  { q: "Where can I get help with an order?", a: "Open Support or use /paysupport in the official Telegram bot for payment questions and refund requests. Never post purchased codes in public chats." }
];

export default function HomePage() {
  if (process.env.TINDIOVAULT_OWNER_PILOT === "true") {
    return (
      <main className="mx-auto max-w-lg px-6 py-16 text-ink">
        <h1 className="text-2xl font-semibold">TindioVault private pilot</h1>
        <p className="mt-3 text-ink-secondary">This store is restricted to its owner during a purchase trial.</p>
      </main>
    );
  }
  if (process.env.TINDIOVAULT_HOSTED_TEST === "true") {
    return (
      <main className="mx-auto max-w-lg px-6 py-16 text-ink">
        <h1 className="text-2xl font-semibold">TindioVault private test store</h1>
        <p className="mt-3 text-ink-secondary">
          Invite-only testing. Demo products only. Payments are disabled. Open the store from your approved Telegram test bot.
        </p>
      </main>
    );
  }
  const botUrl = publicBotUrl();
  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-surface focus:p-3">Skip to content</a>
      <header className="border-b border-hairline bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-8">
          <Link href="/" aria-label="TindioVault home" className="inline-flex min-h-[44px] items-center gap-2.5 font-semibold tracking-tight">
            <span className="grid h-10 w-10 place-items-center rounded-lg border border-hairline bg-[var(--accent-soft)] text-accent"><ShieldCheck aria-hidden="true" className="h-5 w-5" /></span>
            <span className="text-xl">Tindio<span className="text-accent">Vault</span></span>
          </Link>
          <nav aria-label="Website navigation" className="flex flex-wrap items-center gap-4 text-sm font-medium text-ink-secondary">
            <a className="inline-flex min-h-[44px] items-center hover:text-ink" href="#how-it-works">How it works</a>
            <a className="inline-flex min-h-[44px] items-center hover:text-ink" href="#help">Help</a>
          </nav>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <section aria-labelledby="hero-title" className="grid items-center gap-8 py-12 sm:py-16 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16 lg:py-24">
          <div className="min-w-0">
            <p className="mb-4 text-sm font-semibold text-accent">Your digital marketplace on Telegram</p>
            <h1 id="hero-title" className="max-w-xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl lg:text-6xl">Digital access.<br /><span className="text-accent">Made simple.</span></h1>
            <p className="mt-5 max-w-lg text-base leading-relaxed text-ink-secondary sm:text-lg">Discover digital products, review your purchase, and track delivery in one convenient Telegram store.</p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              {botUrl ? (
                <a href={botUrl} className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg bg-accent px-5 py-3 text-sm font-semibold text-[var(--accent-text)] hover:bg-accent-hover">
                  <MessageCircle aria-hidden="true" className="h-5 w-5" /> Open store on Telegram <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </a>
              ) : (
                <p role="status" className="max-w-sm rounded-lg border border-hairline bg-surface px-4 py-3 text-sm text-ink-secondary">Our official Telegram store link is not available yet. Please check back.</p>
              )}
              <a href="#how-it-works" className="inline-flex min-h-[48px] items-center rounded-lg border border-hairline bg-surface px-5 text-sm font-semibold hover:bg-subtle">See how it works</a>
            </div>
            <p className="mt-4 text-sm text-ink-muted">Checkout and order availability are confirmed inside the store.</p>
          </div>
          <div className="min-w-0 rounded-[var(--tv-radius)] border border-hairline bg-surface p-5 sm:p-7" aria-label="What to expect in the store">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">The TindioVault experience</p>
            <h2 className="mt-2 text-xl font-semibold tracking-tight">Know what happens next.</h2>
            <div className="mt-5 divide-y divide-hairline">
              {[
                { icon: ShoppingBag, title: "Clear product information", body: "Price, stock and delivery type shown before ordering." },
                { icon: Clock3, title: "Delivery updates", body: "Instant and manual items are identified separately." },
                { icon: ShieldCheck, title: "Private order history", body: "Access your purchases and support through your Telegram account." }
              ].map(({ icon: Icon, title, body }) => (
                <div key={title} className="flex gap-3 py-4 first:pt-0 last:pb-0">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-subtle text-accent"><Icon aria-hidden="true" className="h-5 w-5" /></span>
                  <div className="min-w-0"><h3 className="text-sm font-semibold">{title}</h3><p className="mt-1 text-sm leading-relaxed text-ink-secondary">{body}</p></div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="steps-title" className="scroll-mt-6 border-t border-hairline py-10 sm:py-14">
          <h2 id="steps-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">Three steps to your purchase</h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-3">
            {steps.map(({ icon: Icon, title, text }, index) => (
              <li key={title} className="min-w-0 rounded-[var(--tv-radius)] border border-hairline bg-surface p-5">
                <div className="flex items-center justify-between"><Icon aria-hidden="true" className="h-6 w-6 text-accent" /><span className="font-mono text-sm tabular-nums text-ink-muted">0{index + 1}</span></div>
                <h3 className="mt-5 font-semibold">{title}</h3><p className="mt-2 text-sm leading-relaxed text-ink-secondary">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="help" aria-labelledby="faq-title" className="scroll-mt-6 grid gap-6 border-t border-hairline py-10 sm:py-14 lg:grid-cols-[1fr_1.6fr]">
          <div><h2 id="faq-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">Good to know</h2><p className="mt-2 text-sm text-ink-secondary">A few answers before your first order.</p></div>
          <div className="divide-y divide-hairline rounded-[var(--tv-radius)] border border-hairline bg-surface px-4 sm:px-6">
            {questions.map(({ q, a }) => (
              <details key={q} className="py-1">
                <summary className="min-h-[48px] cursor-pointer py-3 text-sm font-semibold leading-relaxed">{q}</summary>
                <p className="pb-4 text-sm leading-relaxed text-ink-secondary">{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <footer className="border-t border-hairline bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-sm text-ink-secondary sm:px-6 lg:px-8">
          <span>TindioVault · Digital marketplace</span>
          <Link href="/admin" className="inline-flex min-h-[44px] items-center text-ink-muted hover:text-ink">Operator sign in</Link>
        </div>
      </footer>
    </div>
  );
}
