"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  KeyRound,
  Minus,
  Plus,
  Receipt,
  RefreshCw,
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
import { useMiniAppData } from "./use-miniapp-data";
import { StoreNavigation, type MiniTab } from "./store-navigation";
import { ResourceState } from "./resource-state";
import { CatalogScreen } from "./catalog-screen";
import { StoreHome } from "./store-home";
import { DEFAULT_CATALOG_FILTERS, type CatalogFilters } from "./catalog-state";
import type {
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
  const [tab, setTab] = React.useState<MiniTab>("home");
  const [showProfileModal, setShowProfileModal] = React.useState(false);
  const [banner, setBanner] = React.useState<{ type: "success" | "error"; text: string } | null>(null);
  const { loading, error, retryConnection, refreshError, refreshCore, apiFetch,
    bootstrap, setBootstrap, cart, setCart,
    orders, ordersStatus, refreshOrders, tickets, ticketsStatus, refreshTickets, loadAllData } = useMiniAppData(tab, showProfileModal);

  // Catalog filters
  const [catalogFilters, setCatalogFilters] = React.useState<CatalogFilters>({ ...DEFAULT_CATALOG_FILTERS });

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

  // Support form
  const [ticketCategory, setTicketCategory] = React.useState("GENERAL");
  const [ticketSubject, setTicketSubject] = React.useState("");
  const [ticketMessage, setTicketMessage] = React.useState("");

  function browseCatalog(category = "") {
    setCatalogFilters({ ...DEFAULT_CATALOG_FILTERS, category });
    setTab("catalog");
  }

  function selectProduct(product: MiniAppProduct) {
    setActiveProduct(product);
    setDetailQty(1);
  }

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
            await loadAllData();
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
      await loadAllData();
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
      await loadAllData();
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
      void refreshTickets();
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
            <Button onClick={retryConnection} className="w-full">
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
                  ? "Telegram Stars"
                  : (bootstrap.flags.isLiveSupplierMode ? "Checkout paused" : "Preview · Checkout unavailable")}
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
        {refreshError && <div role="alert" className="space-y-2 rounded-lg border border-hairline bg-surface p-3 text-sm text-ink-secondary">
          <p>Store details could not be refreshed. Your submitted order or request may already have been recorded.</p>
          <Button variant="outline" onClick={() => void refreshCore()}>Refresh store details</Button>
        </div>}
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
          <StoreHome bootstrap={bootstrap} busyAction={busyAction}
            ordersCount={ordersStatus === "ready" ? orders.length : null}
            onBrowse={browseCatalog} onOrders={() => setTab("orders")}
            onSelect={selectProduct} onAdd={(id) => { void updateCartQty(id, 1); }} />
        )}
        {/* CATALOG TAB */}
        {tab === "catalog" && (
          <CatalogScreen apiFetch={apiFetch} categories={bootstrap.categories}
            filters={catalogFilters} onFilters={setCatalogFilters} busyAction={busyAction}
            onSelect={selectProduct} onAdd={(id) => { void updateCartQty(id, 1); }} />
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
                onClick={() => void refreshOrders()} disabled={ordersStatus === "loading"}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </Button>
            </div>

            {ordersStatus !== "ready" ? (
              <ResourceState status={ordersStatus} name="orders" onRetry={() => void refreshOrders()} />
            ) : orders.length === 0 ? (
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
                Your Tickets{ticketsStatus === "ready" ? ` (${tickets.length})` : ""}
              </h3>
              {ticketsStatus !== "ready" ? (
                <ResourceState status={ticketsStatus} name="support tickets" onRetry={() => void refreshTickets()} />
              ) : tickets.length === 0 ? (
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

      <StoreNavigation tab={tab} quantity={cart.totalQuantity} onNavigate={setTab} />

      {/* Product Detail Dialog */}
      <Dialog open={Boolean(activeProduct)} onOpenChange={(o) => !o && setActiveProduct(null)}>
        {activeProduct && (
          <DialogContent title={activeProduct.title}>
            <div className="space-y-4">
              <div className="space-y-3 border-b border-hairline pb-4">
                <p className="text-sm text-ink-secondary">{activeProduct.category.name}</p>
                <p className="text-2xl font-semibold text-ink tabular-nums">⭐ {formatXtr(activeProduct.sellingPriceXtr)}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={activeProduct.deliveryMode === "MANUAL" ? "stars" : activeProduct.deliveryMode === "INSTANT" ? "accent" : "neutral"}>
                    {activeProduct.deliveryMode === "MANUAL" ? "Manual delivery" : activeProduct.deliveryMode === "INSTANT" ? "Instant delivery" : "Delivery unconfirmed"}
                  </Badge>
                  <Badge variant={activeProduct.inStock ? "neutral" : "danger"}>
                    {activeProduct.inStock ? activeProduct.stockUnlimited ? "Unlimited" : `${activeProduct.stock} in stock` : "Out of stock"}
                  </Badge>
                </div>
                <p className="text-xs leading-relaxed text-ink-secondary">
                  {activeProduct.deliveryMode === "MANUAL" ? "This order requires additional processing. Track updates in My Orders." : activeProduct.deliveryMode === "INSTANT" ? "Designed for automatic delivery after verified payment, subject to availability." : "Delivery is not confirmed. Do not purchase this item."}
                </p>
              </div>
              <section aria-label="About this product" className="space-y-1.5">
                <h3 className="text-sm font-semibold text-ink">About this product</h3>
                <p className="whitespace-pre-line text-sm leading-relaxed text-ink-secondary [overflow-wrap:anywhere]">{activeProduct.description || activeProduct.shortDescription || "No additional description provided."}</p>
                <p className="font-mono text-xs text-ink-muted [overflow-wrap:anywhere]">SKU: {activeProduct.sku}</p>
              </section>

              {activeProduct.deliveryInstructions && (
                <div className="rounded-lg border border-hairline bg-subtle p-3 text-xs text-ink-secondary">
                  <p className="font-semibold text-ink">Delivery & Redemption</p>
                  <p className="mt-1 [overflow-wrap:anywhere]">{activeProduct.deliveryInstructions}</p>
                </div>
              )}

              {activeProduct.warrantyTerms && (
                <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">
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
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3">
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

              <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
                <Button
                  variant="outline"
                  disabled={!activeProduct.inStock || activeProduct.deliveryMode === "UNKNOWN" || busyAction !== null}
                  onClick={async () => {
                    await updateCartQty(activeProduct.id, detailQty);
                    setActiveProduct(null);
                  }}
                >
                  Add to Cart
                </Button>
                <Button
                  disabled={!activeProduct.inStock || activeProduct.deliveryMode === "UNKNOWN" || busyAction !== null || !bootstrap.user.acceptedTermsAt}
                  onClick={() => { void handleCheckout([{ productId: activeProduct.id, quantity: detailQty }]); }}
                >
                  Buy with Stars
                </Button>
              </div>
              {!bootstrap.user.acceptedTermsAt && (
                <p className="text-xs leading-relaxed text-ink-secondary">Add the product to your cart to review and explicitly accept the terms before buying.</p>
              )}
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
              <span className="font-mono tabular-nums text-ink">{ordersStatus === "ready" ? orders.length : "—"}</span>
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
