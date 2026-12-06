"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Home,
  KeyRound,
  LifeBuoy,
  Minus,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingCart,
  Star,
  Trash2,
  User as UserIcon
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatXtr } from "@/lib/utils";
import type {
  MiniAppBootstrap,
  MiniAppCart,
  MiniAppOrder,
  MiniAppProduct,
  MiniAppTicket
} from "./types";

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData?: string;
        ready?: () => void;
        expand?: () => void;
        openInvoice?: (url: string, cb?: (status: string) => void) => void;
        themeParams?: Record<string, string>;
      };
    };
  }
}

type MiniTab = "home" | "catalog" | "cart" | "orders" | "support";

const STATUS_BADGE_MAP: Record<string, "verified" | "stars" | "danger" | "neutral" | "accent"> = {
  FULFILLED: "verified",
  PAID_VERIFIED: "accent",
  FULFILLMENT_QUEUED: "accent",
  SUPPLIER_PROCESSING: "stars",
  AWAITING_PAYMENT: "neutral",
  UNCERTAIN: "stars",
  FAILED: "danger",
  REFUND_REQUESTED: "stars",
  REFUNDED: "neutral"
};

export function MiniAppShell() {
  const [initData, setInitData] = React.useState<string>("");
  const [tab, setTab] = React.useState<MiniTab>("home");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [banner, setBanner] = React.useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  const [bootstrap, setBootstrap] = React.useState<MiniAppBootstrap | null>(null);
  const [products, setProducts] = React.useState<MiniAppProduct[]>([]);
  const [cart, setCart] = React.useState<MiniAppCart>({
    items: [],
    totalXtr: 0,
    totalQuantity: 0,
    hasUnavailable: false
  });
  const [orders, setOrders] = React.useState<MiniAppOrder[]>([]);
  const [tickets, setTickets] = React.useState<MiniAppTicket[]>([]);

  // Catalog filters
  const [selectedCategory, setSelectedCategory] = React.useState<string>("");
  const [searchQuery, setSearchQuery] = React.useState<string>("");
  const [inStockOnly, setInStockOnly] = React.useState<boolean>(false);
  const [sortBy, setSortBy] = React.useState<string>("featured");

  // Modals & interactive flows
  const [activeProduct, setActiveProduct] = React.useState<MiniAppProduct | null>(null);
  const [detailQty, setDetailQty] = React.useState(1);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);

  const [pendingPreviewOrder, setPendingPreviewOrder] = React.useState<{
    id: string;
    orderNumber: string;
    totalXtr: number;
    message: string;
  } | null>(null);

  const [revealedDelivery, setRevealedDelivery] = React.useState<{
    orderNumber: string;
    deliverySummary: string;
    items: Array<{ title: string; sku: string; delivery: Record<string, unknown> }>;
  } | null>(null);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  const [refundOrder, setRefundOrder] = React.useState<MiniAppOrder | null>(null);
  const [refundReason, setRefundReason] = React.useState("");

  const [showProfileModal, setShowProfileModal] = React.useState(false);

  // Support form
  const [ticketCategory, setTicketCategory] = React.useState("GENERAL");
  const [ticketSubject, setTicketSubject] = React.useState("");
  const [ticketMessage, setTicketMessage] = React.useState("");

  const apiFetch = React.useCallback(
    async <T,>(url: string, init?: RequestInit, overrideInitData?: string): Promise<T> => {
      const token = overrideInitData ?? initData;
      const res = await fetch(url, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Init-Data": token,
          ...(init?.headers ?? {})
        }
      });
      const json = (await res.json()) as T & {
        ok?: boolean;
        error?: { code: string; message: string };
      };
      if (!res.ok) {
        throw new Error(json.error?.message ?? `Request failed (${res.status})`);
      }
      return json;
    },
    [initData]
  );

  const loadAllData = React.useCallback(async (signedInitData: string) => {
    setLoading(true);
    setError(null);
    try {
      const boot = await apiFetch<MiniAppBootstrap>("/api/miniapp/bootstrap", undefined, signedInitData);
      setBootstrap(boot);
      setProducts(boot.products);
      setCart(boot.cart);

      const [ordersRes, ticketsRes] = await Promise.all([
        apiFetch<{ orders: MiniAppOrder[] }>("/api/miniapp/orders", undefined, signedInitData),
        apiFetch<{ tickets: MiniAppTicket[] }>("/api/miniapp/support", undefined, signedInitData)
      ]);
      setOrders(ordersRes.orders);
      setTickets(ticketsRes.tickets);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load storefront");
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  React.useEffect(() => {
    let cancelled = false;
    async function initSession() {
      const tg = window.Telegram?.WebApp;
      if (tg) {
        tg.ready?.();
        tg.expand?.();
      }
      let rawInit = tg?.initData ?? "";
      if (!rawInit) {
        // Non-production dev/E2E fallback obtains a real HMAC-signed initData from the server
        const devRes = await fetch("/api/miniapp/dev-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({})
        });
        if (!devRes.ok) {
          if (!cancelled) {
            setError("Open TindioVault inside Telegram to authenticate your Mini App session.");
            setLoading(false);
          }
          return;
        }
        const devJson = (await devRes.json()) as { initData: string };
        rawInit = devJson.initData;
      }
      if (!cancelled) {
        setInitData(rawInit);
        await loadAllData(rawInit);
      }
    }
    initSession();
    return () => {
      cancelled = true;
    };
  }, [loadAllData]);

  // Filtered catalog fetch
  React.useEffect(() => {
    if (!initData || tab !== "catalog") return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams();
        if (selectedCategory) qs.set("category", selectedCategory);
        if (searchQuery.trim()) qs.set("search", searchQuery.trim());
        if (inStockOnly) qs.set("inStock", "true");
        if (sortBy) qs.set("sort", sortBy);
        const res = await apiFetch<{ items: MiniAppProduct[] }>(
          `/api/miniapp/products?${qs.toString()}`
        );
        if (active) setProducts(res.items);
      } catch (err) {
        if (active) {
          setBanner({
            type: "error",
            text: err instanceof Error ? err.message : "Failed to filter catalog"
          });
        }
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, inStockOnly, initData, searchQuery, selectedCategory, sortBy, tab]);

  async function updateCartQty(productId: string, quantity: number) {
    setBusyAction(`cart:${productId}`);
    setBanner(null);
    try {
      const res = await apiFetch<{ cart: MiniAppCart }>("/api/miniapp/cart", {
        method: "PUT",
        body: JSON.stringify({ productId, quantity })
      });
      setCart(res.cart);
      if (quantity > 0) {
        setBanner({ type: "success", text: "Cart updated" });
      }
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Unable to update cart"
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAcceptTerms() {
    setBusyAction("terms");
    try {
      const res = await apiFetch<{ acceptedTermsAt: string }>("/api/miniapp/terms/accept", {
        method: "POST"
      });
      setBootstrap((prev) =>
        prev ? { ...prev, user: { ...prev.user, acceptedTermsAt: res.acceptedTermsAt } } : prev
      );
      setBanner({ type: "success", text: "Terms & Conditions accepted" });
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Failed" });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCheckout(directItems?: Array<{ productId: string; quantity: number }>) {
    setBusyAction("checkout");
    setBanner(null);
    try {
      const res = await apiFetch<{
        paymentMode: "live_invoice" | "dev_preview" | "disabled";
        invoiceUrl: string | null;
        message?: string;
        order: { id: string; orderNumber: string; totalXtr: number };
      }>("/api/miniapp/checkout", {
        method: "POST",
        body: JSON.stringify(directItems ? { items: directItems } : {})
      });

      if (res.paymentMode === "live_invoice" && res.invoiceUrl) {
        window.Telegram?.WebApp?.openInvoice?.(res.invoiceUrl, async (status) => {
          if (status === "paid") {
            setBanner({ type: "success", text: `Payment completed for ${res.order.orderNumber}` });
            await loadAllData(initData);
            setTab("orders");
          }
        });
      } else {
        setPendingPreviewOrder({
          id: res.order.id,
          orderNumber: res.order.orderNumber,
          totalXtr: res.order.totalXtr,
          message:
            res.message ??
            "Live Telegram Stars payments are currently disabled until owner approval."
        });
      }
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Checkout failed"
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDevSimulatePayment() {
    if (!pendingPreviewOrder) return;
    setBusyAction("dev-pay");
    try {
      const res = await apiFetch<{ order: MiniAppOrder }>("/api/miniapp/checkout/dev-simulate", {
        method: "POST",
        body: JSON.stringify({ orderId: pendingPreviewOrder.id })
      });
      setPendingPreviewOrder(null);
      setActiveProduct(null);
      await loadAllData(initData);
      setTab("orders");
      setBanner({
        type: "success",
        text: `Test payment verified · Order ${res.order.orderNumber} is ${res.order.status}`
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Test simulation failed"
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevealDelivery(orderId: string) {
    setBusyAction(`reveal:${orderId}`);
    try {
      const res = await apiFetch<{
        delivery: {
          orderNumber: string;
          deliverySummary: string;
          payload: {
            items: Array<{ title: string; sku: string; delivery: Record<string, unknown> }>;
          };
        };
      }>(`/api/miniapp/orders/${orderId}/delivery`);
      setRevealedDelivery({
        orderNumber: res.delivery.orderNumber,
        deliverySummary: res.delivery.deliverySummary,
        items: res.delivery.payload.items
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Could not decrypt delivery"
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSubmitRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!refundOrder) return;
    setBusyAction("refund");
    try {
      await apiFetch(`/api/miniapp/orders/${refundOrder.id}/refund`, {
        method: "POST",
        body: JSON.stringify({ reason: refundReason })
      });
      setRefundOrder(null);
      setRefundReason("");
      await loadAllData(initData);
      setBanner({ type: "success", text: "Refund request submitted for operator review" });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to submit refund request"
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateTicket(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction("ticket");
    try {
      const res = await apiFetch<{ ticket: MiniAppTicket }>("/api/miniapp/support", {
        method: "POST",
        body: JSON.stringify({
          category: ticketCategory,
          subject: ticketSubject,
          message: ticketMessage
        })
      });
      setTickets((prev) => [res.ticket, ...prev]);
      setTicketSubject("");
      setTicketMessage("");
      setBanner({
        type: "success",
        text: `Support ticket ${res.ticket.ticketNumber} created`
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Could not create ticket"
      });
    } finally {
      setBusyAction(null);
    }
  }

  function copyText(keyId: string, text: string) {
    navigator.clipboard?.writeText(text);
    setCopiedKey(keyId);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  if (loading) {
    return (
      <div className="tg-miniapp-shell tv-store-viewport bg-canvas px-4 py-6" role="status" aria-label="Loading storefront"><span className="sr-only">Loading storefront</span>
        <div className="mx-auto max-w-2xl space-y-4">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-28 w-full" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-44 w-full" />
            <Skeleton className="h-44 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !bootstrap) {
    return (
      <div className="tg-miniapp-shell tv-store-viewport flex items-center justify-center bg-canvas px-4">
        <Card className="w-full max-w-md">
          <CardContent className="space-y-4 p-6 text-center">
            <AlertCircle className="mx-auto h-10 w-10 text-danger" />
            <h1 className="text-lg font-semibold text-ink">Unable to Open Storefront</h1>
            <p className="text-sm text-ink-secondary">{error ?? "Session error"}</p>
            <Button onClick={() => loadAllData(initData)} className="w-full">
              <RefreshCw className="h-4 w-4" />
              Retry Connection
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="tg-miniapp-shell tv-store-viewport tv-store-shell bg-canvas text-ink">
      {/* Top Bar */}
      <header className="tv-store-header sticky top-0 z-30 border-b border-hairline bg-surface">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-subtle text-accent">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{bootstrap.brand.name}</p>
              <p className="truncate font-mono text-[11px] text-ink-muted">
                {bootstrap.flags.livePaymentsEnabled
                  ? "TELEGRAM STARS LIVE"
                  : "SAFE PREVIEW · MOCK MODE"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowProfileModal(true)}
            aria-label="Open customer profile"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-hairline bg-subtle px-3 text-xs font-medium text-ink hover:bg-[var(--accent-soft)]"
          >
            <UserIcon className="h-4 w-4 text-ink-secondary" />
            <span className="max-w-[90px] truncate">
              {bootstrap.user.firstName ?? bootstrap.user.username ?? "Profile"}
            </span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="tv-store-main mx-auto max-w-2xl space-y-5 px-4 pt-5">
        {banner && (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm",
              banner.type === "success"
                ? "border-[var(--status-verified-border)] bg-verified-bg text-verified"
                : "border-[var(--status-danger-border)] bg-danger-bg text-danger"
            )}
          >
            <div className="flex items-center gap-2">
              {banner.type === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* HOME TAB */}
        {tab === "home" && (
          <div className="space-y-6">
            <section className="rounded-2xl border border-hairline bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="verified">Verified Resale Only</Badge>
                <Badge variant="stars">Stars (XTR)</Badge>
              </div>
              <h1 className="mt-3 text-xl font-semibold tracking-tight text-ink">
                Authorized Digital Keys & Vouchers
              </h1>
              <p className="mt-1.5 text-sm text-ink-secondary">
                Encrypted digital credential delivery verified after Telegram Stars settlement.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    setSelectedCategory("");
                    setTab("catalog");
                  }}
                >
                  <Search className="h-4 w-4" />
                  Browse Catalog
                </Button>
                <Button variant="outline" onClick={() => setTab("orders")}>
                  <Receipt className="h-4 w-4" />
                  My Orders ({orders.length})
                </Button>
              </div>
            </section>

            <section>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-ink-secondary">
                  Categories
                </h2>
                <button
                  type="button"
                  onClick={() => setTab("catalog")}
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  View all
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {bootstrap.categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(cat.slug);
                      setTab("catalog");
                    }}
                    className="flex min-h-[56px] items-center justify-between rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-left transition-colors hover:bg-subtle"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">{cat.name}</p>
                      <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                        {cat.productCount} verified
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>

            <section>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-ink-secondary">
                Featured Items
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {bootstrap.featuredProducts.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    busy={busyAction === `cart:${p.id}`}
                    onSelect={() => {
                      setActiveProduct(p);
                      setDetailQty(1);
                    }}
                    onAddToCart={() => updateCartQty(p.id, 1)}
                  />
                ))}
              </div>
            </section>
          </div>
        )}

        {/* CATALOG TAB */}
        {tab === "catalog" && (
          <div className="space-y-4">
            <div className="space-y-3 rounded-xl border border-hairline bg-surface p-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-ink-muted" />
                <Input
                  aria-label="Search products"
                  placeholder="Search authorized products or SKU..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCategory("")}
                  className={cn(
                    "min-h-[38px] rounded-lg border px-3 text-xs font-semibold transition-colors",
                    selectedCategory === ""
                      ? "border-accent bg-[var(--accent-soft)] text-accent"
                      : "border-hairline bg-subtle text-ink-secondary"
                  )}
                >
                  All
                </button>
                {bootstrap.categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.slug)}
                    className={cn(
                      "min-h-[38px] rounded-lg border px-3 text-xs font-semibold transition-colors",
                      selectedCategory === cat.slug
                        ? "border-accent bg-[var(--accent-soft)] text-accent"
                        : "border-hairline bg-subtle text-ink-secondary"
                    )}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 text-xs font-medium text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={inStockOnly}
                    onChange={(e) => setInStockOnly(e.target.checked)}
                    className="h-4 w-4 rounded border-hairline text-accent"
                  />
                  In stock only
                </label>

                <Select
                  aria-label="Sort products"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="w-auto min-w-[150px] text-xs"
                >
                  <option value="featured">Featured</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                  <option value="newest">Newest</option>
                </Select>
              </div>
            </div>

            {products.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center">
                  <Package className="mx-auto h-9 w-9 text-ink-muted" />
                  <p className="mt-3 text-sm font-semibold text-ink">No verified products found</p>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Try clearing your search or category filter.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-4"
                    onClick={() => {
                      setSearchQuery("");
                      setSelectedCategory("");
                      setInStockOnly(false);
                    }}
                  >
                    Clear Filters
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {products.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    busy={busyAction === `cart:${p.id}`}
                    onSelect={() => {
                      setActiveProduct(p);
                      setDetailQty(1);
                    }}
                    onAddToCart={() => updateCartQty(p.id, 1)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* CART TAB */}
        {tab === "cart" && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-ink">Shopping Cart</h2>
            {cart.items.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center">
                  <ShoppingCart className="mx-auto h-9 w-9 text-ink-muted" />
                  <p className="mt-3 text-sm font-semibold text-ink">Your cart is empty</p>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Add verified digital products from the catalog to check out with Stars.
                  </p>
                  <Button className="mt-4" onClick={() => setTab("catalog")}>
                    Browse Catalog
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <>
                <div className="space-y-3">
                  {cart.items.map((item) => (
                    <Card key={item.id}>
                      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="font-semibold text-ink">{item.product.title}</p>
                          <p className="font-mono text-xs text-ink-muted tabular-nums">
                            {item.product.sku} · {formatXtr(item.unitPriceXtr)} each
                          </p>
                          {!item.available && (
                            <Badge variant="danger" className="mt-1">
                              Out of stock / Unavailable
                            </Badge>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 sm:justify-end">
                          <div className="flex items-center gap-1 rounded-lg border border-hairline bg-subtle p-1">
                            <button
                              type="button"
                              aria-label={`Decrease quantity for ${item.product.title}`}
                              onClick={() => updateCartQty(item.productId, item.quantity - 1)}
                              className="inline-flex h-10 w-10 items-center justify-center rounded-md hover:bg-surface"
                            >
                              <Minus className="h-4 w-4" />
                            </button>
                            <span className="min-w-[28px] text-center font-mono text-sm font-semibold tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label={`Increase quantity for ${item.product.title}`}
                              disabled={
                                bootstrap.flags.isLiveSupplierMode
                                  ? item.quantity >= 1
                                  : !item.stockUnlimited && item.quantity >= item.stock
                              }
                              onClick={() => updateCartQty(item.productId, item.quantity + 1)}
                              className="inline-flex h-10 w-10 items-center justify-center rounded-md hover:bg-surface disabled:opacity-40"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="text-right">
                            <p className="font-mono text-sm font-semibold text-ink tabular-nums">
                              {formatXtr(item.lineTotalXtr)}
                            </p>
                          </div>

                          <button
                            type="button"
                            aria-label={`Remove ${item.product.title}`}
                            onClick={() => updateCartQty(item.productId, 0)}
                            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-hairline text-ink-muted hover:text-danger"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>

                <Card>
                  <CardContent className="space-y-4 p-5">
                    <div className="flex items-center justify-between border-b border-hairline pb-3">
                      <span className="text-sm text-ink-secondary">Total Settlement</span>
                      <span className="font-mono text-lg font-semibold text-ink tabular-nums">
                        ⭐ {formatXtr(cart.totalXtr)}
                      </span>
                    </div>

                    {!bootstrap.user.acceptedTermsAt && (
                      <div className="rounded-lg border border-[var(--status-stars-border)] bg-stars-bg p-3 text-xs text-stars">
                        <p className="font-semibold">Terms & Conditions Required</p>
                        <p className="mt-1">
                          Accept digital delivery and refund terms (v{bootstrap.brand.termsVersion})
                          before checkout.
                        </p>
                        <Button
                          size="sm"
                          className="mt-2.5"
                          disabled={busyAction === "terms"}
                          onClick={handleAcceptTerms}
                        >
                          Accept Terms
                        </Button>
                      </div>
                    )}

                    {bootstrap.flags.isLiveSupplierMode && (
                      <div className="rounded-lg border border-hairline bg-subtle p-3 text-xs text-ink-secondary">
                        Initial release supports one item (qty 1) per checkout. Your Telegram{" "}
                        <span className="font-mono font-semibold text-ink">@username</span> is shared
                        with the supplier strictly to fulfill your order (never passwords).
                      </div>
                    )}

                    <Button
                      className="w-full"
                      disabled={
                        busyAction === "checkout" ||
                        cart.hasUnavailable ||
                        !bootstrap.user.acceptedTermsAt ||
                        (bootstrap.flags.isLiveSupplierMode &&
                          (cart.items.length !== 1 || cart.totalQuantity !== 1))
                      }
                      onClick={() => handleCheckout()}
                    >
                      <Star className="h-4 w-4" />
                      {busyAction === "checkout"
                        ? "Creating Invoice..."
                        : `Checkout (${formatXtr(cart.totalXtr)})`}
                    </Button>
                  </CardContent>
                </Card>
              </>
            )}
          </div>
        )}

        {/* ORDERS TAB */}
        {tab === "orders" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-ink">Order History</h2>
              <Button
                variant="outline"
                size="sm"
                onClick={() => loadAllData(initData)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </Button>
            </div>

            {orders.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center">
                  <Receipt className="mx-auto h-9 w-9 text-ink-muted" />
                  <p className="mt-3 text-sm font-semibold text-ink">No orders yet</p>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Completed Telegram Stars purchases and encrypted keys will appear here.
                  </p>
                  <Button className="mt-4" onClick={() => setTab("catalog")}>
                    Explore Catalog
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-3">
                {orders.map((order) => (
                  <Card key={order.id}>
                    <CardContent className="space-y-3 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-mono text-sm font-semibold text-ink">
                            {order.orderNumber}
                          </p>
                          <p className="text-xs text-ink-muted">
                            {new Date(order.createdAt).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={STATUS_BADGE_MAP[order.status] ?? "neutral"}>
                            {order.status}
                          </Badge>
                          <span className="font-mono text-sm font-semibold text-ink tabular-nums">
                            ⭐ {order.totalXtr}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1 border-t border-hairline pt-2 text-xs text-ink-secondary">
                        {order.items.map((item) => (
                          <div key={item.id} className="flex justify-between gap-2">
                            <span className="truncate">
                              {item.productTitleSnapshot} × {item.quantity}
                            </span>
                            <span className="font-mono tabular-nums">
                              {formatXtr(item.lineTotalXtr)}
                            </span>
                          </div>
                        ))}
                      </div>

                      {order.status === "SUPPLIER_PROCESSING" && (
                        <p className="rounded-lg bg-stars-bg px-3 py-2 text-xs text-stars">
                          Manual supplier fulfillment in progress. You will be notified privately as
                          soon as processing completes.
                        </p>
                      )}

                      {order.failureReason && (
                        <p className="rounded-lg bg-danger-bg px-3 py-2 text-xs text-danger">
                          {order.failureReason}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2 pt-1">
                        {order.delivery && (
                          <Button
                            size="sm"
                            disabled={busyAction === `reveal:${order.id}`}
                            onClick={() => handleRevealDelivery(order.id)}
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            Reveal Key / Delivery
                          </Button>
                        )}
                        {[
                          "FULFILLED",
                          "FAILED",
                          "UNCERTAIN",
                          "PAID_VERIFIED",
                          "SUPPLIER_PROCESSING"
                        ].includes(order.status) &&
                          order.refundRequests.length === 0 && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setRefundOrder(order);
                                setRefundReason("");
                              }}
                            >
                              Request Refund
                            </Button>
                          )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SUPPORT TAB */}
        {tab === "support" && (
          <div className="space-y-5">
            <Card>
              <CardContent className="space-y-2 p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink">
                    Support & Payment Help (/paysupport)
                  </h2>
                  <Badge variant="accent">{bootstrap.brand.supportHandle}</Badge>
                </div>
                <p className="text-xs leading-relaxed text-ink-secondary">
                  All digital purchases use Telegram Stars (XTR). If a delivery fails or an
                  uncertain supplier order cannot be fulfilled, submit a ticket or request an XTR
                  refund from Order History.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5">
                <h3 className="text-sm font-semibold text-ink">Open a Support Ticket</h3>
                <form onSubmit={handleCreateTicket} className="mt-3 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-ink-secondary">
                      Topic
                    </label>
                    <Select
                      value={ticketCategory}
                      onChange={(e) => setTicketCategory(e.target.value)}
                    >
                      <option value="GENERAL">General Inquiry</option>
                      <option value="PAYMENT">Telegram Stars Payment</option>
                      <option value="DELIVERY">Digital Delivery Issue</option>
                      <option value="REFUND">Refund Question</option>
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-ink-secondary">
                      Subject
                    </label>
                    <Input
                      required
                      minLength={3}
                      placeholder="Short summary of your issue"
                      value={ticketSubject}
                      onChange={(e) => setTicketSubject(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-ink-secondary">
                      Details
                    </label>
                    <Textarea
                      required
                      minLength={5}
                      placeholder="Include order number if applicable..."
                      value={ticketMessage}
                      onChange={(e) => setTicketMessage(e.target.value)}
                    />
                  </div>
                  <Button type="submit" disabled={busyAction === "ticket"} className="w-full">
                    Submit Ticket
                  </Button>
                </form>
              </CardContent>
            </Card>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-ink-secondary">
                Your Tickets ({tickets.length})
              </h3>
              {tickets.length === 0 ? (
                <Card>
                  <CardContent className="py-6 text-center text-xs text-ink-muted">
                    No support tickets opened yet.
                  </CardContent>
                </Card>
              ) : (
                tickets.map((t) => (
                  <Card key={t.id}>
                    <CardContent className="space-y-2 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-ink">
                          {t.ticketNumber} · {t.category}
                        </span>
                        <Badge variant={t.status === "RESOLVED" ? "verified" : "stars"}>
                          {t.status}
                        </Badge>
                      </div>
                      <p className="text-sm font-semibold text-ink">{t.subject}</p>
                      <div className="space-y-1.5 border-t border-hairline pt-2">
                        {t.messages.map((m) => (
                          <div key={m.id} className="text-xs text-ink-secondary">
                            <span className="font-mono font-semibold text-ink">
                              {m.senderType}:
                            </span>{" "}
                            {m.body}
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </div>
        )}
      </main>

      {/* Bottom Tab Navigation */}
      <nav
        aria-label="Storefront navigation"
        className="tv-store-nav fixed bottom-0 left-0 right-0 z-30 border-t border-hairline bg-surface"
      >
        <div className="mx-auto grid max-w-2xl grid-cols-5">
          {(
            [
              { id: "home", label: "Home", icon: Home },
              { id: "catalog", label: "Catalog", icon: Package },
              {
                id: "cart",
                label: cart.totalQuantity > 0 ? `Cart (${cart.totalQuantity})` : "Cart",
                icon: ShoppingCart
              },
              { id: "orders", label: "Orders", icon: Receipt },
              { id: "support", label: "Support", icon: LifeBuoy }
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-semibold transition-colors",
                  active ? "text-accent" : "text-ink-muted hover:text-ink"
                )}
              >
                <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
                <span className="max-w-full truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Product Detail Dialog */}
      <Dialog open={Boolean(activeProduct)} onOpenChange={(o) => !o && setActiveProduct(null)}>
        {activeProduct && (
          <DialogContent title={activeProduct.title}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-ink-muted">{activeProduct.sku}</span>
                <div className="flex items-center gap-1.5">
                  <Badge variant={activeProduct.deliveryMode === "MANUAL" ? "stars" : "accent"}>
                    {activeProduct.deliveryMode === "MANUAL" ? "🤝 Manual" : "⚡ Instant"}
                  </Badge>
                  <Badge variant={activeProduct.inStock ? "verified" : "danger"}>
                    {activeProduct.inStock
                      ? activeProduct.stockUnlimited
                        ? "Unlimited"
                        : `${activeProduct.stock} in stock`
                      : "Out of stock"}
                  </Badge>
                </div>
              </div>

              <p className="text-sm leading-relaxed text-ink-secondary">
                {activeProduct.description}
              </p>

              {activeProduct.deliveryInstructions && (
                <div className="rounded-lg border border-hairline bg-subtle p-3 text-xs text-ink-secondary">
                  <p className="font-semibold text-ink">Delivery & Redemption</p>
                  <p className="mt-1">{activeProduct.deliveryInstructions}</p>
                </div>
              )}

              {activeProduct.warrantyTerms && (
                <p className="text-xs text-ink-muted">
                  Warranty: {activeProduct.warrantyTerms}
                </p>
              )}

              {bootstrap.flags.isLiveSupplierMode && (
                <p className="rounded-lg border border-hairline bg-subtle p-2.5 text-xs text-ink-secondary">
                  Privacy notice: your Telegram <span className="font-mono">@username</span> is
                  shared with the supplier strictly for order delivery.
                </p>
              )}

              {activeProduct.inStock && (
                <div className="flex items-center justify-between border-t border-hairline pt-3">
                  {!bootstrap.flags.isLiveSupplierMode ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Decrease detail quantity"
                        onClick={() => setDetailQty((q) => Math.max(1, q - 1))}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-hairline"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="min-w-[28px] text-center font-mono text-sm font-semibold tabular-nums">
                        {detailQty}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase detail quantity"
                        onClick={() =>
                          setDetailQty((q) =>
                            Math.min(
                              activeProduct.stockUnlimited ? 10 : activeProduct.stock,
                              Math.min(10, q + 1)
                            )
                          )
                        }
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-hairline"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <span className="font-mono text-xs font-semibold text-ink-secondary">
                      Qty: 1 (single-unit release)
                    </span>
                  )}
                  <div className="text-right">
                    <p className="text-xs text-ink-muted">Total</p>
                    <p className="font-mono text-lg font-semibold text-ink tabular-nums">
                      ⭐ {formatXtr(activeProduct.sellingPriceXtr * detailQty)}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <Button
                  variant="outline"
                  disabled={!activeProduct.inStock}
                  onClick={async () => {
                    await updateCartQty(activeProduct.id, detailQty);
                    setActiveProduct(null);
                  }}
                >
                  Add to Cart
                </Button>
                <Button
                  disabled={!activeProduct.inStock || busyAction === "checkout"}
                  onClick={async () => {
                    if (!bootstrap.user.acceptedTermsAt) {
                      await handleAcceptTerms();
                    }
                    await handleCheckout([{ productId: activeProduct.id, quantity: detailQty }]);
                  }}
                >
                  Buy with Stars
                </Button>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>

      {/* Preview / Non-Live Payment Dialog */}
      <Dialog
        open={Boolean(pendingPreviewOrder)}
        onOpenChange={(o) => !o && setPendingPreviewOrder(null)}
      >
        {pendingPreviewOrder && (
          <DialogContent title={`Order ${pendingPreviewOrder.orderNumber}`}>
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--status-stars-border)] bg-stars-bg p-4 text-xs text-stars">
                <p className="font-semibold">Live Payments Guard Active</p>
                <p className="mt-1 leading-relaxed">{pendingPreviewOrder.message}</p>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-ink-secondary">Invoice Total</span>
                <span className="font-mono font-semibold text-ink tabular-nums">
                  ⭐ {formatXtr(pendingPreviewOrder.totalXtr)}
                </span>
              </div>
              {bootstrap.flags.canDevSimulatePayment && (
                <Button
                  className="w-full"
                  disabled={busyAction === "dev-pay"}
                  onClick={handleDevSimulatePayment}
                >
                  {busyAction === "dev-pay"
                    ? "Verifying & Delivering..."
                    : "Simulate Verified Stars Payment (Dev Only)"}
                </Button>
              )}
            </div>
          </DialogContent>
        )}
      </Dialog>

      {/* Decrypted Delivery Modal */}
      <Dialog
        open={Boolean(revealedDelivery)}
        onOpenChange={(o) => !o && setRevealedDelivery(null)}
      >
        {revealedDelivery && (
          <DialogContent title={`Delivery — ${revealedDelivery.orderNumber}`}>
            <div className="space-y-4">
              <p className="text-xs text-ink-secondary">{revealedDelivery.deliverySummary}</p>
              {revealedDelivery.items.map((item, idx) => {
                const payloadText = JSON.stringify(item.delivery, null, 2);
                const keyId = `${item.sku}-${idx}`;
                return (
                  <div key={keyId} className="rounded-xl border border-hairline bg-subtle p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">{item.title}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => copyText(keyId, payloadText)}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        {copiedKey === keyId ? "Copied" : "Copy"}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-lg bg-surface p-2.5 font-mono text-xs text-ink">
                      {payloadText}
                    </pre>
                  </div>
                );
              })}
            </div>
          </DialogContent>
        )}
      </Dialog>

      {/* Refund Request Modal */}
      <Dialog open={Boolean(refundOrder)} onOpenChange={(o) => !o && setRefundOrder(null)}>
        {refundOrder && (
          <DialogContent title={`Request Refund — ${refundOrder.orderNumber}`}>
            <form onSubmit={handleSubmitRefund} className="space-y-4">
              <p className="text-xs text-ink-secondary">
                Requested refund amount: <strong>⭐ {formatXtr(refundOrder.totalXtr)}</strong>
              </p>
              <Textarea
                required
                minLength={5}
                placeholder="Explain the issue with your order or key..."
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
              />
              <Button type="submit" disabled={busyAction === "refund"} className="w-full">
                Submit Refund Request
              </Button>
            </form>
          </DialogContent>
        )}
      </Dialog>

      {/* Profile Modal */}
      <Dialog open={showProfileModal} onOpenChange={setShowProfileModal}>
        <DialogContent title="Customer Profile">
          <div className="space-y-3 text-sm">
            <div className="flex justify-between border-b border-hairline pb-2">
              <span className="text-ink-secondary">Telegram ID</span>
              <span className="font-mono font-semibold text-ink">{bootstrap.user.telegramId}</span>
            </div>
            <div className="flex justify-between border-b border-hairline pb-2">
              <span className="text-ink-secondary">Handle</span>
              <span className="font-mono text-ink">
                {bootstrap.user.username ? `@${bootstrap.user.username}` : "—"}
              </span>
            </div>
            <div className="flex justify-between border-b border-hairline pb-2">
              <span className="text-ink-secondary">Orders Placed</span>
              <span className="font-mono tabular-nums text-ink">{orders.length}</span>
            </div>
            <div className="flex justify-between border-b border-hairline pb-2">
              <span className="text-ink-secondary">Terms Accepted</span>
              <span className="text-xs text-ink">
                {bootstrap.user.acceptedTermsAt
                  ? new Date(bootstrap.user.acceptedTermsAt).toLocaleDateString()
                  : "Not yet"}
              </span>
            </div>
            <div className="rounded-lg border border-hairline bg-subtle p-3 text-xs text-ink-secondary">
              <p className="font-semibold text-ink">
                Terms v{bootstrap.brand.termsVersion}
              </p>
              <p className="mt-1 whitespace-pre-line">{bootstrap.brand.termsText}</p>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ProductCard({
  product,
  busy,
  onSelect,
  onAddToCart
}: {
  product: MiniAppProduct;
  busy: boolean;
  onSelect: () => void;
  onAddToCart: () => void;
}) {
  return (
    <Card className="flex flex-col justify-between transition-colors hover:border-[var(--accent-border)]">
      <CardContent className="flex h-full flex-col justify-between gap-3 p-4">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-medium uppercase text-ink-muted">
              {product.category.name}
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <Badge variant={product.deliveryMode === "MANUAL" ? "stars" : "neutral"}>
                {product.deliveryMode === "MANUAL" ? "Manual" : "Instant"}
              </Badge>
              <Badge variant={product.inStock ? "verified" : "danger"}>
                {product.inStock
                  ? product.stockUnlimited
                    ? "Unlimited"
                    : `${product.stock} left`
                  : "Out"}
              </Badge>
            </div>
          </div>
          <button
            type="button"
            onClick={onSelect}
            className="mt-2 block min-h-[44px] break-words text-left text-sm font-semibold text-ink hover:text-accent"
          >
            {product.title}
          </button>
          <p className="mt-1 line-clamp-2 text-xs text-ink-secondary">{product.shortDescription}</p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
          <span className="font-mono text-sm font-semibold text-ink tabular-nums">
            ⭐ {formatXtr(product.sellingPriceXtr)}
          </span>
          <div className="flex gap-1.5">
            <Button variant="outline" size="sm" onClick={onSelect}>
              Details
            </Button>
            <Button
              size="sm"
              disabled={!product.inStock || busy}
              onClick={onAddToCart}
            >
              Add
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
