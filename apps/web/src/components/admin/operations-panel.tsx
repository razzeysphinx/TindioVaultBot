"use client";

import * as React from "react";
import { RefreshCw, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { formatUsd, formatXtr } from "@/lib/utils";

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

  const load = React.useCallback(async () => {
    try {
      if (mode === "orders") {
        const qs =
          statusFilter === "REVIEW"
            ? "reviewOnly=true"
            : `status=${encodeURIComponent(statusFilter)}`;
        const res = await fetch(`/api/admin/orders?${qs}`);
        const json = (await res.json()) as {
          orders?: AdminOrderRow[];
          duplicateReviews?: DuplicateReviewRow[];
        };
        if (json.orders) setOrders(json.orders);
        if (json.duplicateReviews) setDuplicateReviews(json.duplicateReviews);
      } else if (mode === "transactions") {
        const res = await fetch("/api/admin/transactions");
        const json = (await res.json()) as { transactions?: AdminTxRow[] };
        if (json.transactions) setTransactions(json.transactions);
      } else if (mode === "refunds") {
        const res = await fetch("/api/admin/refunds");
        const json = (await res.json()) as { refunds?: AdminRefundRow[] };
        if (json.refunds) setRefunds(json.refunds);
      } else if (mode === "customers") {
        const res = await fetch("/api/admin/customers");
        const json = (await res.json()) as { customers?: AdminCustomerRow[] };
        if (json.customers) setCustomers(json.customers);
      } else if (mode === "support") {
        const res = await fetch("/api/admin/support");
        const json = (await res.json()) as { tickets?: AdminTicketRow[] };
        if (json.tickets) setTickets(json.tickets);
      }
    } catch {
      onFeedback("error", "Failed to load operational records");
    }
  }, [mode, onFeedback, statusFilter]);

  React.useEffect(() => {
    load();
  }, [load]);

  async function reconcileOrder(orderId: string) {
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/reconcile`, { method: "POST" });
      const json = (await res.json()) as {
        result?: { message: string };
        error?: { message: string };
      };
      if (!res.ok) throw new Error(json.error?.message ?? "Reconciliation failed");
      onFeedback("success", json.result?.message ?? "Reconciled");
      setInspectOrder(null);
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Failed");
    }
  }

  async function markReviewed(orderId: string) {
    try {
      const res = await fetch("/api/admin/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, reviewNote: reviewNote || "Reviewed by operator" })
      });
      if (!res.ok) throw new Error("Failed");
      onFeedback("success", "Order marked as reviewed");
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
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Refund action failed");
      onFeedback("success", approve ? "Refund processed" : "Refund rejected");
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Failed");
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
    return (
      <div className="space-y-4">
        {duplicateReviews.length > 0 && (
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold text-danger">
                Duplicate Telegram Payment Reviews ({duplicateReviews.length})
              </h2>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {duplicateReviews.map((d) => (
                <div
                  key={d.telegramChargeId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-danger-bg px-3 py-2 text-danger"
                >
                  <span className="font-mono">
                    Charge {d.telegramChargeId} · Order {d.orderId} · TG {d.telegramId}
                  </span>
                  <span className="font-mono font-semibold">{formatXtr(d.amountXtr)}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="flex-wrap">
            <div>
              <h2 className="text-sm font-semibold text-ink">
                Orders & Failed / Uncertain Review
              </h2>
              <p className="text-xs text-ink-muted">
                Reconcile uncertain or manual-pending supplier attempts safely without blind retries.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-auto min-w-[180px] text-xs"
              >
                <option value="ALL">All Orders</option>
                <option value="REVIEW">Requires Manual Review</option>
                <option value="SUPPLIER_PROCESSING">Manual / Processing</option>
                <option value="UNCERTAIN">Uncertain Only</option>
                <option value="FAILED">Failed Only</option>
                <option value="FULFILLED">Fulfilled</option>
                <option value="REFUNDED">Refunded</option>
              </Select>
              <Button size="sm" variant="outline" onClick={load}>
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                  <tr>
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Delivery Mode</th>
                    <th className="px-4 py-3">Supplier Ref</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Actual Cost</th>
                    <th className="px-4 py-3 text-right">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {orders.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-mono font-semibold text-ink">{o.orderNumber}</p>
                        <p className="text-[11px] text-ink-muted">
                          {o.source} · TG {o.user.telegramId}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="neutral">
                          {o.items[0]?.deliveryModeSnapshot ?? "UNKNOWN"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink-secondary">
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
                        <Button size="sm" variant="outline" onClick={() => setInspectOrder(o)}>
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

        <Dialog open={Boolean(inspectOrder)} onOpenChange={(o) => !o && setInspectOrder(null)}>
          {inspectOrder && (
            <DialogContent title={`Order ${inspectOrder.orderNumber}`}>
              <div className="space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-ink-secondary">Current Status</span>
                  <Badge variant="stars">{inspectOrder.status}</Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-secondary">Supplier Reference</span>
                  <span className="font-mono text-ink">
                    {inspectOrder.supplierOrderId ?? "No supplier reference provided"}
                  </span>
                </div>
                {inspectOrder.failureReason && (
                  <div className="rounded-lg bg-danger-bg p-3 text-danger">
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
                          className="rounded-lg border border-hairline bg-subtle p-2.5"
                        >
                          <div className="flex justify-between font-mono font-semibold">
                            <span>Attempt #{a.attemptNumber}</span>
                            <span>{a.status}</span>
                          </div>
                          {a.acceptedCostUsd && (
                            <p className="mt-0.5 font-mono text-ink-secondary">
                              Accepted Cost: {formatUsd(a.acceptedCostUsd)}
                            </p>
                          )}
                          {a.errorMessage && <p className="mt-1 text-danger">{a.errorMessage}</p>}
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
                        onClick={() => reconcileOrder(inspectOrder.id)}
                      >
                        <RefreshCw className="h-4 w-4" />
                        Reconcile Status with Supplier
                      </Button>
                    )}

                    {inspectOrder.requiresManualReview && (
                      <div className="space-y-2 pt-2">
                        <Input
                          placeholder="Operator resolution note..."
                          value={reviewNote}
                          onChange={(e) => setReviewNote(e.target.value)}
                        />
                        <Button
                          variant="outline"
                          className="w-full"
                          onClick={() => markReviewed(inspectOrder.id)}
                        >
                          Mark Reviewed
                        </Button>
                      </div>
                    )}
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
    return (
      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-ink">Telegram Stars (XTR) Ledger</h2>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                <tr>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Charge ID</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Verified At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {transactions.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3 font-mono font-semibold text-ink">
                      {t.order.orderNumber}
                    </td>
                    <td className="px-4 py-3 font-mono text-ink-secondary">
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
    return (
      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-ink">Refund Requests</h2>
        </CardHeader>
        <CardContent className="space-y-3">
          {refunds.length === 0 ? (
            <p className="py-6 text-center text-xs text-ink-muted">No refund requests recorded.</p>
          ) : (
            refunds.map((r) => (
              <div
                key={r.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-hairline p-4 sm:flex-row sm:items-center"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-ink">{r.order.orderNumber}</span>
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
                    <span className="font-mono font-semibold tabular-nums">
                      ⭐ {formatXtr(r.requestedXtr)}
                    </span>
                  </div>
                  <p className="text-ink-secondary">{r.reason}</p>
                  {r.externalRefundError && (
                    <p className="text-danger">{r.externalRefundError}</p>
                  )}
                </div>
                {canRefund && r.status === "PENDING" && (
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => handleRefund(r.id, true)}>
                      Approve & Refund
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => handleRefund(r.id, false)}>
                      Reject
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

  if (mode === "customers") {
    return (
      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-ink">Customer Directory</h2>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                <tr>
                  <th className="px-4 py-3">Telegram ID</th>
                  <th className="px-4 py-3">Handle</th>
                  <th className="px-4 py-3">Orders</th>
                  <th className="px-4 py-3">Total Spend</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3 font-mono font-semibold text-ink">{c.telegramId}</td>
                    <td className="px-4 py-3 text-ink-secondary">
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
                          onClick={() => toggleCustomerBlock(c)}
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

  return (
    <Card>
      <CardHeader>
        <h2 className="text-sm font-semibold text-ink">Support Inbox</h2>
      </CardHeader>
      <CardContent className="space-y-4">
        {tickets.length === 0 ? (
          <p className="py-6 text-center text-xs text-ink-muted">No support tickets open.</p>
        ) : (
          tickets.map((t) => (
            <div key={t.id} className="space-y-3 rounded-xl border border-hairline p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-semibold text-ink">
                  {t.ticketNumber} · {t.category} · TG {t.user.telegramId}
                </span>
                <Badge variant={t.status === "RESOLVED" ? "verified" : "stars"}>{t.status}</Badge>
              </div>
              <p className="text-sm font-semibold text-ink">{t.subject}</p>
              <div className="space-y-1.5 rounded-lg bg-subtle p-3">
                {t.messages.map((m) => (
                  <p key={m.id} className="text-ink-secondary">
                    <span className="font-mono font-semibold text-ink">{m.senderType}:</span>{" "}
                    {m.body}
                  </p>
                ))}
              </div>
              {canSupport && (
                <div className="flex flex-wrap gap-2">
                  <Input
                    placeholder="Type support reply..."
                    value={replyByTicket[t.id] ?? ""}
                    onChange={(e) =>
                      setReplyByTicket((prev) => ({ ...prev, [t.id]: e.target.value }))
                    }
                    className="flex-1"
                  />
                  <Button size="sm" onClick={() => sendTicketReply(t.id, false)}>
                    <Send className="h-3.5 w-3.5" />
                    Reply
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => sendTicketReply(t.id, true)}>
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
