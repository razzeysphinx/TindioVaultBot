"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Result = {
  outcome: string;
  nextOffset?: number | null;
  incomingNextOffset?: number | null;
  outgoingNextOffset?: number | null;
};

export function LedgerReconciliation({
  endpoint,
  mode,
  chargeId,
  evidenceConfirmed = false,
  disabled,
  onRefresh
}: {
  endpoint: string;
  mode: "refund" | "checkout" | "duplicate";
  chargeId?: string;
  evidenceConfirmed?: boolean;
  disabled: boolean;
  onRefresh: () => void;
}) {
  const [offset, setOffset] = React.useState("0");
  const [outgoing, setOutgoing] = React.useState("0");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const lock = React.useRef(false);
  const valid = (s: string) => /^\d+$/.test(s) && Number.isSafeInteger(Number(s)) && Number(s) <= 1_000_000;

  async function check() {
    if (disabled || lock.current || !valid(offset) || (mode === "duplicate" && (!chargeId || !valid(outgoing)))) {
      return;
    }
    lock.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const body =
        mode === "duplicate"
          ? { chargeId, incomingOffset: Number(offset), outgoingOffset: Number(outgoing) }
          : { offset: Number(offset) };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(body)
      });
      const json = (await res.json()) as { result?: Result; error?: { message?: string } };
      if (!res.ok || !json.result) throw new Error(json.error?.message ?? "Reconciliation not confirmed");
      const r = json.result;
      if (r.outcome === "CONFIRMED" || r.outcome === "RECORDED_FOR_REVIEW") {
        setMessage(
          r.outcome === "CONFIRMED"
            ? "Positive evidence confirmed and recorded. No additional refund sent."
            : "Payment recorded for operator review. No supplier purchase started."
        );
        onRefresh();
      } else {
        setMessage(
          "No matching evidence on these pages. This is not proof of failure. Keep the financial hold; investigate another page or contact Telegram support."
        );
        const next = mode === "duplicate" ? r.incomingNextOffset : r.nextOffset;
        if (typeof next === "number") setOffset(String(next));
        if (typeof r.outgoingNextOffset === "number") setOutgoing(String(r.outgoingNextOffset));
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Outcome unresolved; do not repeat a financial action.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-hairline bg-surface p-3 text-xs">
      <p className="font-semibold text-ink">
        {evidenceConfirmed ? "Confirmed externally · accounting recovery" : "Telegram transaction evidence"}
      </p>
      <p className="text-ink-secondary">
        {evidenceConfirmed
          ? "Finish the local database record without sending another refund."
          : "Read-only ledger check. Missing evidence does not release a hold or authorize a new payment."}
      </p>
      {!evidenceConfirmed && (
        <div className="flex flex-wrap gap-2">
          <label className="min-w-0 flex-1 space-y-1 text-ink-secondary">
            <span>{mode === "duplicate" ? "Incoming offset" : "Ledger offset"}</span>
            <Input
              inputMode="numeric"
              value={offset}
              onChange={(e) => setOffset(e.target.value)}
              disabled={busy || disabled}
            />
          </label>
          {mode === "duplicate" && (
            <label className="min-w-0 flex-1 space-y-1 text-ink-secondary">
              <span>Outgoing offset</span>
              <Input
                inputMode="numeric"
                value={outgoing}
                onChange={(e) => setOutgoing(e.target.value)}
                disabled={busy || disabled}
              />
            </label>
          )}
        </div>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy || disabled || !valid(offset) || (mode === "duplicate" && (!chargeId || !valid(outgoing)))}
        onClick={() => void check()}
      >
        {busy ? "Checking…" : evidenceConfirmed ? "Finish accounting" : "Check Telegram ledger"}
      </Button>
      {message && (
        <p role="status" className="text-ink-secondary [overflow-wrap:anywhere]">
          {message}
        </p>
      )}
    </div>
  );
}
