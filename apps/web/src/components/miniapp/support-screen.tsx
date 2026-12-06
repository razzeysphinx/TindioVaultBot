"use client";
import type { FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { ResourceState } from "./resource-state";
import type { ResourceStatus } from "./use-miniapp-data";
import type { MiniAppOrder, MiniAppTicket } from "./types";

export function SupportScreen({ handle, tickets, status, busy, category, subject, message, linkedOrder, onCategory, onSubject, onMessage, onUnlink, onSubmit, onRefresh }: {
  handle: string; tickets: MiniAppTicket[]; status: ResourceStatus; busy: boolean;
  category: string; subject: string; message: string; linkedOrder: MiniAppOrder | null;
  onCategory: (value: string) => void; onSubject: (value: string) => void; onMessage: (value: string) => void;
  onUnlink: () => void; onSubmit: (e: FormEvent) => void; onRefresh: () => void;
}) {
  return <section aria-labelledby="support-heading" className="min-w-0 space-y-4">
    <div><h1 id="support-heading" className="text-2xl font-semibold tracking-tight">Support &amp; payment help</h1><p className="mt-1 text-sm text-ink-secondary">Get assistance with your orders and Telegram Stars payments.</p></div>
    <div className="rounded-lg border border-hairline bg-surface p-4 text-sm text-ink-secondary space-y-2"><p>For payment questions, you can also use /paysupport in the official bot.</p><p className="[overflow-wrap:anywhere]">Support contact: {handle}</p><p className="font-medium text-ink">Never share purchased codes, passwords or payment credentials in support messages.</p></div>
    <form onSubmit={onSubmit} className="space-y-3 rounded-[var(--tv-radius)] border border-hairline bg-surface p-4">
      <h2 className="font-semibold">Open a Support Ticket</h2>
      {linkedOrder && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-subtle p-3 text-sm"><span className="min-w-0 [overflow-wrap:anywhere]">Related order: {linkedOrder.orderNumber}</span><Button variant="ghost" size="sm" disabled={busy} onClick={onUnlink} type="button">Remove link</Button></div>}
      <label className="block space-y-1 text-sm font-medium">Topic<Select disabled={busy} value={category} onChange={e => onCategory(e.target.value)}><option value="GENERAL">General Inquiry</option><option value="PAYMENT">Telegram Stars Payment</option><option value="DELIVERY">Digital Delivery Issue</option><option value="REFUND">Refund Question</option></Select></label>
      <label className="block space-y-1 text-sm font-medium">Subject<Input required minLength={3} maxLength={140} disabled={busy} placeholder="Short summary of your issue" value={subject} onChange={e => onSubject(e.target.value)} /></label>
      <label className="block space-y-1 text-sm font-medium">Details<Textarea required minLength={5} maxLength={2000} disabled={busy} placeholder="Include order number if applicable..." value={message} onChange={e => onMessage(e.target.value)} /></label>
      <p className="text-xs text-ink-muted text-right">{message.length}/2000</p>
      <Button type="submit" disabled={busy || subject.trim().length < 3 || message.trim().length < 5} className="w-full">Submit Ticket</Button>
    </form>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Your Tickets{status === "ready" ? ` (${tickets.length})` : ""}</h2><Button variant="outline" size="sm" disabled={busy || status === "loading"} onClick={onRefresh}><RefreshCw aria-hidden="true" className="h-4 w-4" /> Refresh tickets</Button></div>
    {status !== "ready" ? <ResourceState status={status} name="support tickets" onRetry={onRefresh} /> : tickets.length === 0 ? <p className="rounded-lg border border-hairline bg-surface p-4 text-sm text-ink-secondary">No support tickets opened yet.</p> : tickets.map(t => <article key={t.id} className="min-w-0 space-y-3 rounded-lg border border-hairline bg-surface p-4"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono text-xs [overflow-wrap:anywhere]">{t.ticketNumber}</span><Badge variant={t.status === "RESOLVED" || t.status === "CLOSED" ? "neutral" : "stars"}>{({OPEN:"Open",IN_PROGRESS:"In progress",RESOLVED:"Resolved",CLOSED:"Closed"} as Record<string,string>)[t.status] ?? "Status unavailable"}</Badge></div><h3 className="font-semibold [overflow-wrap:anywhere]">{t.subject}</h3><div className="space-y-2 border-t border-hairline pt-3">{t.messages.map(m => <div key={m.id} className="rounded-lg bg-subtle p-3 text-sm"><p className="text-xs font-semibold text-ink-secondary">{m.senderType === "CUSTOMER" ? "You" : m.senderType === "ADMIN" ? "Support" : "System"} · {new Date(m.createdAt).toLocaleString()}</p><p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p></div>)}</div></article>)}
  </section>;
}
