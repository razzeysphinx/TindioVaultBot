"use client";

import { Button } from "@/components/ui/button";
import { formatXtr } from "@/lib/utils";
import type { PendingCheckout } from "./types";

export function PendingCheckoutCard({
  order,
  busy,
  canPay,
  onResume,
  onAbandon,
  onRefresh,
  onSupport
}: {
  order: PendingCheckout;
  busy: boolean;
  canPay: boolean;
  onResume: () => void;
  onAbandon: () => void;
  onRefresh: () => void;
  onSupport: () => void;
}) {
  return (
    <section
      aria-label="Pending checkout"
      className="min-w-0 space-y-3 rounded-lg border border-hairline bg-surface p-4"
    >
      <div>
        <h2 className="font-semibold">Existing checkout</h2>
        <p className="text-sm text-ink-secondary [overflow-wrap:anywhere]">{order.orderNumber}</p>
      </div>
      <p role="status" className="text-sm text-ink-secondary">
        {order.multiple
          ? "Several unresolved orders need support review."
          : order.paymentPending
            ? "Payment approval is awaiting confirmation. Do not pay again."
            : order.termsOutdated
              ? "Terms changed. Abandon this unpaid invoice, review the new terms, then start a new purchase."
              : "An unpaid invoice already exists. Review it before continuing or abandon it to change your purchase."}
      </p>
      <div className="space-y-2">
        {order.items.map((item) => (
          <div key={item.productId} className="flex min-w-0 flex-wrap justify-between gap-2 text-sm">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {item.productTitleSnapshot} × {item.quantity}
            </span>
            <span className="tabular-nums">{formatXtr(item.lineTotalXtr)}</span>
          </div>
        ))}
      </div>
      <p className="font-semibold tabular-nums">Total: {formatXtr(order.totalXtr)}</p>
      <div className="flex flex-wrap gap-2">
        {order.canResume && (
          <>
            <Button disabled={busy || !canPay || Boolean(order.termsOutdated)} onClick={onResume}>
              Resume checkout
            </Button>
            <Button variant="outline" disabled={busy} onClick={onAbandon}>
              Abandon unpaid invoice
            </Button>
          </>
        )}
        <Button variant="outline" disabled={busy} onClick={onRefresh}>
          Check checkout status
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onSupport}>
          Contact support
        </Button>
      </div>
    </section>
  );
}
