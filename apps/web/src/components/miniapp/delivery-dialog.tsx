"use client";
import * as React from "react";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
export type RevealedDelivery = { orderNumber: string; deliverySummary: string; items: Array<{ title: string; sku: string; delivery: Record<string, unknown> }> };
export function DeliveryDialog({ delivery, onClose }: { delivery: RevealedDelivery; onClose: () => void }) {
  const [result, setResult] = React.useState<{ index: number; text: string } | null>(null);
  const [copying, setCopying] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function copy(index: number, value: string) {
    if (copying) return;
    setCopying(true); setResult(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(value);
      if (alive.current) setResult({ index, text: "Copied" });
    } catch {
      if (alive.current) setResult({ index, text: "Could not copy. Select the text manually." });
    } finally { if (alive.current) setCopying(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent title={`Delivery — ${delivery.orderNumber}`} description="Keep these purchase details private.">
    <div className="space-y-4"><p className="text-sm text-ink-secondary [overflow-wrap:anywhere]">{delivery.deliverySummary}</p>
      {delivery.items.map((item, index) => {
        const payload = JSON.stringify(item.delivery, null, 2);
        return <section key={`${item.sku}-${index}`} className="space-y-2 rounded-lg border border-hairline bg-subtle p-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{item.title}</h3><Button variant="outline" size="sm" disabled={copying} onClick={() => void copy(index, payload)}><Copy aria-hidden="true" className="h-4 w-4" /> Copy</Button></div><pre className="select-text whitespace-pre-wrap rounded-lg bg-surface p-3 font-mono text-xs [overflow-wrap:anywhere]">{payload}</pre>{result?.index === index && <p role="status" className="text-xs text-ink-secondary">{result.text}</p>}</section>;
      })}
      <p className="text-xs text-ink-secondary">Copied content remains in your device clipboard until you replace it. Do not share it publicly.</p><Button variant="outline" className="w-full" onClick={onClose}>Hide delivery</Button>
    </div>
  </DialogContent></Dialog>;
}
