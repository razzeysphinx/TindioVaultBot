"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, LogOut, Menu, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ADMIN_ITEMS, AdminNavigation, canOpenAdminTab, type AdminTab } from "./admin-navigation";
import { CatalogPanel } from "./catalog-panel";
import { GovernancePanel } from "./governance-panel";
import { OperationsPanel } from "./operations-panel";
import { OverviewPanel } from "./overview-panel";
import type { AdminIdentity, AdminOverviewData } from "./types";

type Period = 7 | 30 | 90;
type LoadedOverview = { period: Period; data: AdminOverviewData; fetchedAt: string };

export function AdminShell({ initialAdmin }: { initialAdmin: AdminIdentity }) {
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<AdminTab>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const menuButton = React.useRef<HTMLButtonElement>(null);
  const [period, setPeriod] = React.useState<Period>(30);
  const [overview, setOverview] = React.useState<LoadedOverview | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [overviewError, setOverviewError] = React.useState<string | null>(null);
  const request = React.useRef<AbortController | null>(null);
  const logoutLock = React.useRef(false);
  const [loggingOut, setLoggingOut] = React.useState(false);
  const [banner, setBanner] = React.useState<{ type: "success" | "error"; text: string } | null>(null);
  const hasPerm = React.useCallback((perm: string) => initialAdmin.permissions.includes(perm), [initialAdmin.permissions]);
  const canNavigate = React.useCallback((tab: string) => canOpenAdminTab(tab, initialAdmin.permissions), [initialAdmin.permissions]);
  const navigate = React.useCallback((tab: string) => {
    if (!canOpenAdminTab(tab, initialAdmin.permissions)) return;
    setActiveTab(tab);
    setMobileMenuOpen(false);
    setBanner(null);
  }, [initialAdmin.permissions]);
  const onFeedback = React.useCallback((type: "success" | "error", text: string) => setBanner({ type, text }), []);

  const fetchOverview = React.useCallback(async () => {
    if (!hasPerm("dashboard:read")) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setOverviewError(null);
    try {
      const res = await fetch(`/api/admin/overview?days=${period}`, { signal: controller.signal, cache: "no-store" });
      if (controller.signal.aborted) return;
      if (res.status === 401) { router.replace("/admin/login"); return; }
      if (!res.ok) throw new Error(res.status === 403 ? "You do not have permission to view this overview." : "Unable to load the overview. Try refreshing.");
      const data = (await res.json()) as AdminOverviewData & { ok?: boolean };
      if (!data.ok || !data.analytics?.summary || !data.analytics.alerts || !Array.isArray(data.analytics.dailySeries) || !Array.isArray(data.analytics.topProducts) || !Array.isArray(data.recentOrders) || !data.safetyPosture || !data.supplierHealth || data.analytics.periodDays !== period) throw new Error("The overview returned incomplete data. Try refreshing.");
      if (!controller.signal.aborted && request.current === controller) setOverview({ period, data, fetchedAt: new Date().toISOString() });
    } catch (err) {
      if (!controller.signal.aborted && request.current === controller) setOverviewError(err instanceof Error ? err.message : "Unable to load the overview.");
    } finally {
      if (!controller.signal.aborted && request.current === controller) setLoading(false);
    }
  }, [hasPerm, period, router]);

  React.useEffect(() => {
    if (activeTab === "overview") void fetchOverview();
    return () => request.current?.abort();
  }, [activeTab, fetchOverview]);

  React.useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => { if (query.matches) setMobileMenuOpen(false); };
    closeOnDesktop();
    query.addEventListener("change", closeOnDesktop);
    return () => query.removeEventListener("change", closeOnDesktop);
  }, []);

  async function handleLogout() {
    if (logoutLock.current) return;
    logoutLock.current = true;
    setLoggingOut(true);
    try {
      const response = await fetch("/api/admin/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Sign-out failed");
      router.replace("/admin/login");
      router.refresh();
    } catch {
      setMobileMenuOpen(false);
      onFeedback("error", "Sign-out could not be confirmed. Try again.");
      logoutLock.current = false;
      setLoggingOut(false);
    }
  }

  const current = overview?.period === period ? overview : null;
  const permitted = canNavigate(activeTab);
  const title = ADMIN_ITEMS.find(item => item.id === activeTab)?.label ?? "Overview";
  return <div className="flex min-h-screen w-full min-w-0 bg-canvas text-ink">
    <a href="#admin-main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-surface focus:p-3">Skip to main content</a>
    <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-hairline bg-surface lg:flex">
      <div className="flex items-center gap-3 border-b border-hairline px-5 py-4"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-accent"><ShieldCheck aria-hidden="true" className="h-5 w-5" /></span><div className="min-w-0"><p className="font-semibold">TindioVault</p><p className="text-xs text-ink-muted">Operator workspace</p></div></div>
      <div className="min-h-0 flex-1 overflow-y-auto"><AdminNavigation active={activeTab} permissions={initialAdmin.permissions} onNavigate={navigate} label="Admin sidebar" /></div>
      <div className="space-y-3 border-t border-hairline p-4"><p className="truncate text-sm font-semibold">{initialAdmin.name}</p><Badge variant="accent">{initialAdmin.role}</Badge><Button variant="outline" className="w-full" disabled={loggingOut} onClick={() => void handleLogout()}><LogOut aria-hidden="true" className="h-4 w-4" /> Sign out</Button></div>
    </aside>
    <Dialog open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
      <DialogContent title="TindioVault Admin" description="Choose an area of your operator workspace." onCloseAutoFocus={event => { event.preventDefault(); if (menuButton.current?.offsetParent) menuButton.current.focus(); }} className="!left-0 !top-0 !h-[100dvh] !max-h-[100dvh] !w-[min(20rem,90vw)] !max-w-none !translate-x-0 !translate-y-0 !rounded-none lg:hidden">
        <AdminNavigation active={activeTab} permissions={initialAdmin.permissions} onNavigate={navigate} label="Mobile admin navigation" />
        <Button variant="outline" className="mt-3 w-full" disabled={loggingOut} onClick={() => void handleLogout()}><LogOut aria-hidden="true" className="h-4 w-4" /> Sign out</Button>
      </DialogContent>
    </Dialog>
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="sticky top-0 z-20 flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-hairline bg-surface px-4 py-3 lg:px-8">
        <div className="flex min-w-0 items-center gap-3"><button ref={menuButton} type="button" aria-label="Open navigation menu" aria-haspopup="dialog" aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(true)} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-hairline lg:hidden"><Menu aria-hidden="true" className="h-5 w-5" /></button><div className="min-w-0"><p className="text-xs text-ink-muted">Operator workspace</p><h1 className="text-lg font-semibold tracking-tight [overflow-wrap:anywhere]">{title}</h1></div></div>
        {activeTab === "overview" && permitted && <Button variant="outline" size="sm" disabled={loading} onClick={() => void fetchOverview()}><RefreshCw aria-hidden="true" className="h-4 w-4" /> Refresh</Button>}
      </header>
      <main id="admin-main" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[1360px] flex-1 space-y-5 p-4 sm:p-6 lg:p-8">
        {banner && <div role={banner.type === "error" ? "alert" : "status"} className={cn("flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm", banner.type === "success" ? "border-[var(--status-verified-border)] bg-verified-bg text-verified" : "border-[var(--status-danger-border)] bg-danger-bg text-danger")}><span className="flex min-w-0 items-center gap-2 [overflow-wrap:anywhere]">{banner.type === "success" ? <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" /> : <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />}{banner.text}</span><Button variant="ghost" size="sm" onClick={() => setBanner(null)}>Dismiss</Button></div>}
        {!permitted ? <p role="alert" className="rounded-lg border border-hairline bg-surface p-4">You do not have access to this area.</p> : <>
          {activeTab === "overview" && <>
            <section className="flex min-w-0 flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold tracking-tight">Business overview</h2><p className="mt-1 text-sm text-ink-secondary">Monitor orders, financial estimates and operational readiness.</p></div><div role="group" aria-label="Reporting period" className="flex flex-wrap gap-1">{([7,30,90] as const).map(days => <Button key={days} size="sm" variant={period === days ? "default" : "outline"} aria-pressed={period === days} onClick={() => setPeriod(days)}>{days} days</Button>)}</div></section>
            {overviewError && <div role="alert" className="space-y-2 rounded-lg border border-[var(--status-danger-border)] bg-danger-bg p-4 text-sm text-danger"><p>{overviewError}</p>{current && <p>Showing previously loaded data. It may be out of date.</p>}<Button variant="outline" disabled={loading} onClick={() => void fetchOverview()}>Retry overview</Button></div>}
            {loading && <p role="status" className="text-sm text-ink-muted">Refreshing overview…</p>}
            {current ? <><p className="text-xs text-ink-muted">Last loaded: <time dateTime={current.fetchedAt}>{new Date(current.fetchedAt).toLocaleString()}</time> · Financial figures are estimates until settlement.</p><OverviewPanel data={current.data} onNavigate={navigate} canNavigate={canNavigate} /></> : loading ? <div aria-hidden="true" className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0,1,2,3].map(n => <Skeleton key={n} className="h-28 w-full" />)}</div> : null}
          </>}
          {activeTab === "catalog" && <CatalogPanel canEditPricing={hasPerm("pricing:write")} canToggleAuth={hasPerm("resale_auth:toggle")} canCreateCategory={hasPerm("catalog:write")} onFeedback={onFeedback} />}
          {(activeTab === "orders" || activeTab === "transactions" || activeTab === "refunds" || activeTab === "customers" || activeTab === "support") && <OperationsPanel key={activeTab} mode={activeTab} canReconcile={hasPerm("orders:reconcile")} canRefund={hasPerm("refunds:process")} canSupport={hasPerm("support:write")} canModerateCustomers={hasPerm("customers:moderate")} onFeedback={onFeedback} />}
          {(activeTab === "supplier" || activeTab === "reports" || activeTab === "audit" || activeTab === "users" || activeTab === "settings") && <GovernancePanel key={activeTab} mode={activeTab} canSyncSupplier={hasPerm("supplier:sync")} canWriteSettings={hasPerm("settings:write")} canManageUsers={hasPerm("admin_users:manage")} onFeedback={onFeedback} />}
        </>}
      </main>
    </div>
  </div>;
}
