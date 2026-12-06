"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  FileSpreadsheet,
  LifeBuoy,
  LogOut,
  Menu,
  Package,
  RotateCcw,
  Settings,
  ShieldCheck,
  Users,
  X
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { CatalogPanel } from "./catalog-panel";
import { GovernancePanel } from "./governance-panel";
import { OperationsPanel } from "./operations-panel";
import { OverviewPanel } from "./overview-panel";
import type { AdminIdentity, AdminOverviewData } from "./types";

const NAV_ITEMS = [
  { id: "overview", label: "Overview", icon: BarChart3, perm: "dashboard:read" },
  { id: "catalog", label: "Catalog & Pricing", icon: Package, perm: "catalog:read" },
  { id: "orders", label: "Orders & Review", icon: ClipboardList, perm: "orders:read" },
  { id: "transactions", label: "Transactions", icon: CreditCard, perm: "transactions:read" },
  { id: "refunds", label: "Refunds", icon: RotateCcw, perm: "refunds:read" },
  { id: "customers", label: "Customers", icon: Users, perm: "customers:read" },
  { id: "support", label: "Support", icon: LifeBuoy, perm: "support:read" },
  { id: "supplier", label: "Supplier Status", icon: Activity, perm: "supplier:read" },
  { id: "reports", label: "Sales Reports", icon: FileSpreadsheet, perm: "reports:read" },
  { id: "audit", label: "Audit Logs", icon: ShieldCheck, perm: "audit:read" },
  { id: "users", label: "RBAC Users", icon: Users, perm: "admin_users:manage" },
  { id: "settings", label: "Settings", icon: Settings, perm: "dashboard:read" }
] as const;

export function AdminShell({ initialAdmin }: { initialAdmin: AdminIdentity }) {
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<string>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [overview, setOverview] = React.useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [banner, setBanner] = React.useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  const hasPerm = React.useCallback(
    (perm: string) => initialAdmin.permissions.includes(perm),
    [initialAdmin.permissions]
  );

  const onFeedback = React.useCallback((type: "success" | "error", text: string) => {
    setBanner({ type, text });
  }, []);

  const fetchOverview = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/overview?days=30");
      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      const json = (await res.json()) as AdminOverviewData;
      setOverview(json);
    } catch {
      onFeedback("error", "Unable to refresh dashboard overview");
    } finally {
      setLoading(false);
    }
  }, [onFeedback, router]);

  React.useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  async function handleLogout() {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    router.push("/admin/login");
    router.refresh();
  }

  const visibleNav = NAV_ITEMS.filter((item) => hasPerm(item.perm));

  return (
    <div className="flex min-h-screen min-w-0 w-full bg-canvas text-ink">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-hairline bg-surface lg:flex">
        <div className="flex items-center gap-2.5 border-b border-hairline px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-hairline bg-subtle text-accent">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink">TindioVault</p>
            <p className="font-mono text-[10px] text-ink-muted">ADMIN CONSOLE</p>
          </div>
        </div>

        <nav aria-label="Admin sidebar" className="flex-1 space-y-1 p-3">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={cn(
                  "flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-semibold transition-colors",
                  active
                    ? "bg-teal-50 text-accent"
                    : "text-ink-secondary hover:bg-subtle hover:text-ink"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-hairline p-4 text-xs">
          <p className="truncate font-semibold text-ink">{initialAdmin.name}</p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <Badge variant="accent">{initialAdmin.role}</Badge>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-hairline text-ink-secondary hover:bg-subtle hover:text-ink"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile / Tablet Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/45"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
              <span className="text-sm font-semibold text-ink">TindioVault Admin</span>
              <button
                type="button"
                aria-label="Close navigation drawer"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-hairline"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto p-3">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={cn(
                      "flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-semibold",
                      activeTab === item.id
                        ? "bg-teal-50 text-accent"
                        : "text-ink-secondary hover:bg-subtle"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-hairline p-4">
              <Button variant="outline" className="w-full" onClick={handleLogout}>
                <LogOut className="h-4 w-4" />
                Sign Out
              </Button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-hairline bg-surface px-4 py-3 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-hairline lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <h1 className="break-words text-base font-semibold tracking-tight text-ink sm:text-lg">
                {visibleNav.find((n) => n.id === activeTab)?.label ?? "Admin Overview"}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant="neutral" className="hidden sm:inline-flex">
              {initialAdmin.email}
            </Badge>
            <Button size="sm" variant="outline" onClick={fetchOverview}>
              Refresh
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[1360px] flex-1 space-y-5 p-4 sm:p-6 lg:p-8">
          {banner && (
            <div
              role="status"
              className={cn(
                "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium",
                banner.type === "success"
                  ? "border-emerald-200 bg-verified-bg text-verified"
                  : "border-rose-200 bg-danger-bg text-danger"
              )}
            >
              <span className="flex items-center gap-2">
                {banner.type === "success" ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <AlertCircle className="h-4 w-4" />
                )}
                {banner.text}
              </span>
              <button type="button" onClick={() => setBanner(null)} className="underline">
                Dismiss
              </button>
            </div>
          )}

          {activeTab === "overview" &&
            (loading || !overview ? (
              <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-28 w-full" />
              </div>
            ) : (
              <OverviewPanel data={overview} onNavigate={setActiveTab} />
            ))}

          {activeTab === "catalog" && (
            <CatalogPanel
              canEditPricing={hasPerm("pricing:write")}
              canToggleAuth={hasPerm("resale_auth:toggle")}
              onFeedback={onFeedback}
            />
          )}

          {(activeTab === "orders" ||
            activeTab === "transactions" ||
            activeTab === "refunds" ||
            activeTab === "customers" ||
            activeTab === "support") && (
            <OperationsPanel
              mode={activeTab}
              canReconcile={hasPerm("orders:reconcile")}
              canRefund={hasPerm("refunds:process")}
              canSupport={hasPerm("support:write")}
              canModerateCustomers={hasPerm("customers:moderate")}
              onFeedback={onFeedback}
            />
          )}

          {(activeTab === "supplier" ||
            activeTab === "reports" ||
            activeTab === "audit" ||
            activeTab === "users" ||
            activeTab === "settings") && (
            <GovernancePanel
              mode={activeTab}
              canSyncSupplier={hasPerm("supplier:sync")}
              canWriteSettings={hasPerm("settings:write")}
              canManageUsers={hasPerm("admin_users:manage")}
              onFeedback={onFeedback}
            />
          )}
        </main>
      </div>
    </div>
  );
}
