"use client";
import { AlertTriangle, ArrowRight, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AdminOverviewData } from "./types";

export function OverviewAttention({ data, onNavigate, canNavigate }: {
  data: AdminOverviewData; onNavigate: (tab: string) => void; canNavigate: (tab: string) => boolean;
}) {
  const { alerts, workerHeartbeat } = data.analytics;
  const gates = data.safetyPosture;
  const tasks = [
    { label: "Orders requiring review", count: alerts.reviewOrdersCount, tab: "orders", action: "Open orders", urgent: true },
    { label: "Duplicate payment reviews", count: alerts.duplicatePaymentsCount ?? 0, tab: "orders", action: "Open orders", urgent: true },
    { label: "Manual delivery pending", count: alerts.manualPendingCount ?? 0, tab: "orders", action: "Track orders", urgent: false },
    { label: "Refunds needing attention", count: alerts.pendingRefundsCount, tab: "refunds", action: "Open refunds", urgent: false },
    { label: "Open support tickets", count: alerts.openTicketsCount, tab: "support", action: "Open support", urgent: false },
    { label: "Low-stock products", count: alerts.lowStockCount, tab: "catalog", action: "Open catalog", urgent: false }
  ].filter(task => task.count > 0);
  const paymentLabel = gates.livePaymentsReady === true ? "Ready" : gates.livePaymentsEnabled ? "Configured — not ready" : "Disabled";
  return <div className="min-w-0 space-y-5">
    <section aria-labelledby="readiness-title" className="space-y-3 rounded-[var(--tv-radius)] border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="readiness-title" className="flex items-center gap-2 font-semibold"><ShieldCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-accent" /> Operational readiness</h2><Badge variant={gates.livePaymentsReady === true ? "verified" : "stars"}>{gates.livePaymentsReady === true ? "Payment gates passed" : "Payments not ready"}</Badge></div>
      <dl className="grid min-w-0 grid-cols-1 gap-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
        <Status label="Payment readiness" value={paymentLabel} />
        <Status label="Supplier purchase flags" value={gates.liveSupplierPurchasesEnabled ? "Configured on" : "Disabled"} />
        <Status label="Worker heartbeat" value={workerHeartbeat?.healthy ? "Healthy" : "Unavailable / stale"} />
        <Status label="Supplier adapter" value={gates.adapterMode} />
        <Status label="Supplier currency" value={gates.currency ?? "Unconfirmed"} />
        <Status label="Supplier circuit (web process)" value={data.supplierHealth.circuitState} />
      </dl>
      <p className="text-xs text-ink-muted">Readiness is a point-in-time backend check, not proof of a successful live purchase. The web process circuit state may differ from the worker.</p>
    </section>
    <section aria-labelledby="attention-title" className="space-y-3 rounded-[var(--tv-radius)] border border-hairline bg-surface p-4">
      <div><h2 id="attention-title" className="font-semibold">Needs attention</h2><p className="mt-1 text-xs text-ink-secondary">Current open work across the store, not limited to the reporting period.</p></div>
      {tasks.length === 0 ? <p className="rounded-lg bg-subtle p-3 text-sm text-ink-secondary">No outstanding items in these monitored categories.</p> : <div className="divide-y divide-hairline">{tasks.map(task => <div key={task.label} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3"><div className="flex min-w-0 items-center gap-2"><AlertTriangle aria-hidden="true" className={task.urgent ? "h-4 w-4 shrink-0 text-danger" : "h-4 w-4 shrink-0 text-stars"} /><strong className="tabular-nums">{task.count}</strong><span className="text-sm [overflow-wrap:anywhere]">{task.label}</span></div>{canNavigate(task.tab) && <Button size="sm" variant="outline" onClick={() => onNavigate(task.tab)}>{task.action}<ArrowRight aria-hidden="true" className="h-4 w-4" /></Button>}</div>)}</div>}
      <p className="text-xs text-ink-muted">Counts can overlap. Opening a destination does not resolve or retry any order.</p>
    </section>
  </div>;
}
function Status({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 rounded-lg bg-subtle p-3"><dt className="text-xs text-ink-secondary">{label}</dt><dd className="mt-1 font-semibold [overflow-wrap:anywhere]">{value}</dd></div>;
}
