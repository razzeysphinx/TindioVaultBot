"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, DollarSign, Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatUsd, formatXtr } from "@/lib/utils";
import { OverviewAttention } from "./overview-attention";
import type { AdminOverviewData } from "./types";

export function OverviewPanel({ data, onNavigate, canNavigate }: {
  data: AdminOverviewData;
  onNavigate: (tab: string) => void;
  canNavigate: (tab: string) => boolean;
}) {
  const { summary, dailySeries, topProducts } = data.analytics;
  const visibleDays = dailySeries.slice(-14);
  const maxXtr = Math.max(1, ...visibleDays.map(d => d.grossXtr));

  return (
    <div className="min-w-0 space-y-6">
      <OverviewAttention data={data} onNavigate={onNavigate} canNavigate={canNavigate} />

      {/* KPI Strip */}
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Gross Stars Collected"
          value={formatXtr(summary.grossXtr)}
          sub={`${summary.paidOrdersCount} paid · ${summary.fulfilledCount} fulfilled`}
          icon={Star}
        />
        <KpiCard
          label="Estimated Profit (Pre-Settlement)"
          value={formatUsd(summary.estimatedProfitUsd)}
          sub={`Est. Stars payout ${formatUsd(summary.grossPayoutUsd)}`}
          icon={DollarSign}
        />
        <KpiCard
          label="Net profit estimate"
          value={formatUsd(summary.realizedProfitUsd)}
          sub={`Estimated margin ${summary.netMarginPct}% (incl. hosting)`}
          icon={CheckCircle2}
          highlight={summary.realizedProfitUsd >= 0 ? "verified" : "danger"}
        />
        <KpiCard
          label="Refunds, Duplicates & Hosting"
          value={formatUsd(
            summary.refundImpactUsd +
              summary.hostingAllocationUsd +
              (summary.duplicateChargeAdjustmentUsd ?? 0)
          )}
          sub={`Refunds ${formatUsd(summary.refundImpactUsd)} · Host ${formatUsd(summary.hostingAllocationUsd)}`}
          icon={AlertTriangle}
        />
      </div>

      {/* Chart & Profitability Waterfall */}
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader className="flex-wrap">
            <div className="min-w-0"><h2 className="font-semibold">Order volume (XTR)</h2><p className="mt-1 text-xs text-ink-muted">Most recent 14 active order dates in the selected period (UTC)</p></div>
            <span className="text-xs text-ink-secondary">{visibleDays.length} displayed</span>
          </CardHeader>
          <CardContent>
            {visibleDays.length === 0 ? <p className="rounded-lg border border-dashed border-hairline p-6 text-sm text-ink-muted">No recorded order volume in this period.</p> : <div className="space-y-3">
              <svg role="img" aria-label="Order volume in XTR by order creation date" viewBox="0 0 600 180" className="h-auto w-full max-w-full text-accent">
                {visibleDays.map((point, idx) => {
                  const slot = 540 / visibleDays.length;
                  const width = Math.max(1, slot - 8);
                  const x = 30 + idx * slot;
                  const height = Math.max(0, (point.grossXtr / maxXtr) * 125);
                  return <g key={point.date}><title>{point.date}: {formatXtr(point.grossXtr)}</title><rect x={x} y={146 - height} width={width} height={height} rx="3" fill="currentColor" /><text x={x + width / 2} y="167" textAnchor="middle" fontSize="9" fill="var(--text-muted)">{point.date.slice(5)}</text></g>;
                })}
              </svg>
              <details className="rounded-lg border border-hairline p-3"><summary className="cursor-pointer text-sm font-medium">View chart values</summary><dl className="mt-2 space-y-2">{visibleDays.map(point => <div key={point.date} className="flex flex-wrap justify-between gap-2 text-sm"><dt>{point.date}</dt><dd className="tabular-nums">{formatXtr(point.grossXtr)}</dd></div>)}</dl></details>
            </div>}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <div>
              <h2 className="text-sm font-semibold text-ink">Profitability Ledger</h2>
              <p className="text-[11px] text-ink-muted">
                Stars payout uses configured estimate until settlement
              </p>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <LedgerRow
              label="Telegram Stars Payout (Estimate)"
              value={formatUsd(summary.grossPayoutUsd)}
            />
            <LedgerRow
              label="Actual Supplier Cost"
              value={`-${formatUsd(summary.supplierCostUsd)}`}
              tone="muted"
            />
            <LedgerRow
              label="Refunded Orders Impact"
              value={`-${formatUsd(summary.refundImpactUsd)}`}
              tone={summary.refundImpactUsd > 0 ? "danger" : "muted"}
            />
            {(summary.duplicateChargeAdjustmentUsd ?? 0) > 0 && (
              <LedgerRow
                label="Duplicate Charge Reserve"
                value={`-${formatUsd(summary.duplicateChargeAdjustmentUsd)}`}
                tone="danger"
              />
            )}
            <LedgerRow
              label="Allocated Hosting Cost"
              value={`-${formatUsd(summary.hostingAllocationUsd)}`}
              tone="muted"
            />
            <div className="border-t border-hairline pt-3">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">Estimated net operating profit</span>
                <span className={`font-mono text-base font-semibold tabular-nums ${summary.realizedProfitUsd >= 0 ? "text-verified" : "text-danger"}`}>
                  {formatUsd(summary.realizedProfitUsd)}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Top Products & Recent Orders */}
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <h2 className="text-sm font-semibold text-ink">Top Authorized Products</h2>
          </CardHeader>
          <CardContent>
            {topProducts.length === 0 ? (
              <p className="text-xs text-ink-muted">No product sales recorded yet.</p>
            ) : (
              <div className="divide-y divide-hairline">
                {topProducts.map((p) => (
                  <div key={p.productId} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{p.title}</p>
                      <p className="font-mono text-[11px] text-ink-muted [overflow-wrap:anywhere]">{p.sku}</p>
                    </div>
                    <div className="min-w-0 text-right font-mono text-xs tabular-nums [overflow-wrap:anywhere]">
                      <p className="font-semibold text-ink">{formatXtr(p.revenueXtr)}</p>
                      <p className="text-ink-muted">{p.unitsSold} sold</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <h2 className="text-sm font-semibold text-ink">Recent Orders</h2>
            {canNavigate("orders") && (
              <button
                type="button"
                onClick={() => onNavigate("orders")}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-end text-xs font-semibold text-accent hover:underline"
              >
                View all
              </button>
            )}
          </CardHeader>
          <CardContent>
            {data.recentOrders.length === 0 ? (
              <p className="text-xs text-ink-muted">No orders created yet.</p>
            ) : (
              <div className="divide-y divide-hairline">
                {data.recentOrders.map((o) => (
                  <div key={o.id} className="flex min-w-0 flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-semibold text-ink [overflow-wrap:anywhere]">{o.orderNumber}</p>
                      <p className="truncate text-[11px] text-ink-muted">
                        TG {o.user.telegramId}
                        {o.user.username ? ` (@${o.user.username})` : ""}
                      </p>
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                      <Badge
                        variant={
                          o.status === "FULFILLED"
                            ? "verified"
                            : o.status === "FAILED" || o.status === "UNCERTAIN"
                              ? "danger"
                              : "stars"
                        }
                      >
                        {o.status}
                      </Badge>
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {o.totalXtr} XTR
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  highlight
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  highlight?: "verified" | "danger";
}) {
  return (
    <Card className="min-w-0">
      <CardContent className="p-5">
        <div className="flex min-w-0 items-start justify-between gap-2 text-xs font-medium text-ink-secondary">
          <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
          <Icon className="h-4 w-4 shrink-0 text-ink-muted" />
        </div>
        <p
          className={`mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] ${
            highlight === "verified"
              ? "text-verified"
              : highlight === "danger"
                ? "text-danger"
                : "text-ink"
          }`}
        >
          {value}
        </p>
        <p className="mt-1 text-xs text-ink-muted">{sub}</p>
      </CardContent>
    </Card>
  );
}

function LedgerRow({
  label,
  value,
  tone
}: {
  label: string;
  value: string;
  tone?: "muted" | "danger";
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <span className="text-ink-secondary">{label}</span>
      <span
        className={`font-mono font-semibold tabular-nums ${
          tone === "danger"
            ? "text-danger"
            : tone === "muted"
              ? "text-ink-secondary"
              : "text-ink"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
