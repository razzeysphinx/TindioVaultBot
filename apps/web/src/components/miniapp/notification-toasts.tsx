"use client";
import * as React from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface MiniAppNotice {
  id: string;
  type: "success" | "error" | "info";
  text: string;
  onDismiss: () => void;
  action?: { label: string; onClick: () => void; disabled?: boolean };
}

function Toast({ notice }: { notice: MiniAppNotice }) {
  const dismiss = React.useRef(notice.onDismiss);
  React.useEffect(() => { dismiss.current = notice.onDismiss; }, [notice.onDismiss]);
  const start = React.useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = React.useState(0);
  const [hovered, setHovered] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const [gesturing, setGesturing] = React.useState(false);
  React.useEffect(() => {
    if (notice.type !== "success" || hovered || focused || gesturing) return;
    const timer = setTimeout(() => dismiss.current(), 7000);
    return () => clearTimeout(timer);
  }, [notice.type, notice.text, hovered, focused, gesturing]);
  function finish(event: React.PointerEvent<HTMLDivElement>) {
    const first = start.current;
    start.current = null; setDrag(0); setGesturing(false);
    if (first && Math.abs(event.clientX - first.x) >= 60 && Math.abs(event.clientX - first.x) > Math.abs(event.clientY - first.y) * 1.5) notice.onDismiss();
  }
  const Icon = notice.type === "success" ? CheckCircle2 : notice.type === "error" ? AlertCircle : Info;
  return <div role={notice.type === "error" ? "alert" : "status"} aria-live={notice.type === "error" ? "assertive" : "polite"}
    aria-atomic="true" className={cn("pointer-events-auto flex min-w-0 items-start gap-2 rounded-xl border p-3 text-sm shadow-lg motion-reduce:transition-none",
      notice.type === "error" ? "border-[var(--status-danger-border)] bg-danger-bg text-danger" : notice.type === "success" ? "border-[var(--status-verified-border)] bg-verified-bg text-verified" : "border-hairline bg-surface text-ink-secondary")}
    style={{ touchAction: "pan-y", transform: drag ? `translateX(${drag}px)` : undefined }}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocusCapture={() => setFocused(true)} onBlurCapture={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); notice.onDismiss(); } }}
    onPointerDown={event => {
      if (!event.isPrimary || (event.target as Element).closest("button,a,input,textarea")) return;
      event.preventDefault(); start.current = { x: event.clientX, y: event.clientY }; setGesturing(true); event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => { if (start.current && Math.abs(event.clientX - start.current.x) > Math.abs(event.clientY - start.current.y)) setDrag(event.clientX - start.current.x); }}
    onPointerUp={finish} onPointerCancel={() => { start.current = null; setDrag(0); setGesturing(false); }}>
    <div aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center"><Icon className="h-4 w-4" /></div>
    <div className="min-w-0 flex-1 py-2"><p className="[overflow-wrap:anywhere]">{notice.text}</p>
      {notice.action && <Button variant="outline" size="sm" className="pointer-events-auto mt-2" disabled={notice.action.disabled} onClick={notice.action.onClick}>{notice.action.label}</Button>}
    </div>
    <Button type="button" variant="ghost" size="icon" className="pointer-events-auto" aria-label="Dismiss notification" onClick={notice.onDismiss}><X aria-hidden="true" className="h-4 w-4" /></Button>
  </div>;
}

export function NotificationToasts({ notices, recovery }: { notices: MiniAppNotice[]; recovery?: MiniAppNotice["action"] }) {
  if (!notices.length && !recovery) return null;
  return <section role="region" aria-label="Notifications" className="pointer-events-none fixed inset-x-4 z-[60] mx-auto max-h-[50vh] max-w-md space-y-2 overflow-x-hidden overflow-y-auto p-1 sm:left-auto sm:right-4 sm:mx-0 sm:w-[26rem]"
    style={{ top: "calc(1rem + env(safe-area-inset-top, 0px))" }}>
    {notices.map(notice => <Toast key={notice.id} notice={notice} />)}
    {recovery && <div className="pointer-events-auto flex justify-end"><Button variant="outline" className="bg-surface shadow-lg" disabled={recovery.disabled} onClick={recovery.onClick}>{recovery.label}</Button></div>}
  </section>;
}
