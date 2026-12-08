"use client";
import * as React from "react";
import { Minus, Plus, RefreshCw, ShoppingCart, Star, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatXtr } from "@/lib/utils";
import type { MiniAppBootstrap, MiniAppCart, MiniAppCartItem } from "./types";

function CartQuantityControl({ item, cap, disabled, onQuantity }: {
  item: MiniAppCartItem; cap: number; disabled: boolean;
  onQuantity: (productId: string, quantity: number) => Promise<boolean>;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const lock = React.useRef(false);
  const input = React.useRef<HTMLInputElement>(null);
  const editButton = React.useRef<HTMLButtonElement>(null);
  const restoreFocus = React.useRef(false);
  React.useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing]);
  React.useEffect(() => {
    if (restoreFocus.current && !editing && !pending) {
      restoreFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing, pending]);

  function start() {
    if (disabled || !item.available || lock.current) return;
    setDraft(String(item.quantity));
    setError(null);
    setEditing(true);
  }

  function cancel() {
    setDraft(String(item.quantity));
    setError(null);
    restoreFocus.current = true;
    setEditing(false);
  }

  async function commit(focusAfter = false, fromBlur = false) {
    if (lock.current || !editing) return;
    if (!/^[1-9]\d*$/.test(draft) || !Number.isSafeInteger(Number(draft)) || Number(draft) > cap) {
      setError(`Enter a whole quantity from 1 to ${cap}.`);
      if (fromBlur) setEditing(false);
      else input.current?.focus();
      return;
    }
    const quantity = Number(draft);
    setError(null);
    restoreFocus.current = focusAfter;
    setEditing(false);
    if (quantity === item.quantity) {
      return;
    }
    lock.current = true;
    setPending(true);
    try {
      await onQuantity(item.productId, quantity);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  async function step(quantity: number) {
    if (lock.current || editing || disabled) return;
    lock.current = true;
    setPending(true);
    setError(null);
    try {
      await onQuantity(item.productId, quantity);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return <>
    <div className="flex items-center gap-1">
      <Button variant="outline" size="icon" disabled={disabled || pending || editing || item.quantity <= 1}
        aria-label={`Decrease quantity for ${item.product.title}`} onClick={() => void step(item.quantity - 1)}>
        <Minus aria-hidden="true" className="h-4 w-4" />
      </Button>
      {editing ? (
        <input ref={input} type="text" inputMode="numeric" pattern="[0-9]*" value={draft}
          aria-label={`Quantity for ${item.product.title}`} aria-invalid={Boolean(error)}
          className="h-11 w-11 rounded-lg border border-hairline bg-surface text-center text-sm font-semibold tabular-nums text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          onChange={event => { setDraft(event.target.value); setError(null); }}
          onKeyDown={event => {
            if (event.key === "Enter") { event.preventDefault(); void commit(true); }
            if (event.key === "Escape") { event.preventDefault(); cancel(); }
          }}
          onBlur={() => void commit(false, true)} />
      ) : (
        <button ref={editButton} type="button" disabled={disabled || pending || !item.available}
          aria-label={`Edit quantity for ${item.product.title}`}
          className="h-11 w-11 rounded-lg text-center text-sm font-semibold tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          onClick={start}>{item.quantity}</button>
      )}
      <Button variant="outline" size="icon" disabled={disabled || pending || editing || !item.available || item.quantity >= cap}
        aria-label={`Increase quantity for ${item.product.title}`} onClick={() => void step(item.quantity + 1)}>
        <Plus aria-hidden="true" className="h-4 w-4" />
      </Button>
    </div>
    {error && <div role="alert" className="fixed inset-x-4 bottom-20 z-40 mx-auto max-w-sm rounded-lg border border-[var(--status-danger-border)] bg-danger-bg p-3 text-sm text-danger shadow-lg">
      {error} <button type="button" className="min-h-11 px-2 font-semibold underline" onClick={() => setError(null)}>Dismiss</button>
    </div>}
  </>;
}

export function CartScreen({ cart, bootstrap, busy, checkoutHeld, hasPendingCheckout = false, onQuantity, onAccept, onCheckout, onBrowse, onRefresh }: {
  cart: MiniAppCart; bootstrap: MiniAppBootstrap; busy: boolean; checkoutHeld: boolean; hasPendingCheckout?: boolean;
  onQuantity: (productId: string, quantity: number) => Promise<boolean>;
  onAccept: () => void; onCheckout: () => void; onBrowse: () => void; onRefresh: () => void;
}) {
  const liveSupplier = bootstrap.flags.isLiveSupplierMode;
  const singleInvalid = liveSupplier && (cart.items.length !== 1 || cart.totalQuantity !== 1);
  const canCheckout = bootstrap.flags.livePaymentsEnabled || bootstrap.flags.canDevSimulatePayment;
  const accepted = Boolean(bootstrap.user.acceptedTermsAt && bootstrap.user.acceptedTermsVersion === bootstrap.brand.termsVersion);
  const unavailable = cart.hasUnavailable || cart.items.some((i) => !i.available || i.deliveryMode === "UNKNOWN");
  return (
    <section aria-labelledby="cart-heading" className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 id="cart-heading" className="text-2xl font-semibold tracking-tight">Shopping Cart</h1><p className="mt-1 text-sm text-ink-secondary">Review your items and delivery options.</p></div>
        <Button variant="outline" size="sm" disabled={busy || checkoutHeld} onClick={onRefresh}><RefreshCw aria-hidden="true" className="h-4 w-4" /> Refresh</Button>
      </div>
      {cart.items.length === 0 ? (
        <div className="space-y-3 rounded-lg border border-hairline bg-surface p-6 text-center">
          <ShoppingCart aria-hidden="true" className="mx-auto h-9 w-9 text-ink-muted" />
          <p className="font-semibold">Your cart is empty</p><p className="text-sm text-ink-secondary">Find digital products in the catalog.</p>
          <Button onClick={onBrowse}>Browse Catalog</Button>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {cart.items.map((item) => {
              const cap = liveSupplier ? 1 : Math.min(20, item.stockUnlimited ? 20 : item.stock);
              const disabled = busy || checkoutHeld;
              return <article key={item.id} className="min-w-0 space-y-3 rounded-[var(--tv-radius)] border border-hairline bg-surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><p className="font-semibold [overflow-wrap:anywhere]">{item.product.title}</p><p className="mt-1 text-xs text-ink-secondary [overflow-wrap:anywhere]">{formatXtr(item.unitPriceXtr)} each · {item.product.sku}</p></div>
                  <Button variant="ghost" size="icon" disabled={disabled} aria-label={`Remove ${item.product.title}`} onClick={() => onQuantity(item.productId, 0)}><Trash2 aria-hidden="true" className="h-4 w-4" /></Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge variant={item.deliveryMode === "INSTANT" ? "accent" : "stars"}>{item.deliveryMode === "INSTANT" ? "Instant delivery" : item.deliveryMode === "MANUAL" ? "Manual delivery" : "Delivery unconfirmed"}</Badge>
                  {!item.available && <Badge variant="danger">Unavailable</Badge>}
                </div>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
                  <CartQuantityControl item={item} cap={cap} disabled={disabled} onQuantity={onQuantity} />
                  <span className="font-semibold tabular-nums [overflow-wrap:anywhere]">{formatXtr(item.lineTotalXtr)}</span>
                </div>
              </article>;
            })}
          </div>
          <section aria-label="Order summary" className="space-y-4 rounded-[var(--tv-radius)] border border-hairline bg-surface p-4">
            <h2 className="text-lg font-semibold">Order summary</h2>
            <div className="flex flex-wrap justify-between gap-2 border-b border-hairline pb-3 text-sm"><span className="text-ink-secondary">{cart.totalQuantity} {cart.totalQuantity === 1 ? "unit" : "units"}</span><span className="text-ink-secondary">Telegram Stars (XTR)</span></div>
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">Total</span><span className="flex items-center gap-1.5 text-xl font-semibold tabular-nums [overflow-wrap:anywhere]"><Star aria-hidden="true" className="h-5 w-5 shrink-0 text-stars" />{formatXtr(cart.totalXtr)}</span></div>
            <p className="text-xs text-ink-secondary">Your total is checked again by the server before creating an invoice. Payment is verified separately.</p>
            {cart.items.some(i => i.deliveryMode === "MANUAL") && <p className="rounded-lg bg-stars-bg p-3 text-sm text-stars">Manual items need additional processing. Track them in My Orders.</p>}
            {liveSupplier && <p className="rounded-lg bg-subtle p-3 text-sm text-ink-secondary">One product and one unit per order in the initial release. Your Telegram @username is shared with the supplier for delivery.</p>}
            {singleInvalid && <p role="alert" className="text-sm text-danger">Remove extra items before checkout.</p>}
            {unavailable && <p role="alert" className="text-sm text-danger">Remove unavailable items or refresh your cart.</p>}
            {!accepted && <div className="space-y-2 rounded-lg border border-hairline p-3">
              <h3 className="text-sm font-semibold">Terms &amp; Conditions</h3><p className="text-xs text-ink-secondary">Version {bootstrap.brand.termsVersion}</p>
              <div className="max-h-48 overflow-y-auto whitespace-pre-wrap text-sm text-ink-secondary [overflow-wrap:anywhere]" tabIndex={0} aria-label="Current terms">{bootstrap.brand.termsText || "The current terms are unavailable. Refresh the store or contact support before accepting."}</div>
              <Button variant="outline" disabled={busy || checkoutHeld || !bootstrap.brand.termsText.trim() || !bootstrap.brand.termsRevisionId} onClick={onAccept}>Accept Terms</Button>
            </div>}
            {!canCheckout && <p role="status" className="text-sm text-ink-secondary">Checkout is currently paused. No payment is requested.</p>}
            {bootstrap.flags.canDevSimulatePayment && <p className="text-xs text-stars">Development preview — no real payment.</p>}
            {(checkoutHeld || hasPendingCheckout) && <p role="status" className="text-sm text-stars">Check the outstanding checkout before starting another order.</p>}
            <Button className="w-full" size="lg" disabled={busy || checkoutHeld || hasPendingCheckout || !accepted || unavailable || singleInvalid || !canCheckout || cart.totalXtr < 1} onClick={onCheckout}>
              <Star aria-hidden="true" className="h-4 w-4" /> Checkout ({formatXtr(cart.totalXtr)})
            </Button>
          </section>
        </>
      )}
    </section>
  );
}
