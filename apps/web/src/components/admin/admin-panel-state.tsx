"use client";
import * as React from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export type PanelState = "loading" | "ready" | "error";
export async function readAdmin<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) {
    if (response.status === 401) throw new Error("Session expired. Sign in again.");
    if (response.status === 403) throw new Error("You do not have permission to view these records.");
    throw new Error("Unable to load records. Try refreshing.");
  }
  const json = await response.json() as T & { ok?: boolean };
  if (json.ok !== true) throw new Error("The server returned incomplete data.");
  return json;
}
export function requireList<T>(value: T[] | undefined): T[] {
  if (!Array.isArray(value)) throw new Error("The server returned incomplete records.");
  return value;
}
export function useAdminRead(key: string, read: (signal: AbortSignal) => Promise<void>) {
  const [result, setResult] = React.useState<{ key: string; state: PanelState; message: string }>({ key: "", state: "loading", message: "" });
  const request = React.useRef<AbortController | null>(null);
  const load = React.useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setResult({ key, state: "loading", message: "" });
    try {
      await read(controller.signal);
      if (!controller.signal.aborted && request.current === controller) setResult({ key, state: "ready", message: "" });
    } catch (error) {
      if (!controller.signal.aborted && request.current === controller) setResult({ key, state: "error", message: error instanceof Error ? error.message : "Unable to load records." });
    }
  }, [key, read]);
  React.useEffect(() => { void load(); return () => request.current?.abort(); }, [load]);
  const current = result.key === key ? result : { key, state: "loading" as const, message: "" };
  return { ...current, load };
}
export function useAdminActions(ready: boolean) {
  const lock = React.useRef(false);
  const [busy, setBusy] = React.useState(false);
  async function run(action: () => Promise<void>, confirmation?: string) {
    if (!ready || lock.current) return;
    lock.current = true;
    try {
      if (confirmation && !window.confirm(confirmation)) return;
      setBusy(true);
      await action();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, run };
}
export function PanelStatus({ state, message, onRefresh, busy, children }: {
  state: PanelState; message: string; onRefresh: () => void; busy: boolean; children?: React.ReactNode;
}) {
  return <section className="min-w-0 space-y-3" aria-label="Records status">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-surface p-3">
      <p className="text-sm text-ink-secondary" role={state === "error" ? "alert" : "status"}>
        {state === "loading" ? "Loading records…" : state === "error" ? message : busy ? "Action in progress. Do not submit again." : "Records loaded. Refresh to check for changes."}
      </p>
      <Button variant="outline" size="sm" disabled={state === "loading" || busy} onClick={onRefresh}><RefreshCw aria-hidden="true" className="h-4 w-4" /> {state === "error" ? "Retry records" : "Refresh records"}</Button>
    </div>
    {state === "ready" ? children : null}
  </section>;
}
