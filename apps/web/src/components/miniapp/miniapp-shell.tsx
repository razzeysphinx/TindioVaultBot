"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  User as UserIcon
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatXtr } from "@/lib/utils";
import { useMiniAppData } from "./use-miniapp-data";
import { useOrderRefresh } from "./use-order-refresh";
import { StoreNavigation, type MiniTab } from "./store-navigation";
import { CatalogScreen } from "./catalog-screen";
import { StoreHome } from "./store-home";
import { DEFAULT_CATALOG_FILTERS, type CatalogFilters } from "./catalog-state";
import { CartScreen } from "./cart-screen";
import { OrderScreen } from "./order-screen";
import { SupportScreen } from "./support-screen";
import { DeliveryDialog, type RevealedDelivery } from "./delivery-dialog";
import { PendingCheckoutCard } from "./pending-checkout";
import { makeCheckoutKey, openTelegramInvoice, reviewKey, type CheckoutReview, type CheckoutResponse, type OrderPaymentStatus } from "./checkout-flow";
import type {
  MiniAppCart,
  MiniAppOrder,
  MiniAppProduct,
  PendingCheckout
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



export function MiniAppShell() {
  const [tab, setTab] = React.useState<MiniTab>("home");
  const [showProfileModal, setShowProfileModal] = React.useState(false);
  const [banner, setBanner] = React.useState<{ type: "success" | "error"; text: string } | null>(null);
  const { loading, error, retryConnection, refreshError, refreshCore, invalidateCoreRefresh, apiFetch,
    bootstrap, cart, setCart,
    orders, ordersStatus, refreshOrders, tickets, ticketsStatus, refreshTickets, loadAllData } = useMiniAppData(tab, showProfileModal);
  const pendingCheckout = bootstrap?.pendingCheckout ?? null;

  // Catalog filters
  const [catalogFilters, setCatalogFilters] = React.useState<CatalogFilters>({ ...DEFAULT_CATALOG_FILTERS });

  // Modals & interactive flows
  const [activeProduct, setActiveProduct] = React.useState<MiniAppProduct | null>(null);
  const [detailQty, setDetailQty] = React.useState(1);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const mutationLock = React.useRef(false);
  const attempt = React.useRef<{ fingerprint: string; key: string } | null>(null);
  const [heldOrder, setHeldOrder] = React.useState<{ id: string; orderNumber: string } | null>(null);
  const [paymentNotice, setPaymentNotice] = React.useState<string | null>(null);
  const [checkingPayment, setCheckingPayment] = React.useState(false);
  const checkLock = React.useRef(false);

  const [pendingPreviewOrder, setPendingPreviewOrder] = React.useState<{
    id: string;
    orderNumber: string;
    totalXtr: number;
    message: string;
  } | null>(null);

  const [revealedDelivery, setRevealedDelivery] = React.useState<RevealedDelivery | null>(null);
  const deliveryRequest = React.useRef<AbortController | null>(null);
  const [linkedOrder, setLinkedOrder] = React.useState<MiniAppOrder | null>(null);
  React.useEffect(() => {
    const hide = () => {
      if (document.visibilityState === "hidden") {
        deliveryRequest.current?.abort();
        setRevealedDelivery(null);
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      deliveryRequest.current?.abort();
    };
  }, []);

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

  async function updateCartQty(productId: string, quantity: number): Promise<boolean> {
    if (mutationLock.current || heldOrder || busyAction) return false;
    mutationLock.current = true;
    setBusyAction(`cart:${productId}`);
    setBanner(null);
    invalidateCoreRefresh();
    try {
      const res = await apiFetch<{ cart: MiniAppCart }>("/api/miniapp/cart", {
        method: "PUT", body: JSON.stringify({ productId, quantity })
      });
      invalidateCoreRefresh();
      setCart(res.cart);
      return true;
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Unable to update cart" });
      return false;
    } finally {
      mutationLock.current = false;
      setBusyAction(null);
    }
  }

  async function handleAcceptTerms() {
    const revisionId = bootstrap?.brand.termsRevisionId;
    if (mutationLock.current || busyAction || heldOrder || !bootstrap?.brand.termsText.trim() || !revisionId) return;
    mutationLock.current = true;
    setBusyAction("terms");
    try {
      const res = await apiFetch<{ acceptedTermsAt: string; acceptedTermsVersion: string; revisionId: string }>(
        "/api/miniapp/terms/accept",
        {
          method: "POST",
          body: JSON.stringify({ revisionId })
        }
      );
      if (res.revisionId !== revisionId) {
        await refreshCore();
        setBanner({ type: "error", text: "Terms have changed. Review the new version before accepting." });
        return;
      }
      await refreshCore();
      setBanner({ type: "success", text: "Terms & Conditions accepted" });
    } catch (err) {
      await refreshCore();
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Failed" });
    } finally {
      mutationLock.current = false;
      setBusyAction(null);
    }
  }

  const confirmPayment = React.useCallback((current: { orderNumber: string; status: string; requiresManualReview?: boolean }) => {
    const review = current.requiresManualReview || current.status === "UNCERTAIN" || current.status === "FAILED";
    setPaymentNotice(review
      ? `Payment recorded for ${current.orderNumber}; order under review.`
      : `Payment verified for ${current.orderNumber}. Check your order for delivery updates.`);
    setHeldOrder(null);
    attempt.current = null;
  }, []);

  const checkPayment = React.useCallback(async (order: { id: string; orderNumber: string }, background = false, signal?: AbortSignal) => {
    if (checkLock.current) return;
    checkLock.current = true;
    if (!background) setCheckingPayment(true);
    try {
      const { order: current } = await apiFetch<{ order: OrderPaymentStatus }>(`/api/miniapp/orders/${encodeURIComponent(order.id)}/status`, { signal });
      if (signal?.aborted) return;
      if (current.paidAt) {
        confirmPayment(current);
      } else if (current.paymentPending) {
        setPaymentNotice(`Payment approval for ${current.orderNumber} is awaiting confirmation. Do not pay again. Check status or contact support.`);
        setHeldOrder(order);
      } else if (current.status === "EXPIRED" || current.status === "CANCELLED") {
        setPaymentNotice(`Order ${current.orderNumber} is ${current.status.toLowerCase()}. Check My Orders before starting again.`);
        setHeldOrder(null);
        attempt.current = null;
      } else {
        setPaymentNotice(`Payment for ${current.orderNumber} is not verified yet. Do not pay again. Check status or contact support.`);
        setHeldOrder(order);
      }
      await loadAllData(background);
    } catch {
      if (!background && !signal?.aborted) {
        setPaymentNotice(`Unable to check ${order.orderNumber}. Do not pay again until the order status is confirmed.`);
        setHeldOrder(order);
      }
    } finally {
      checkLock.current = false;
      if (!background) setCheckingPayment(false);
    }
  }, [apiFetch, confirmPayment, loadAllData]);

  // A manual list refresh can confirm payment even if the status read failed.
  React.useEffect(() => {
    if (!heldOrder) return;
    const confirmed = orders.find(order => order.id === heldOrder.id && order.paidAt);
    if (confirmed) { confirmPayment(confirmed); void refreshCore(); }
  }, [orders, heldOrder, confirmPayment, refreshCore]);

  const paymentToRefresh = heldOrder ?? (pendingCheckout?.paymentPending ? pendingCheckout : null);
  const processingOrders = tab === "orders" ? orders.filter(order => Boolean(order.paidAt) &&
    ["PAID_VERIFIED", "FULFILLMENT_QUEUED", "SUPPLIER_PROCESSING"].includes(order.status)).map(order => order.id).sort().join(",") : "";
  const refreshScope = !loading && !busyAction
    ? paymentToRefresh ? `payment:${paymentToRefresh.id}` : processingOrders ? `delivery:${processingOrders}` : null
    : null;
  useOrderRefresh(refreshScope, async signal => {
    if (paymentToRefresh) await checkPayment(paymentToRefresh, true, signal);
    else await refreshOrders(true, signal);
  });

  async function handleCheckout(
    directItems?: Array<{ productId: string; quantity: number }>,
    recovery?: CheckoutReview
  ) {
    if (mutationLock.current || busyAction || heldOrder || !bootstrap?.user.acceptedTermsAt || bootstrap.user.acceptedTermsVersion !== bootstrap.brand.termsVersion || pendingPreviewOrder) return;
    if (recovery && pendingCheckout && (!pendingCheckout.canResume || pendingCheckout.termsOutdated)) {
      setBanner({
        type: "error",
        text: pendingCheckout.multiple
          ? "Several unresolved orders need support review before continuing."
          : pendingCheckout.termsOutdated
            ? "Terms changed. Abandon this unpaid invoice, review the new terms, then start a new purchase."
            : "Payment approval is awaiting confirmation. Do not pay again."
      });
      return;
    }
    if (pendingCheckout && !recovery) {
      setBanner({
        type: "error",
        text: pendingCheckout.canResume
          ? "Resume or abandon your existing unpaid invoice before starting another checkout."
          : "Resolve your existing checkout before starting another purchase."
      });
      return;
    }
    if (!bootstrap.flags.livePaymentsEnabled && !bootstrap.flags.canDevSimulatePayment) return;
    if (bootstrap.flags.livePaymentsEnabled && !window.Telegram?.WebApp?.openInvoice) {
      setBanner({ type: "error", text: "Open the store inside Telegram to pay with Stars." });
      return;
    }
    const review: CheckoutReview = recovery
      ? recovery
      : directItems && activeProduct
        ? { items: directItems, totalXtr: activeProduct.sellingPriceXtr * detailQty }
        : { items: cart.items.map(i => ({ productId: i.productId, quantity: i.quantity })), totalXtr: cart.totalXtr };
    if (!review.items.length || !Number.isSafeInteger(review.totalXtr) || review.totalXtr < 1) return;
    if (!recovery && !directItems && cart.hasUnavailable) return;
    if (bootstrap.flags.isLiveSupplierMode && (review.items.length !== 1 || review.items[0]?.quantity !== 1)) return;
    mutationLock.current = true;
    setBusyAction("checkout");
    setBanner(null);
    setPaymentNotice(null);
    try {
      const fingerprint = reviewKey(review);
      // Same unchanged review uses the same server idempotency key after a preparation error/cancel.
      if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: makeCheckoutKey() };
      const res = await apiFetch<CheckoutResponse>("/api/miniapp/checkout", {
        method: "POST", body: JSON.stringify({ items: review.items, expectedTotalXtr: review.totalXtr, idempotencyKey: attempt.current.key })
      });
      if (res.order.totalXtr !== review.totalXtr) throw new Error("The total changed. Review your order before paying.");
      setActiveProduct(null);
      if (res.paymentMode !== "live_invoice") {
        setPendingPreviewOrder({ id: res.order.id, orderNumber: res.order.orderNumber, totalXtr: res.order.totalXtr,
          message: res.message ?? "Checkout is paused. No real payment is requested." });
        await refreshCore();
        return;
      }
      const order = { id: res.order.id, orderNumber: res.order.orderNumber };
      setHeldOrder(order);
      const tg = window.Telegram?.WebApp;
      const outcome = res.invoiceUrl && tg?.openInvoice
        ? await openTelegramInvoice(res.invoiceUrl, (url, cb) => tg.openInvoice!(url, cb)) : "unknown";
      setTab("orders");
      if (outcome === "cancelled" || outcome === "failed") {
        // Keep the idempotency key for a retry of the same review. Do not claim a refund or payment.
        setHeldOrder(null);
        setPaymentNotice(outcome === "cancelled" ? "Payment window cancelled. Check My Orders before trying again." : "Telegram reported a payment failure. Check My Orders before trying again.");
        await loadAllData();
      } else {
        setPaymentNotice("Checking payment status. Do not pay again while confirmation is pending.");
        await checkPayment(order);
      }
    } catch (err) {
      // No automatic POST retry; the request may have reached the server.
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Checkout could not be prepared. Check My Orders before retrying." });
      setActiveProduct(null);
      await refreshCore();
    } finally {
      mutationLock.current = false;
      setBusyAction(null);
    }
  }

  async function handleAbandonCheckout(order: PendingCheckout) {
    if (mutationLock.current || busyAction || !order.canResume) return;
    if (!window.confirm(`Abandon unpaid invoice ${order.orderNumber}? This is not a refund.`)) return;
    mutationLock.current = true;
    setBusyAction("abandon-checkout");
    try {
      await apiFetch("/api/miniapp/checkout", { method: "DELETE", body: JSON.stringify({ orderId: order.id }) });
      attempt.current = null;
      setHeldOrder(null);
      setPendingPreviewOrder(null);
      setPaymentNotice(null);
      setBanner({ type: "success", text: "Unpaid invoice abandoned. You may review a new checkout." });
    } catch {
      setBanner({ type: "error", text: "Unable to abandon this invoice. Check payment status or contact support." });
    } finally {
      await refreshCore();
      mutationLock.current = false;
      setBusyAction(null);
    }
  }

  async function handleDevSimulatePayment() {
    if (!pendingPreviewOrder || mutationLock.current || busyAction || !bootstrap?.flags.canDevSimulatePayment) return;
    mutationLock.current = true;
    setBusyAction("dev-pay");
    try {
      const res = await apiFetch<{ order: MiniAppOrder }>("/api/miniapp/checkout/dev-simulate", {
        method: "POST",
        body: JSON.stringify({ orderId: pendingPreviewOrder.id })
      });
      setPendingPreviewOrder(null);
      attempt.current = null;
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
      mutationLock.current = false;
      setBusyAction(null);
    }
  }

  async function handleRevealDelivery(orderId: string) {
    if (mutationLock.current || busyAction || deliveryRequest.current) return;
    const controller = new AbortController();
    deliveryRequest.current = controller;
    mutationLock.current = true;
    setBusyAction(`reveal:${orderId}`);
    setRevealedDelivery(null);
    setBanner(null);
    try {
      const res = await apiFetch<{ delivery: { orderNumber: string; deliverySummary: string; payload: { items: RevealedDelivery["items"] } } }>(
        `/api/miniapp/orders/${encodeURIComponent(orderId)}/delivery`, { signal: controller.signal }
      );
      if (!controller.signal.aborted && document.visibilityState !== "hidden") {
        setRevealedDelivery({ orderNumber: res.delivery.orderNumber, deliverySummary: res.delivery.deliverySummary, items: res.delivery.payload.items });
      }
    } catch {
      if (!controller.signal.aborted) setBanner({ type: "error", text: "Delivery could not be opened. Refresh your orders or contact support." });
    } finally {
      deliveryRequest.current = null;
      mutationLock.current = false;
      setBusyAction(null);
    }
  }

  async function handleSubmitRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!refundOrder || mutationLock.current || busyAction || refundReason.trim().length < 5) return;
    mutationLock.current = true;
    setBusyAction("refund");
    setBanner(null);
    try {
      await apiFetch(`/api/miniapp/orders/${encodeURIComponent(refundOrder.id)}/refund`, {
        method: "POST", body: JSON.stringify({ reason: refundReason.trim() })
      });
      setRefundOrder(null);
      setRefundReason("");
      await loadAllData();
      setBanner({ type: "success", text: "Refund request submitted for operator review" });
    } catch {
      setBanner({ type: "error", text: "Refund request could not be confirmed. Check your order before submitting again." });
      setRefundOrder(null);
      void refreshOrders();
    } finally { mutationLock.current = false; setBusyAction(null); }
  }

  async function handleCreateTicket(e: React.FormEvent) {
    e.preventDefault();
    if (mutationLock.current || busyAction || ticketSubject.trim().length < 3 || ticketMessage.trim().length < 5) return;
    mutationLock.current = true;
    setBusyAction("ticket");
    setBanner(null);
    try {
      const res = await apiFetch<{ ticket: { id: string; ticketNumber: string } }>("/api/miniapp/support", {
        method: "POST", body: JSON.stringify({ orderId: linkedOrder?.id ?? null, category: ticketCategory, subject: ticketSubject.trim(), message: ticketMessage.trim() })
      });
      setLinkedOrder(null);
      setTicketSubject("");
      setTicketMessage("");
      setBanner({ type: "success", text: `Support ticket ${res.ticket.ticketNumber} created` });
      void refreshTickets();
    } catch {
      setBanner({ type: "error", text: "Ticket submission could not be confirmed. Check your tickets before trying again." });
      void refreshTickets();
    } finally { mutationLock.current = false; setBusyAction(null); }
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

  const currentTermsAccepted = Boolean(bootstrap.user.acceptedTermsAt && bootstrap.user.acceptedTermsVersion === bootstrap.brand.termsVersion);
  const cartError = banner?.type === "error" && tab === "cart";
  const bannerElement = banner && (
    <div role="status" aria-live="polite" className={cn(
      "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm",
      banner.type === "success"
        ? "border-[var(--status-verified-border)] bg-verified-bg text-verified"
        : "border-[var(--status-danger-border)] bg-danger-bg text-danger",
      cartError && "pointer-events-none fixed inset-x-4 bottom-20 z-40 mx-auto max-w-sm shadow-lg"
    )}>
      <div className="flex items-center gap-2">
        {banner.type === "success" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
        <span>{banner.text}</span>
      </div>
      <button type="button" onClick={() => setBanner(null)} className={cn("min-h-11 text-xs font-semibold underline", cartError && "pointer-events-auto")}>Dismiss</button>
    </div>
  );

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
        {pendingCheckout && !pendingPreviewOrder && !heldOrder && (
          <PendingCheckoutCard
            order={pendingCheckout}
            busy={busyAction !== null || checkingPayment}
            canPay={
              currentTermsAccepted &&
              !pendingCheckout.termsOutdated &&
              (bootstrap.flags.livePaymentsEnabled || bootstrap.flags.canDevSimulatePayment) &&
              (!bootstrap.flags.isLiveSupplierMode ||
                (pendingCheckout.items.length === 1 && pendingCheckout.items[0]?.quantity === 1))
            }
            onResume={() => {
              void handleCheckout(undefined, {
                items: pendingCheckout.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
                totalXtr: pendingCheckout.totalXtr
              });
            }}
            onAbandon={() => {
              void handleAbandonCheckout(pendingCheckout);
            }}
            onRefresh={() => {
              void loadAllData();
            }}
            onSupport={() => setTab("support")}
          />
        )}
        {paymentNotice && <div role="status" className="space-y-2 rounded-lg border border-hairline bg-surface p-3 text-sm text-ink-secondary">
          <p>{paymentNotice}</p>
          {heldOrder ? <Button variant="outline" disabled={checkingPayment || busyAction !== null} onClick={() => { void checkPayment(heldOrder); }}>{checkingPayment ? "Checking…" : "Check payment status"}</Button>
            : <Button variant="ghost" size="sm" onClick={() => setPaymentNotice(null)}>Dismiss payment notice</Button>}
        </div>}
        {!cartError && bannerElement}

        {/* HOME TAB */}
        {tab === "home" && (
          <StoreHome bootstrap={bootstrap} busyAction={busyAction ?? (heldOrder ? "payment-pending" : null)}
            ordersCount={ordersStatus === "ready" ? orders.length : null}
            onBrowse={browseCatalog} onOrders={() => setTab("orders")}
            onSelect={selectProduct} onAdd={(id) => { void updateCartQty(id, 1); }} />
        )}
        {/* CATALOG TAB */}
        {tab === "catalog" && (
          <CatalogScreen apiFetch={apiFetch} categories={bootstrap.categories}
            filters={catalogFilters} onFilters={setCatalogFilters} busyAction={busyAction ?? (heldOrder ? "payment-pending" : null)}
            onSelect={selectProduct} onAdd={(id) => { void updateCartQty(id, 1); }} />
        )}

        {/* CART TAB */}
        {tab === "cart" && (
          <CartScreen cart={cart} bootstrap={bootstrap} busy={busyAction !== null || checkingPayment}
            checkoutHeld={Boolean(heldOrder)} hasPendingCheckout={Boolean(pendingCheckout)} onQuantity={updateCartQty}
            onAccept={() => { void handleAcceptTerms(); }} onCheckout={() => { void handleCheckout(); }}
            onBrowse={() => browseCatalog()} onRefresh={() => { void refreshCore(); }} />
        )}

        {/* ORDERS TAB */}
        {tab === "orders" && <OrderScreen orders={orders} status={ordersStatus} busy={busyAction !== null || checkingPayment}
          onRefresh={() => void refreshOrders()} onBrowse={() => browseCatalog()}
          onReveal={id => void handleRevealDelivery(id)}
          onRefund={order => { setRefundOrder(order); setRefundReason(""); }}
          onSupport={order => {
            setLinkedOrder(order);
            setTicketCategory(order.paidAt ? "DELIVERY" : "PAYMENT");
            setTab("support");
          }} />}
        {/* SUPPORT TAB */}
        {tab === "support" && <SupportScreen handle={bootstrap.brand.supportHandle} tickets={tickets} status={ticketsStatus}
          busy={busyAction !== null || checkingPayment} category={ticketCategory} subject={ticketSubject} message={ticketMessage}
          linkedOrder={linkedOrder} onCategory={setTicketCategory} onSubject={setTicketSubject} onMessage={setTicketMessage}
          onUnlink={() => setLinkedOrder(null)} onSubmit={handleCreateTicket} onRefresh={() => void refreshTickets()} />}
      </main>

      {cartError && bannerElement}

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

              {banner?.type === "error" && <p role="alert" className="text-sm text-danger">{banner.text}</p>}
              <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
                <Button
                  variant="outline"
                  disabled={!activeProduct.inStock || activeProduct.deliveryMode === "UNKNOWN" || busyAction !== null || Boolean(heldOrder)}
                  onClick={async () => {
                    if (await updateCartQty(activeProduct.id, detailQty)) setActiveProduct(null);
                  }}
                >
                  Add to Cart
                </Button>
                <Button
                  disabled={!activeProduct.inStock || activeProduct.deliveryMode === "UNKNOWN" || busyAction !== null || Boolean(heldOrder) || Boolean(pendingCheckout) || !currentTermsAccepted || (!bootstrap.flags.livePaymentsEnabled && !bootstrap.flags.canDevSimulatePayment)}
                  onClick={() => { void handleCheckout([{ productId: activeProduct.id, quantity: detailQty }]); }}
                >
                  Buy with Stars
                </Button>
              </div>
              {!currentTermsAccepted && (
                <p className="text-xs leading-relaxed text-ink-secondary">Add the product to your cart to review and explicitly accept the terms before buying.</p>
              )}
            </div>
          </DialogContent>
        )}
      </Dialog>

      {/* Preview / Non-Live Payment Dialog */}
      <Dialog
        open={Boolean(pendingPreviewOrder)}
        onOpenChange={(o) => { if (!o && busyAction !== "dev-pay") setPendingPreviewOrder(null); }}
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
      {revealedDelivery && <DeliveryDialog delivery={revealedDelivery} onClose={() => setRevealedDelivery(null)} />}

      {/* Refund Request Modal */}
      <Dialog open={Boolean(refundOrder)} onOpenChange={(o) => { if (!o && busyAction !== "refund") setRefundOrder(null); }}>
        {refundOrder && (
          <DialogContent title={`Request Refund — ${refundOrder.orderNumber}`}>
            <form onSubmit={handleSubmitRefund} className="space-y-4">
              <p className="text-xs text-ink-secondary">
                Requested refund amount: <strong>⭐ {formatXtr(refundOrder.totalXtr)}</strong>
              </p>
              <p className="text-sm text-ink-secondary">This submits a request for review, not an automatic refund. Do not include purchased codes or passwords.</p>
              <label className="block space-y-2 text-sm font-medium">Reason
                <Textarea required minLength={5} maxLength={500} disabled={busyAction === "refund"}
                  placeholder="Explain the issue with your order or key..." value={refundReason}
                  onChange={e => setRefundReason(e.target.value)} />
              </label>
              <Button type="submit" disabled={busyAction !== null || refundReason.trim().length < 5} className="w-full">Submit Refund Request</Button>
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
              <span className="text-ink-secondary">Recent orders (up to 30)</span>
              <span className="font-mono tabular-nums text-ink">{ordersStatus === "ready" ? orders.length : "—"}</span>
            </div>
            <div className="flex justify-between border-b border-hairline pb-2">
              <span className="text-ink-secondary">Terms Accepted</span>
              <span className="text-xs text-ink">
                {currentTermsAccepted && bootstrap.user.acceptedTermsAt
                  ? new Date(bootstrap.user.acceptedTermsAt).toLocaleDateString()
                  : "Current terms not accepted"}
              </span>
            </div>
            <div className="rounded-lg border border-hairline bg-subtle p-3 text-xs text-ink-secondary">
              <p className="font-semibold text-ink">
                Terms v{bootstrap.brand.termsVersion}
              </p>
              <p className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">{bootstrap.brand.termsText}</p>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
