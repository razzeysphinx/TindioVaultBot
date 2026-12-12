"use client";

import * as React from "react";

// Only authenticated store reads belong here. Never retry checkout or fulfillment.
export function useOrderRefresh(scope: string | null, refresh: (signal: AbortSignal) => Promise<void>) {
  const latest = React.useRef(refresh);
  React.useEffect(() => { latest.current = refresh; }, [refresh]);
  React.useEffect(() => {
    if (!scope) return;
    return startOrderRefresh(signal => latest.current(signal));
  }, [scope]);
}

export function startOrderRefresh(refresh: (signal: AbortSignal) => Promise<void>) {
    let stopped = false, inFlight = false, attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    const visible = () => document.visibilityState !== "hidden";
    const schedule = () => {
      if (!stopped && visible() && attempts < 40) timer = setTimeout(() => { void tick(); }, 3000);
    };
    async function tick() {
      clearTimeout(timer);
      if (stopped || inFlight || !visible() || attempts >= 40) return;
      inFlight = true;
      attempts++;
      request = new AbortController();
      timeout = setTimeout(() => request?.abort(), 10_000);
      try { await refresh(request.signal); } catch { /* Keep manual recovery available. */ }
      finally { clearTimeout(timeout); inFlight = false; schedule(); }
    }
    const resume = () => {
      clearTimeout(timer);
      if (visible()) void tick();
      else request?.abort();
    };
    schedule();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(timeout);
      request?.abort();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
    };
}
