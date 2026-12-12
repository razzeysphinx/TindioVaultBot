"use client";

import * as React from "react";
import { useMiniAppSdkState } from "./sdk-state";
import type { MiniAppBootstrap, MiniAppCart, MiniAppOrder, MiniAppProduct, MiniAppTicket } from "./types";
import type { MiniTab } from "./store-navigation";

export type ResourceStatus = "idle" | "loading" | "ready" | "error";
type ApiFetch = <T>(url: string, init?: RequestInit, overrideInitData?: string) => Promise<T>;

function useRemoteList<T>(load: (signal: AbortSignal) => Promise<T[]>, enabled: boolean) {
  const [items, setItems] = React.useState<T[]>([]);
  const [status, setStatus] = React.useState<ResourceStatus>("idle");
  const request = React.useRef<AbortController | null>(null);
  const refresh = React.useCallback(async (background = false, signal?: AbortSignal) => {
    if (signal?.aborted) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    if (!background) setStatus("loading");
    try {
      const result = await load(controller.signal);
      if (controller.signal.aborted || request.current !== controller) return;
      setItems(result);
      setStatus("ready");
    } catch {
      if (!background && !controller.signal.aborted && request.current === controller) setStatus("error");
    } finally { signal?.removeEventListener("abort", cancel); }
  }, [load]);
  React.useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);
  React.useEffect(() => () => request.current?.abort(), []);
  return { items, status, refresh };
}

const emptyCart: MiniAppCart = { items: [], totalXtr: 0, totalQuantity: 0, hasUnavailable: false };

export function useMiniAppData(tab: MiniTab, profileOpen: boolean) {
  const sdkState = useMiniAppSdkState();
  const sdkSettled = sdkState !== "loading";
  const token = React.useRef("");
  const [initData, setInitData] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [refreshError, setRefreshError] = React.useState(false);
  const dismissRefreshError = React.useCallback(() => setRefreshError(false), []);
  const [retryCount, setRetryCount] = React.useState(0);
  const [bootstrap, setBootstrap] = React.useState<MiniAppBootstrap | null>(null);
  const [products, setProducts] = React.useState<MiniAppProduct[]>([]);
  const [cart, setCart] = React.useState<MiniAppCart>(emptyCart);
  const coreRefresh = React.useRef<AbortController | null>(null);
  const invalidateCoreRefresh = React.useCallback(() => {
    coreRefresh.current?.abort();
    coreRefresh.current = null;
  }, []);

  const apiFetch: ApiFetch = React.useCallback(async <T,>(url: string, init?: RequestInit, overrideInitData?: string) => {
    const signed = overrideInitData ?? token.current;
    if (!signed) throw new Error("Open the store in Telegram to reconnect.");
    const headers = new Headers(init?.headers);
    headers.set("Content-Type", "application/json");
    headers.set("X-Telegram-Init-Data", signed);
    const res = await fetch(url, { ...init, headers, cache: "no-store" });
    const json = (await res.json()) as T & { error?: { message?: string } };
    if (!res.ok) throw new Error(json.error?.message ?? `Request failed (${res.status})`);
    return json;
  }, []);

  // sdkSettled deliberately stays true if the late SDK changes unavailable -> ready.
  // A successfully authenticated user is not silently replaced with another identity.
  React.useEffect(() => {
    if (!sdkSettled) return;
    const controller = new AbortController();
    async function initialize() {
      setLoading(true);
      setError(null);
      try {
        const tg = window.Telegram?.WebApp;
        tg?.ready?.();
        tg?.expand?.();
        let signed = tg?.initData ?? "";
        if (!signed) {
          if (process.env.NODE_ENV === "production") throw new Error("TELEGRAM_REQUIRED");
          // Existing dev-only endpoint returns a server-signed test fixture.
          const response = await fetch("/api/miniapp/dev-session", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
            cache: "no-store", signal: controller.signal
          });
          if (!response.ok) throw new Error("TELEGRAM_REQUIRED");
          const body = (await response.json()) as { initData?: string };
          signed = body.initData ?? "";
          // Prefer real Telegram data if the SDK arrived while requesting the dev fixture.
          signed = window.Telegram?.WebApp?.initData || signed;
        }
        if (!signed) throw new Error("TELEGRAM_REQUIRED");
        const boot = await apiFetch<MiniAppBootstrap>("/api/miniapp/bootstrap", { signal: controller.signal }, signed);
        if (controller.signal.aborted) return;
        token.current = signed;
        setInitData(signed);
        setBootstrap(boot);
        setProducts(boot.products);
        setCart(boot.cart);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error && err.message === "TELEGRAM_REQUIRED"
          ? "Open TindioVault inside Telegram to authenticate your Mini App session."
          : "Unable to connect to the store. Check your connection or reopen it in Telegram.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void initialize();
    return () => controller.abort();
  }, [sdkSettled, retryCount, apiFetch]);

  const retryConnection = React.useCallback(() => setRetryCount((n) => n + 1), []);
  const fetchOrders = React.useCallback(async (signal: AbortSignal) => {
    const response = await apiFetch<{ orders: MiniAppOrder[] }>("/api/miniapp/orders", { signal });
    return response.orders;
  }, [apiFetch]);
  const fetchTickets = React.useCallback(async (signal: AbortSignal) => {
    const response = await apiFetch<{ tickets: MiniAppTicket[] }>("/api/miniapp/support", { signal });
    return response.tickets;
  }, [apiFetch]);
  const orders = useRemoteList(fetchOrders, Boolean(initData) && (tab === "orders" || profileOpen));
  const tickets = useRemoteList(fetchTickets, Boolean(initData) && tab === "support");

  const refreshCore = React.useCallback(async () => {
    if (!token.current) return;
    coreRefresh.current?.abort();
    const controller = new AbortController();
    coreRefresh.current = controller;
    setRefreshError(false);
    try {
      const boot = await apiFetch<MiniAppBootstrap>("/api/miniapp/bootstrap", { signal: controller.signal });
      if (controller.signal.aborted || coreRefresh.current !== controller) return;
      setBootstrap(boot);
      setCart(boot.cart);
      // Do not overwrite filtered catalog results with the initial catalog page.
    } catch {
      if (!controller.signal.aborted && coreRefresh.current === controller) setRefreshError(true);
    }
  }, [apiFetch]);
  React.useEffect(() => () => coreRefresh.current?.abort(), []);

  // Retain existing post-payment/refund refresh semantics, without blocking the whole UI.
  const refreshOrders = orders.refresh;
  const loadAllData = React.useCallback(async (background = false) => {
    await Promise.all([refreshCore(), refreshOrders(background)]);
  }, [refreshCore, refreshOrders]);

  return { initData, loading, error, retryConnection, refreshError, dismissRefreshError, refreshCore, apiFetch,
    invalidateCoreRefresh, bootstrap, setBootstrap, products, setProducts, cart, setCart,
    orders: orders.items, ordersStatus: orders.status, refreshOrders,
    tickets: tickets.items, ticketsStatus: tickets.status, refreshTickets: tickets.refresh,
    loadAllData };
}
