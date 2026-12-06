"use client";

import { Activity, BarChart3, ClipboardList, CreditCard, FileSpreadsheet, LifeBuoy, Package, RotateCcw, Settings, ShieldCheck, Users } from "lucide-react";
import { cn } from "@/lib/utils";

export const ADMIN_GROUPS = [
  { label: "Workspace", items: [
    { id: "overview", label: "Overview", icon: BarChart3, perm: "dashboard:read" },
    { id: "orders", label: "Orders & Review", icon: ClipboardList, perm: "orders:read" },
    { id: "refunds", label: "Refunds", icon: RotateCcw, perm: "refunds:read" },
    { id: "support", label: "Support", icon: LifeBuoy, perm: "support:read" }
  ] },
  { label: "Commerce", items: [
    { id: "catalog", label: "Catalog & Pricing", icon: Package, perm: "catalog:read" },
    { id: "supplier", label: "Supplier Status", icon: Activity, perm: "supplier:read" },
    { id: "customers", label: "Customers", icon: Users, perm: "customers:read" }
  ] },
  { label: "Finance", items: [
    { id: "transactions", label: "Transactions", icon: CreditCard, perm: "transactions:read" },
    { id: "reports", label: "Sales Reports", icon: FileSpreadsheet, perm: "reports:read" }
  ] },
  { label: "Administration", items: [
    { id: "audit", label: "Audit Logs", icon: ShieldCheck, perm: "audit:read" },
    { id: "users", label: "RBAC Users", icon: Users, perm: "admin_users:manage" },
    { id: "settings", label: "Settings", icon: Settings, perm: "dashboard:read" }
  ] }
] as const;

type AdminItem = (typeof ADMIN_GROUPS)[number]["items"][number];
export const ADMIN_ITEMS = ADMIN_GROUPS.flatMap<AdminItem>(group => [...group.items]);
export type AdminTab = AdminItem["id"];
export function canOpenAdminTab(tab: string, permissions: readonly string[]): tab is AdminTab {
  return ADMIN_ITEMS.some(item => item.id === tab && permissions.includes(item.perm));
}

export function AdminNavigation({ active, permissions, onNavigate, label }: {
  active: AdminTab; permissions: readonly string[]; onNavigate: (tab: AdminTab) => void; label: string;
}) {
  return <nav aria-label={label} className="min-w-0 space-y-5 p-3">
    {ADMIN_GROUPS.map(group => {
      const items = group.items.filter(item => permissions.includes(item.perm));
      if (!items.length) return null;
      return <section key={group.label} aria-label={group.label} className="space-y-1">
        <p className="px-3 text-xs font-semibold text-ink-muted">{group.label}</p>
        {items.map(({ id, label: name, icon: Icon }) => <button key={id} type="button" aria-current={active === id ? "page" : undefined} onClick={() => onNavigate(id)}
          className={cn("flex min-h-[44px] w-full min-w-0 items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm font-medium", active === id ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-accent" : "border-transparent text-ink-secondary hover:bg-subtle hover:text-ink")}>
          <Icon aria-hidden="true" className="h-4 w-4 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
        </button>)}
      </section>;
    })}
  </nav>;
}
