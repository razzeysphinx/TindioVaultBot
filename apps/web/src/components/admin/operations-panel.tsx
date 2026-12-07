"use client";

import * as React from "react";
import { RefreshCw, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { formatUsd, formatXtr } from "@/lib/utils";
import { PanelStatus, readAdmin, requireList, useAdminActions, useAdminRead } from "./admin-panel-state";
import { LedgerReconciliation } from "./ledger-reconciliation";

interface AdminOrderRow {
  id: string;
  orderNumber: string;
  status: string;
  source: string;
  totalXtr: number;
  estimatedProfitUsd: string;
  realizedSupplierCostUsd: string | null;
  realizedProfitUsd: string | null;
  requiresManualReview: boolean;
  failureReason: string | null;
  supplierOrderId: string | null;
  preCheckoutApprovedAt?: string | null;
  paidAt?: string | null;
  expiresAt?: string | null;
  createdAt: string;
  user: { telegramId: string; username: string | null };
  items: Array<{
    id: string;
    productTitleSnapshot: string;
    deliveryModeSnapshot?: "INSTANT" | "MANUAL" | "UNKNOWN";
    quantity: number;
  }>;
  supplierAttempts: Array<{
    id: string;
    attemptNumber: number;
    status: string;
    supplierOrderId: string | null;
    acceptedCostUsd: string | null;
    errorCode: string | null;
    errorMessage: string | null;
  }>;
}

interface DuplicateReviewRow {
  telegramChargeId: string;
  orderId: string;
  telegramId: string;
  amountXtr: number;
  createdAt: string;
}

interface AdminTxRow {
  id: string;
  amountXtr: number;
  status: string;
  telegramPaymentChargeId: string;
  verifiedAt: string | null;
  order: { orderNumber: string; user: { telegramId: string } };
}

interface AdminRefundRow {
  id: string;
  status: string;
  requestedXtr: number;
  reason: string;
  externalRefundError?: string | null;
  refundClaimedAt?: string | null;
  externalConfirmedAt?: string | null;
  externalEvidenceSource?: string | null;
  createdAt: string;
  order: { orderNumber: string; status: string };
  user: { telegramId: string; username: string | null };
}

interface AdminCustomerRow {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  isBlocked: boolean;
  ordersCount: number;
  totalSpentXtr: number;
}

interface AdminTicketRow {
  id: string;
  ticketNumber: string;
  category: string;
  subject: string;
  status: string;
  user: { telegramId: string; username: string | null };
  messages: Array<{ id: string; senderType: string; body: string }>;
}

export function OperationsPanel({
  mode,
  canReconcile,
  canRefund,
  canSupport,
  canModerateCustomers,
  onFeedback
}: {
  mode: "orders" | "transactions" | "refunds" | "customers" | "support";
  canReconcile: boolean;
  canRefund: boolean;
  canSupport: boolean;
  canModerateCustomers: boolean;
  onFeedback: (type: "success" | "error", text: string) => void;
}) {
  const [orders, setOrders] = React.useState<AdminOrderRow[]>([]);
  const [duplicateReviews, setDuplicateReviews] = React.useState<DuplicateReviewRow[]>([]);
  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [inspectOrder, setInspectOrder] = React.useState<AdminOrderRow | null>(null);
  const [reviewNote, setReviewNote] = React.useState("");

  const [transactions, setTransactions] = React.useState<AdminTxRow[]>([]);
  const [refunds, setRefunds] = React.useState<AdminRefundRow[]>([]);
  const [customers, setCustomers] = React.useState<AdminCustomerRow[]>([]);
  const [tickets, setTickets] = React.useState<AdminTicketRow[]>([]);
  const [replyByTicket, setReplyByTicket] = React.useState<Record<string, string>>({});

  const read = React.useCallback(async (signal: AbortSignal) => {
    if (mode === "orders") {
      const qs = statusFilter === "REVIEW" ? "reviewOnly=true" : `status=${encodeURIComponent(statusFilter)}`;
      const json = await readAdmin<{ orders: AdminOrderRow[]; duplicateReviews: DuplicateReviewRow[] }>(`/api/admin/orders?${qs}`, signal);
      const next = requireList(json.orders); const duplicates = requireList(json.duplicateReviews);
      if (!signal.aborted) { setOrders(next); setDuplicateReviews(duplicates); }
    } else if (mode === "transactions") {
      const json = await readAdmin<{ transactions: AdminTxRow[] }>("/api/admin/transactions", signal);
      const next = requireList(json.transactions); if (!signal.aborted) setTransactions(next);
    } else if (mode === "refunds") {
      const json = await readAdmin<{ refunds: AdminRefundRow[] }>("/api/admin/refunds", signal);
      const next = requireList(json.refunds); if (!signal.aborted) setRefunds(next);
    } else if (mode === "customers") {
      const json = await readAdmin<{ customers: AdminCustomerRow[] }>("/api/admin/customers", signal);
      const next = requireList(json.customers); if (!signal.aborted) setCustomers(next);
    } else {
      const json = await readAdmin<{ tickets: AdminTicketRow[] }>("/api/admin/support", signal);
      const next = requireList(json.tickets); if (!signal.aborted) setTickets(next);
    }
  }, [mode, statusFilter]);
  const { state, message, load } = useAdminRead(`${mode}:${statusFilter}`, read);
  const { busy, run } = useAdminActions(state === "ready");
  const [query, setQuery] = React.useState("");
  const [refundFilter, setRefundFilter] = React.useState("ALL");
  const needle = query.trim().toLowerCase();
  const matches = (...parts: Array<string | null | undefined>) => !needle || parts.some(p => p?.toLowerCase().includes(needle));
  const visibleOrders = orders.filter(o => matches(o.orderNumber, o.user.telegramId, o.user.username, ...o.items.map(i => i.productTitleSnapshot)));
  const visibleTransactions = transactions.filter(t => matches(t.order.orderNumber, t.telegramPaymentChargeId, t.order.user.telegramId));
  const visibleRefunds = refunds.filter(r => matches(r.order.orderNumber, r.user.telegramId, r.user.username, r.reason) && (refundFilter === "ALL" || r.status === refundFilter));
  const visibleCustomers = customers.filter(c => matches(c.telegramId, c.username, c.firstName));
  const visibleTickets = tickets.filter(t => matches(t.ticketNumber, t.subject, t.user.telegramId, t.user.username));
  const toolbar = <div className="space-y-2"><Input type="search" aria-label="Search loaded records" placeholder="Search loaded records" value={query} onChange={e => setQuery(e.target.value)} disabled={busy} />
    <p className="text-xs text-ink-muted">Search applies to the records returned by the server, not the entire database.</p>
    <p role="status" className="text-xs text-ink-secondary">{state === "ready" ? ({orders: `${visibleOrders.length} of ${orders.length} orders`, transactions: `${visibleTransactions.length} of ${transactions.length} transactions`, refunds: `${visibleRefunds.length} of ${refunds.length} refunds`, customers: `${visibleCustomers.length} of ${customers.length} customers`, support: `${visibleTickets.length} of ${tickets.length} tickets`}[mode]) : "Records not ready"}</p>
    {mode === "orders" && <Select aria-label="Order status filter" value={statusFilter} onChange={e => { setInspectOrder(null); setStatusFilter(e.target.value); }} disabled={busy}>
      {[["ALL","All Orders"],["REVIEW","Requires Manual Review"],["AWAITING_PAYMENT","Awaiting payment"],["EXPIRED","Expired"],["PAID_VERIFIED","Paid verified"],["FULFILLMENT_QUEUED","Queued"],["SUPPLIER_PROCESSING","Manual / Processing"],["UNCERTAIN","Uncertain Only"],["FAILED","Failed Only"],["FULFILLED","Fulfilled"],["REFUND_REQUESTED","Refund requested"],["REFUNDED","Refunded"]].map(([value,label]) => <option key={value} value={value}>{label}</option>)}
    </Select>}
    {mode === "refunds" && <Select aria-label="Refund status filter" value={refundFilter} onChange={e => setRefundFilter(e.target.value)} disabled={busy}>{["ALL","PENDING","PROCESSING","APPROVED","PROCESSED","REJECTED","FAILED","UNCERTAIN"].map(s => <option key={s} value={s}>{s === "ALL" ? "All refunds" : s}</option>)}</Select>}
  </div>;
  function wrapPanel(content: React.ReactNode) {
    return <div className="min-w-0 space-y-3">{toolbar}<PanelStatus state={state} message={message} onRefresh={() => void load()} busy={busy}>{content}</PanelStatus></div>;
  }

  async function reconcileOrder(orderId: string) {
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/reconcile`, { method: "POST" });
      const json = (await res.json()) as {
        result?: { message: string; reconciled?: boolean };
        error?: { message: string };
      };
      if (!res.ok) throw new Error(json.error?.message ?? "Reconciliation failed");
      onFeedback(json.result?.reconciled === true ? "success" : "error", json.result?.message ?? "Reconciliation outcome not confirmed");
      setInspectOrder(null);
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Failed");
    }
  }

  async function markReviewed(orderId: string, clearManualReview = true) {
    if (reviewNote.trim().length < 3 || reviewNote.trim().length > 400) return;
    try {
      const res = await fetch("/api/admin/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, reviewNote: reviewNote.trim(), clearManualReview })
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Failed");
      onFeedback("success", clearManualReview ? "Order marked as reviewed" : "Operator note saved");
      setInspectOrder(null);
      setReviewNote("");
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Failed");
    }
  }

  async function handleRefund(id: string, approve: boolean) {
    try {
      const res = await fetch(`/api/admin/refunds/${id}/process`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve })
      });
      const json = (await res.json()) as { refund?: { status: string }; error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Refund action failed. Refresh before trying again.");
      if (json.refund?.status === "PROCESSED") onFeedback("success", "Refund processed");
      else if (json.refund?.status === "REJECTED") onFeedback("success", "Refund rejected");
      else onFeedback("error", "Refund outcome not confirmed. Refresh records before taking another action.");
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Failed");
      await load();
    }
  }

  async function toggleCustomerBlock(c: AdminCustomerRow) {
    try {
      const res = await fetch("/api/admin/customers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: c.id, isBlocked: !c.isBlocked })
      });
      if (!res.ok) throw new Error("Failed");
      onFeedback("success", `Customer ${c.telegramId} updated`);
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Failed");
    }
  }

  async function sendTicketReply(ticketId: string, resolve = false) {
    const body = replyByTicket[ticketId]?.trim();
    if (!body) return;
    try {
      const res = await fetch("/api/admin/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticketId,
          body,
          status: resolve ? "RESOLVED" : "IN_PROGRESS"
        })
      });
      if (!res.ok) throw new Error("Reply failed");
      setReplyByTicket((prev) => ({ ...prev, [ticketId]: "" }));
      onFeedback("success", "Reply sent");
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Failed");
    }
  }

  if (mode === "orders") {
    return wrapPanel(
      <div className="min-w-0 space-y-4">
        {duplicateReviews.length > 0 && (
          <Card className="min-w-0">
            <CardHeader className="flex-wrap">
              <h2 className="text-sm font-semibold text-danger">
                Duplicate Telegram Payment Reviews ({duplicateReviews.length})
              </h2>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {duplicateReviews.map((d) => (
                <div
                  key={d.telegramChargeId}
                  className="min-w-0 space-y-2 rounded-lg border border-rose-200 bg-danger-bg p-3 text-danger"
                >
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 font-mono [overflow-wrap:anywhere]">
                      Charge {d.telegramChargeId} · Order {d.orderId} · TG {d.telegramId}
                    </span>
                    <span className="font-mono font-semibold tabular-nums">{formatXtr(d.amountXtr)}</span>
                  </div>
                  {canRefund && (
                    <LedgerReconciliation
                      key={d.telegramChargeId}
                      endpoint="/api/admin/orders/duplicate-payment/reconcile"
                      mode="duplicate"
                      chargeId={d.telegramChargeId}
                      disabled={busy}
                      onRefresh={() => void load()}
                    />
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        <Card className="min-w-0">
          <CardHeader className="flex-wrap">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-ink">
                Orders &amp; Failed / Uncertain Review
              </h2>
              <p className="text-xs text-ink-muted">
                Reconcile uncertain or manual-pending supplier attempts safely without blind retries.
              </p>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div tabIndex={0} role="region" aria-label="Orders table (scroll horizontally)" className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                  <tr>
                    <th scope="col" className="px-4 py-3">Order</th>
                    <th scope="col" className="px-4 py-3">Delivery Mode</th>
                    <th scope="col" className="px-4 py-3">Supplier Ref</th>
                    <th scope="col" className="px-4 py-3">Status</th>
                    <th scope="col" className="px-4 py-3">Amount</th>
                    <th scope="col" className="px-4 py-3">Actual Cost</th>
                    <th scope="col" className="px-4 py-3 text-right">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {visibleOrders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-ink-muted">
                        No matching records
                      </td>
                    </tr>
                  ) : visibleOrders.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-mono font-semibold text-ink [overflow-wrap:anywhere]">{o.orderNumber}</p>
                        <p className="text-[11px] text-ink-muted [overflow-wrap:anywhere]">
                          {o.source} · TG {o.user.telegramId}
                          {o.status === "AWAITING_PAYMENT" && o.preCheckoutApprovedAt ? " · Approved awaiting confirmation" : ""}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="neutral">
                          {Array.from(new Set(o.items.map(i => i.deliveryModeSnapshot ?? "UNKNOWN"))).join(" / ") || "UNKNOWN"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink-secondary [overflow-wrap:anywhere]">
                        {o.supplierOrderId ?? "No supplier reference provided"}
                      </td>
                      <td className="px-4 py-3">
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
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold tabular-nums">
                        {formatXtr(o.totalXtr)}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                        {o.realizedSupplierCostUsd !== null
                          ? formatUsd(o.realizedSupplierCostUsd)
                          : "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => { setReviewNote(""); setInspectOrder(o); }}>
                          Inspect
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Dialog open={Boolean(inspectOrder)} onOpenChange={(o) => !o && !busy && setInspectOrder(null)}>
          {inspectOrder && (
            <DialogContent title={`Order ${inspectOrder.orderNumber}`}>
              <div className="min-w-0 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-ink-secondary">Current Status</span>
                  <Badge variant="stars">{inspectOrder.status}</Badge>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-ink-secondary">Supplier Reference</span>
                  <span className="min-w-0 font-mono text-ink [overflow-wrap:anywhere]">
                    {inspectOrder.supplierOrderId ?? "No supplier reference provided"}
                  </span>
                </div>
                {inspectOrder.preCheckoutApprovedAt && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-ink-secondary">Pre-checkout Approved</span>
                    <span className="font-mono text-ink">
                      {new Date(inspectOrder.preCheckoutApprovedAt).toLocaleString()}
                    </span>
                  </div>
                )}
                {inspectOrder.failureReason && (
                  <div className="rounded-lg bg-danger-bg p-3 text-danger [overflow-wrap:anywhere]">
                    {inspectOrder.failureReason}
                  </div>
                )}

                <div>
                  <p className="mb-2 font-semibold text-ink">Supplier Attempts (No blind retry)</p>
                  {inspectOrder.supplierAttempts.length === 0 ? (
                    <p className="text-ink-muted">No supplier requests sent yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {inspectOrder.supplierAttempts.map((a) => (
                        <div
                          key={a.id}
                          className="min-w-0 rounded-lg border border-hairline bg-subtle p-2.5"
                        >
                          <div className="flex flex-wrap justify-between gap-2 font-mono font-semibold">
                            <span>Attempt #{a.attemptNumber}</span>
                            <span>{a.status}</span>
                          </div>
                          {a.acceptedCostUsd && (
                            <p className="mt-0.5 font-mono text-ink-secondary tabular-nums">
                              Accepted Cost: {formatUsd(a.acceptedCostUsd)}
                            </p>
                          )}
                          {a.errorMessage && <p className="mt-1 text-danger [overflow-wrap:anywhere]">{a.errorMessage}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {canReconcile && (
                  <div className="space-y-2 border-t border-hairline pt-3">
                    {(inspectOrder.status === "UNCERTAIN" ||
                      inspectOrder.status === "SUPPLIER_PROCESSING") && (
                      <Button
                        className="w-full"
                        disabled={busy}
                        onClick={() => void run(() => reconcileOrder(inspectOrder.id), `Check supplier status for ${inspectOrder.orderNumber}? This does not retry a purchase.`)}
                      >
                        <RefreshCw aria-hidden="true" className="h-4 w-4" />
                        Reconcile Status with Supplier
                      </Button>
                    )}

                    {canReconcile && inspectOrder && !inspectOrder.paidAt && ["AWAITING_PAYMENT", "EXPIRED"].includes(inspectOrder.status) && (
                      <LedgerReconciliation
                        key={inspectOrder.id}
                        endpoint={`/api/admin/orders/${encodeURIComponent(inspectOrder.id)}/payment-reconcile`}
                        mode="checkout"
                        disabled={busy}
                        onRefresh={() => {
                          setInspectOrder(null);
                          void load();
                        }}
                      />
                    )}

                    {(inspectOrder.requiresManualReview ||
                      (inspectOrder.status === "AWAITING_PAYMENT" && Boolean(inspectOrder.preCheckoutApprovedAt))) && (() => {
                      const clearBlocked =
                        ["PAID_VERIFIED", "UNCERTAIN", "SUPPLIER_PROCESSING"].includes(inspectOrder.status) ||
                        (inspectOrder.status === "AWAITING_PAYMENT" && Boolean(inspectOrder.preCheckoutApprovedAt));
                      return (
                        <div className="space-y-2 pt-2">
                          <Input
                            aria-label="Operator resolution note"
                            maxLength={400}
                            disabled={busy}
                            placeholder="Operator resolution note..."
                            value={reviewNote}
                            onChange={(e) => setReviewNote(e.target.value)}
                          />
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="outline"
                              className="min-w-0 flex-1"
                              disabled={busy || reviewNote.trim().length < 3 || reviewNote.trim().length > 400}
                              onClick={() =>
                                void run(
                                  () => markReviewed(inspectOrder.id, false),
                                  `Save operator note for ${inspectOrder.orderNumber}? Hold and payment status remain unchanged.`
                                )
                              }
                            >
                              Save Note Only
                            </Button>
                            {inspectOrder.requiresManualReview && (
                              <Button
                                variant="outline"
                                className="min-w-0 flex-1"
                                disabled={
                                  busy ||
                                  clearBlocked ||
                                  reviewNote.trim().length < 3 ||
                                  reviewNote.trim().length > 400
                                }
                                onClick={() =>
                                  void run(
                                    () => markReviewed(inspectOrder.id, true),
                                    `Mark ${inspectOrder.orderNumber} reviewed? This does not resolve its payment or delivery status.`
                                  )
                                }
                              >
                                Mark Reviewed
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            </DialogContent>
          )}
        </Dialog>
      </div>
    );
  }

  if (mode === "transactions") {
    return wrapPanel(
      <Card className="min-w-0">
        <CardHeader className="flex-wrap">
          <h2 className="text-sm font-semibold text-ink">Telegram Stars (XTR) Ledger</h2>
        </CardHeader>
        <CardContent className="p-0">
          <div tabIndex={0} role="region" aria-label="Transactions table (scroll horizontally)" className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                <tr>
                  <th scope="col" className="px-4 py-3">Order</th>
                  <th scope="col" className="px-4 py-3">Charge ID</th>
                  <th scope="col" className="px-4 py-3">Amount</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="px-4 py-3">Verified At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {visibleTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-ink-muted">
                      No matching records
                    </td>
                  </tr>
                ) : visibleTransactions.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3 font-mono font-semibold text-ink [overflow-wrap:anywhere]">
                      {t.order.orderNumber}
                    </td>
                    <td className="px-4 py-3 font-mono text-ink-secondary [overflow-wrap:anywhere]">
                      {t.telegramPaymentChargeId}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold tabular-nums">
                      {formatXtr(t.amountXtr)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={t.status === "VERIFIED" ? "verified" : "neutral"}>
                        {t.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-ink-muted">
                      {t.verifiedAt ? new Date(t.verifiedAt).toLocaleString() : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (mode === "refunds") {
    return wrapPanel(
      <Card className="min-w-0">
        <CardHeader className="flex-wrap">
          <h2 className="text-sm font-semibold text-ink">Refund Requests</h2>
        </CardHeader>
        <CardContent className="space-y-3">
          {visibleRefunds.length === 0 ? (
            <p className="py-6 text-center text-xs text-ink-muted">No matching records</p>
          ) : (
            visibleRefunds.map((r) => {
              const supplierBlocking = r.order.status === "UNCERTAIN" || r.order.status === "SUPPLIER_PROCESSING";
              return (
                <div
                  key={r.id}
                  className="min-w-0 space-y-3 rounded-xl border border-hairline p-4"
                >
                  <div className="flex min-w-0 flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="min-w-0 space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-ink [overflow-wrap:anywhere]">{r.order.orderNumber}</span>
                        <Badge
                          variant={
                            r.status === "PROCESSED"
                              ? "verified"
                              : r.status === "UNCERTAIN"
                                ? "danger"
                                : "stars"
                          }
                        >
                          {r.status}
                        </Badge>
                        {r.externalConfirmedAt && r.status !== "PROCESSED" && (
                          <Badge variant="verified">Confirmed externally · awaiting local accounting</Badge>
                        )}
                        <span className="font-mono font-semibold tabular-nums">
                          ⭐ {formatXtr(r.requestedXtr)}
                        </span>
                      </div>
                      <p className="text-ink-secondary [overflow-wrap:anywhere]">{r.reason}</p>
                      {supplierBlocking && (
                        <p className="text-stars [overflow-wrap:anywhere]">
                          Order status is {r.order.status}. Reconcile supplier status in Orders before approving a refund.
                        </p>
                      )}
                      {r.externalRefundError && (
                        <p className="text-danger [overflow-wrap:anywhere]">{r.externalRefundError}</p>
                      )}
                    </div>
                    {canRefund && r.status === "PENDING" && (
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" disabled={busy || supplierBlocking} onClick={() => void run(() => handleRefund(r.id, true), `Approve refund of ${formatXtr(r.requestedXtr)} for ${r.order.orderNumber}?`)}>
                          Approve &amp; Refund
                        </Button>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => handleRefund(r.id, false), `Reject refund request for ${r.order.orderNumber}?`)}>
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                  {canRefund && ["PROCESSING", "UNCERTAIN", "APPROVED"].includes(r.status) && (
                    <LedgerReconciliation
                      key={r.id}
                      endpoint={`/api/admin/refunds/${encodeURIComponent(r.id)}/reconcile`}
                      mode="refund"
                      evidenceConfirmed={Boolean(r.externalConfirmedAt)}
                      disabled={busy}
                      onRefresh={() => void load()}
                    />
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    );
  }

  if (mode === "customers") {
    return wrapPanel(
      <Card className="min-w-0">
        <CardHeader className="flex-wrap">
          <h2 className="text-sm font-semibold text-ink">Customer Directory</h2>
        </CardHeader>
        <CardContent className="p-0">
          <div tabIndex={0} role="region" aria-label="Customers table (scroll horizontally)" className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                <tr>
                  <th scope="col" className="px-4 py-3">Telegram ID</th>
                  <th scope="col" className="px-4 py-3">Handle</th>
                  <th scope="col" className="px-4 py-3">Orders</th>
                  <th scope="col" className="px-4 py-3">Total Spend</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {visibleCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-ink-muted">
                      No matching records
                    </td>
                  </tr>
                ) : visibleCustomers.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3 font-mono font-semibold text-ink [overflow-wrap:anywhere]">{c.telegramId}</td>
                    <td className="px-4 py-3 text-ink-secondary [overflow-wrap:anywhere]">
                      {c.username ? `@${c.username}` : c.firstName ?? "—"}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">{c.ordersCount}</td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {formatXtr(c.totalSpentXtr)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={c.isBlocked ? "danger" : "verified"}>
                        {c.isBlocked ? "Blocked" : "Active"}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canModerateCustomers && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void run(() => toggleCustomerBlock(c), `${c.isBlocked ? "Unblock" : "Suspend"} customer ${c.telegramId}?`)}
                        >
                          {c.isBlocked ? "Unblock" : "Suspend"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    );
  }

  return wrapPanel(
    <Card className="min-w-0">
      <CardHeader className="flex-wrap">
        <h2 className="text-sm font-semibold text-ink">Support Inbox</h2>
      </CardHeader>
      <CardContent className="space-y-4">
        {visibleTickets.length === 0 ? (
          <p className="py-6 text-center text-xs text-ink-muted">No matching records</p>
        ) : (
          visibleTickets.map((t) => (
            <div key={t.id} className="min-w-0 space-y-3 rounded-xl border border-hairline p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 font-mono font-semibold text-ink [overflow-wrap:anywhere]">
                  {t.ticketNumber} · {t.category} · TG {t.user.telegramId}
                </span>
                <Badge variant={t.status === "RESOLVED" ? "verified" : "stars"}>{t.status}</Badge>
              </div>
              <p className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{t.subject}</p>
              <div className="space-y-1.5 rounded-lg bg-subtle p-3">
                {t.messages.map((m) => (
                  <p key={m.id} className="text-ink-secondary [overflow-wrap:anywhere]">
                    <span className="font-mono font-semibold text-ink">{m.senderType}:</span>{" "}
                    {m.body}
                  </p>
                ))}
              </div>
              {canSupport && (
                <div className="flex flex-wrap gap-2">
                  <Input
                    aria-label={`Reply to ${t.ticketNumber}`}
                    maxLength={2000}
                    disabled={busy}
                    placeholder="Type support reply..."
                    value={replyByTicket[t.id] ?? ""}
                    onChange={(e) =>
                      setReplyByTicket((prev) => ({ ...prev, [t.id]: e.target.value }))
                    }
                    className="min-w-0 flex-1"
                  />
                  <Button size="sm" disabled={busy || !(replyByTicket[t.id] ?? "").trim()} onClick={() => void run(() => sendTicketReply(t.id, false))}>
                    <Send aria-hidden="true" className="h-3.5 w-3.5" />
                    Reply
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy || !(replyByTicket[t.id] ?? "").trim()} onClick={() => void run(() => sendTicketReply(t.id, true), `Send reply and resolve ${t.ticketNumber}?`)}>
                    Resolve
                  </Button>
                </div>
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
