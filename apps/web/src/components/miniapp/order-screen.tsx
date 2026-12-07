"use client";
import * as React from "react";
import { KeyRound, Receipt, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatXtr } from "@/lib/utils";
import { ResourceState } from "./resource-state";
import { describeOrder, canRequestRefund, refundLabel } from "./customer-order-status";
import type { ResourceStatus } from "./use-miniapp-data";
import type { MiniAppOrder } from "./types";

export function OrderScreen({ orders, status, busy, onRefresh, onBrowse, onReveal, onRefund, onSupport }: {
  orders: MiniAppOrder[]; status: ResourceStatus; busy: boolean;
  onRefresh: () => void; onBrowse: () => void; onReveal: (id: string) => void;
  onRefund: (order: MiniAppOrder) => void; onSupport: (order: MiniAppOrder) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<"all" | "delivered" | "attention">("all");
  const needle = query.trim().toLowerCase();
  const visible = orders.filter(o => {
    const matches = !needle || o.orderNumber.toLowerCase().includes(needle) || o.items.some(i => `${i.productTitleSnapshot} ${i.skuSnapshot}`.toLowerCase().includes(needle));
    return matches && (filter === "all" || (filter === "delivered" ? o.status === "FULFILLED" : ["UNCERTAIN", "FAILED", "REFUND_REQUESTED", "AWAITING_PAYMENT", "SUPPLIER_PROCESSING", "PAID_VERIFIED", "FULFILLMENT_QUEUED"].includes(o.status)));
  });
  return <section aria-labelledby="orders-heading" className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h1 id="orders-heading" className="text-2xl font-semibold tracking-tight">Order History</h1><p className="mt-1 text-sm text-ink-secondary">Track and access your recent purchases.</p></div>
      <Button variant="outline" size="sm" disabled={busy || status === "loading"} onClick={onRefresh}><RefreshCw aria-hidden="true" className="h-4 w-4" /> Refresh</Button>
    </div>
    {status !== "ready" ? <ResourceState status={status} name="orders" onRetry={onRefresh} /> : orders.length === 0 ? <div className="space-y-3 rounded-lg border border-hairline bg-surface p-6 text-center"><Receipt aria-hidden="true" className="mx-auto h-9 w-9 text-ink-muted" /><p className="font-semibold">No orders yet</p><p className="text-sm text-ink-secondary">Your purchases will appear here.</p><Button onClick={onBrowse}>Explore Catalog</Button></div> : <>
      <Input type="search" aria-label="Search orders" placeholder="Order number or product" value={query} onChange={e => setQuery(e.target.value)} />
      <div role="group" aria-label="Order filters" className="flex flex-wrap gap-2">
        {([ ["all", "All"], ["delivered", "Delivered"], ["attention", "In progress / review"] ] as const).map(([id,label]) => <Button key={id} variant={filter === id ? "default" : "outline"} size="sm" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</Button>)}
      </div>
      <p className="text-xs text-ink-secondary" role="status">Showing {visible.length} of {orders.length} recent orders (up to 30)</p>
      {visible.length === 0 && <p className="rounded-lg border border-hairline bg-surface p-4 text-sm">No orders match these filters.</p>}
      {visible.map(o => {
        const state = describeOrder(o);
        return <article key={o.id} aria-label={`Order ${o.orderNumber}`} className="min-w-0 space-y-3 rounded-[var(--tv-radius)] border border-hairline bg-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h2 className="font-semibold [overflow-wrap:anywhere]">{o.orderNumber}</h2><p className="mt-1 text-xs text-ink-muted">{new Date(o.createdAt).toLocaleString()}</p></div><Badge variant={state.tone}>{state.label}</Badge></div>
          <p className="rounded-lg bg-subtle p-3 text-sm text-ink-secondary">{state.detail}</p>
          <div className="space-y-2 border-y border-hairline py-3">{o.items.map(i => <div key={i.id} className="flex min-w-0 flex-wrap items-start justify-between gap-2 text-sm"><div className="min-w-0 flex-1"><p className="font-medium [overflow-wrap:anywhere]">{i.productTitleSnapshot} × {i.quantity}</p><p className="mt-1 text-xs text-ink-muted">{i.deliveryModeSnapshot === "MANUAL" ? "Manual delivery" : i.deliveryModeSnapshot === "INSTANT" ? "Instant delivery" : "Delivery type unconfirmed"}</p></div><span className="tabular-nums">{formatXtr(i.lineTotalXtr)}</span></div>)}</div>
          <div className="flex flex-wrap justify-between gap-2"><span className="text-sm text-ink-secondary">Order total</span><strong className="tabular-nums">{formatXtr(o.totalXtr)}</strong></div>
          {(o.acceptedTermsVersion || o.termsEvidenceRecorded === false) && (
            <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">
              {o.acceptedTermsVersion
                ? `Terms accepted: ${o.acceptedTermsVersion}${o.termsEvidenceRecorded === false ? " · Legacy record (pre-versioned proof)" : ""}`
                : "Terms: Legacy record (pre-versioned proof)"}
            </p>
          )}
          {o.refundRequests.map(r => <p key={r.id} className="rounded-lg border border-hairline p-3 text-sm">Refund: {refundLabel(r.status)} · {formatXtr(r.requestedXtr)}</p>)}
          <div className="flex flex-wrap gap-2">
            {o.status === "FULFILLED" && o.delivery && <Button disabled={busy} onClick={() => onReveal(o.id)}><KeyRound aria-hidden="true" className="h-4 w-4" /> Reveal Key / Delivery</Button>}
            {canRequestRefund(o) && <Button variant="outline" disabled={busy} onClick={() => onRefund(o)}>Request Refund</Button>}
            <Button variant="ghost" disabled={busy} onClick={() => onSupport(o)}>Get help with this order</Button>
          </div>
        </article>;
      })}
    </>}
  </section>;
}
