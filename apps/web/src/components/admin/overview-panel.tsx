"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, DollarSign, Server, ShieldAlert, Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatUsd, formatXtr } from "@/lib/utils";
import type { AdminOverviewData } from "./types";

export function OverviewPanel({
  data,
  onNavigate
}: {
  data: AdminOverviewData;
  onNavigate: (tab: string) => void;
}) {
  const { summary, alerts, dailySeries, topProducts } = data.analytics;
  const maxXtr = Math.max(1, ...dailySeries.map((d) => d.grossXtr));

  return (
    <div className="min-w-0 space-y-6">
      {/* Safety Posture Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-surface px-4 py-3">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
          <Badge variant={data.safetyPosture.livePaymentsEnabled ? "verified" : "stars"}>
            Payments: {data.safetyPosture.livePaymentsEnabled ? "LIVE XTR" : "DISABLED (SAFE)"}
          </Badge>
          <Badge
            variant={data.safetyPosture.liveSupplierPurchasesEnabled ? "verified" : "stars"}
          >
            Supplier Purchases:{" "}
            {data.safetyPosture.liveSupplierPurchasesEnabled ? "LIVE" : "DISABLED"}
          </Badge>
          <Badge variant="neutral">Adapter: {data.safetyPosture.adapterMode.toUpperCase()}</Badge>
          <Badge variant={data.safetyPosture.currency === "USD" ? "verified" : "stars"}>
            Currency: {data.safetyPosture.currency ?? "MOCK"}
          </Badge>
          <Badge
            variant={data.supplierHealth.circuitState === "CLOSED" ? "verified" : "danger"}
          >
            Circuit: {data.supplierHealth.circuitState}
          </Badge>
          <Badge variant={data.analytics.workerHeartbeat?.healthy ? "verified" : "neutral"}>
            Worker: {data.analytics.workerHeartbeat?.healthy ? "ONLINE" : "IDLE/OFFLINE"}
          </Badge>
        </div>
        <span className="font-mono text-xs text-ink-muted">
          Window: Last {data.analytics.periodDays} days
        </span>
      </div>

      {/* Actionable Alerts */}
      {(alerts.reviewOrdersCount > 0 ||
        alerts.pendingRefundsCount > 0 ||
        alerts.lowStockCount > 0 ||
        (alerts.manualPendingCount ?? 0) > 0 ||
        (alerts.duplicatePaymentsCount ?? 0) > 0) && (
        <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-3">
          {alerts.reviewOrdersCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("orders")}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-danger-bg px-4 py-3 text-left text-xs font-semibold text-danger"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                <ShieldAlert className="h-4 w-4" />
                {alerts.reviewOrdersCount} order(s) need failed/uncertain review
              </span>
              <span>Inspect →</span>
            </button>
          )}
          {(alerts.manualPendingCount ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("orders")}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-stars-bg px-4 py-3 text-left text-xs font-semibold text-stars"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                <AlertTriangle className="h-4 w-4" />
                {alerts.manualPendingCount} manual fulfillment order(s) pending
              </span>
              <span>Track →</span>
            </button>
          )}
          {(alerts.duplicatePaymentsCount ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("orders")}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-danger-bg px-4 py-3 text-left text-xs font-semibold text-danger"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                <ShieldAlert className="h-4 w-4" />
                {alerts.duplicatePaymentsCount} duplicate payment review(s)
              </span>
              <span>Review →</span>
            </button>
          )}
          {alerts.pendingRefundsCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("refunds")}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-stars-bg px-4 py-3 text-left text-xs font-semibold text-stars"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                <AlertTriangle className="h-4 w-4" />
                {alerts.pendingRefundsCount} pending refund request(s)
              </span>
              <span>Review →</span>
            </button>
          )}
          {alerts.lowStockCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("catalog")}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-stars-bg px-4 py-3 text-left text-xs font-semibold text-stars"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                <Server className="h-4 w-4" />
                {alerts.lowStockCount} active SKU(s) low on stock
              </span>
              <span>Inventory →</span>
            </button>
          )}
        </div>
      )}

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
          label="Net Margin Estimate"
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
          <CardHeader>
            <div>
              <h2 className="text-sm font-semibold text-ink">Revenue & Profit Trend</h2>
              <p className="text-xs text-ink-muted">Daily verified XTR sales volume</p>
            </div>
            <span className="font-mono text-xs text-ink-secondary tabular-nums">
              {dailySeries.length} active days
            </span>
          </CardHeader>
          <CardContent>
            {dailySeries.length === 0 ? (
              <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-hairline text-xs text-ink-muted">
                No paid transactions in this period yet.
              </div>
            ) : (
              <div className="space-y-3">
                <svg
                  role="img"
                  aria-label="Daily gross XTR trend chart"
                  viewBox="0 0 600 180"
                  className="h-44 w-full"
                >
                  {dailySeries.slice(-14).map((point, idx, arr) => {
                    const barWidth = Math.max(12, Math.floor(540 / arr.length) - 8);
                    const x = 30 + idx * Math.floor(540 / arr.length);
                    const barH = Math.max(6, Math.round((point.grossXtr / maxXtr) * 130));
                    const y = 148 - barH;
                    return (
                      <g key={point.date}>
                        <rect
                          x={x}
                          y={y}
                          width={barWidth}
                          height={barH}
                          rx="4"
                          fill="#0f766e"
                          opacity="0.88"
                        />
                        <text
                          x={x + barWidth / 2}
                          y="168"
                          textAnchor="middle"
                          fontSize="9"
                          fill="#64748b"
                          fontFamily="monospace"
                        >
                          {point.date.slice(5)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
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
                <span className="font-semibold text-ink">Net Operating Profit</span>
                <span className="font-mono text-base font-semibold text-verified tabular-nums">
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
            <button
              type="button"
              onClick={() => onNavigate("orders")}
              className="text-xs font-semibold text-accent hover:underline"
            >
              View all
            </button>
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
