"use client";

import * as React from "react";
import { Download, PauseOctagon, PlugZap, RefreshCw, Save, Shield, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input, Select, Textarea } from "@/components/ui/input";
import { formatUsd, formatXtr } from "@/lib/utils";

export function GovernancePanel({
  mode,
  canSyncSupplier,
  canWriteSettings,
  canManageUsers,
  onFeedback
}: {
  mode: "supplier" | "reports" | "audit" | "users" | "settings";
  canSyncSupplier: boolean;
  canWriteSettings: boolean;
  canManageUsers: boolean;
  onFeedback: (type: "success" | "error", text: string) => void;
}) {
  const [supplierData, setSupplierData] = React.useState<{
    health: {
      mode: string;
      docsVerified: boolean;
      livePurchasesEnabled: boolean;
      circuitState: string;
    };
    balance: { availableBalanceUsd: number } | null;
    syncCursor?: { cursor: string; lastPolledAt: string | null } | null;
    workerHeartbeat?: { lastSeenAt: string | null; healthy: boolean };
    counts?: { manualPendingCount: number; uncertainCount: number };
    gates?: {
      currency: string;
      contractConfirmed: boolean;
      catalogCompleteConfirmed: boolean;
      connectionConfigured: boolean;
      livePaymentsEnabled: boolean;
      liveSupplierPurchasesEnabled: boolean;
    };
    syncLogs: Array<{
      id: string;
      adapterMode: string;
      status: string;
      productsSynced: number;
      productsCreated: number;
      productsUpdated: number;
      startedAt: string;
    }>;
  } | null>(null);

  const [reportsData, setReportsData] = React.useState<{
    snapshots: Array<{
      id: string;
      periodType: string;
      ordersCount: number;
      fulfilledCount: number;
      grossXtr: number;
      estimatedProfitUsd: string;
      realizedProfitUsd: string;
      hostingAllocationUsd: string;
      createdAt: string;
    }>;
  } | null>(null);

  const [auditLogs, setAuditLogs] = React.useState<
    Array<{
      id: string;
      actorType: string;
      actorId: string;
      actorRole: string | null;
      action: string;
      targetType: string;
      targetId: string;
      createdAt: string;
    }>
  >([]);

  const [adminUsers, setAdminUsers] = React.useState<
    Array<{ id: string; email: string; name: string; role: string; isActive: boolean }>
  >([]);
  const [newEmail, setNewEmail] = React.useState("");
  const [newName, setNewName] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [newRole, setNewRole] = React.useState("ANALYST");

  const [settingsForm, setSettingsForm] = React.useState<{
    brandName: string;
    supportHandle: string;
    xtrUsdPayoutRate: string;
    supplierFxToUsd: string;
    defaultMarkupPercentage: string;
    minProfitMarginPct: string;
    monthlyHostingCostUsd: string;
    lowSupplierBalanceUsd: string;
    termsText: string;
  } | null>(null);
  const [envGates, setEnvGates] = React.useState<{
    enableLivePayments: boolean;
    enableLiveSupplierPurchases: boolean;
    supplierAdapterMode: string;
    supplierApiDocsVerified: boolean;
    supplierLiveContractConfirmed?: boolean;
    supplierCatalogCompleteConfirmed?: boolean;
    supplierCurrency?: string;
    queueMode?: string;
  } | null>(null);

  const load = React.useCallback(async () => {
    try {
      if (mode === "supplier") {
        const res = await fetch("/api/admin/supplier");
        const json = await res.json();
        setSupplierData(json);
      } else if (mode === "reports") {
        const res = await fetch("/api/admin/reports?days=30");
        const json = await res.json();
        setReportsData(json);
      } else if (mode === "audit") {
        const res = await fetch("/api/admin/audit-logs");
        const json = await res.json();
        setAuditLogs(json.logs ?? []);
      } else if (mode === "users") {
        const res = await fetch("/api/admin/users");
        const json = await res.json();
        setAdminUsers(json.users ?? []);
      } else if (mode === "settings") {
        const res = await fetch("/api/admin/settings");
        const json = await res.json();
        if (json.settings) {
          setSettingsForm({
            brandName: json.settings.brandName,
            supportHandle: json.settings.supportHandle,
            xtrUsdPayoutRate: String(json.settings.xtrUsdPayoutRate),
            supplierFxToUsd: String(json.settings.supplierFxToUsd),
            defaultMarkupPercentage: String(json.settings.defaultMarkupPercentage),
            minProfitMarginPct: String(json.settings.minProfitMarginPct),
            monthlyHostingCostUsd: String(json.settings.monthlyHostingCostUsd),
            lowSupplierBalanceUsd: String(json.settings.lowSupplierBalanceUsd),
            termsText: json.settings.termsText
          });
        }
        setEnvGates(json.envGates ?? null);
      }
    } catch {
      onFeedback("error", "Failed loading governance data");
    }
  }, [mode, onFeedback]);

  React.useEffect(() => {
    load();
  }, [load]);

  async function runSupplierAction(action: "sync" | "test_connection" | "pause_sales") {
    try {
      const res = await fetch("/api/admin/supplier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message ?? "Supplier action failed");
      if (action === "test_connection") {
        onFeedback(
          json.connection?.ok ? "success" : "error",
          json.connection?.message ?? "Connection test finished"
        );
      } else if (action === "pause_sales") {
        onFeedback("success", "Emergency sales pause activated");
      } else if (json.queued) {
        onFeedback("success", json.message);
      } else {
        onFeedback(
          "success",
          `Synced ${json.result.productsSynced} products (${json.result.productsCreated} new, unauthorized by default)`
        );
      }
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Supplier request failed");
    }
  }

  async function generateReportSnapshot() {
    try {
      const res = await fetch("/api/admin/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ periodDays: 30 })
      });
      if (!res.ok) throw new Error("Failed");
      onFeedback("success", "30-day business report snapshot saved");
      await load();
    } catch {
      onFeedback("error", "Could not generate snapshot");
    }
  }

  async function createAdminUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: newEmail,
          name: newName,
          password: newPassword,
          role: newRole
        })
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Failed");
      setNewEmail("");
      setNewName("");
      setNewPassword("");
      onFeedback("success", "Admin user created");
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Failed");
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settingsForm) return;
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandName: settingsForm.brandName,
          supportHandle: settingsForm.supportHandle,
          xtrUsdPayoutRate: Number(settingsForm.xtrUsdPayoutRate),
          supplierFxToUsd: Number(settingsForm.supplierFxToUsd),
          defaultMarkupPercentage: Number(settingsForm.defaultMarkupPercentage),
          minProfitMarginPct: Number(settingsForm.minProfitMarginPct),
          monthlyHostingCostUsd: Number(settingsForm.monthlyHostingCostUsd),
          lowSupplierBalanceUsd: Number(settingsForm.lowSupplierBalanceUsd),
          termsText: settingsForm.termsText
        })
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Save failed");
      onFeedback("success", "Business settings saved");
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Failed");
    }
  }

  if (mode === "supplier") {
    return (
      <div className="space-y-6">
        <Card>
          <CardHeader className="flex-wrap">
            <div>
              <h2 className="text-sm font-semibold text-ink">Stock Lara Supplier Integration</h2>
              <p className="text-xs text-ink-muted">
                Credentials remain masked server-side. Polling is authoritative until webhook signing
                is confirmed.
              </p>
            </div>
            {canSyncSupplier && (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => runSupplierAction("test_connection")}
                >
                  <PlugZap className="h-4 w-4" />
                  Test Connection
                </Button>
                <Button size="sm" onClick={() => runSupplierAction("sync")}>
                  <RefreshCw className="h-4 w-4" />
                  Sync Catalog Now
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => runSupplierAction("pause_sales")}
                >
                  <PauseOctagon className="h-4 w-4" />
                  Pause New Sales
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-4">
              <Stat label="Adapter Mode" value={supplierData?.health.mode.toUpperCase() ?? "—"} />
              <Stat
                label="Credentials"
                value={supplierData?.gates?.connectionConfigured ? "CONFIGURED" : "NOT SET"}
              />
              <Stat label="Currency" value={supplierData?.gates?.currency ?? "UNCONFIRMED"} />
              <Stat
                label="Supplier Balance"
                value={
                  supplierData?.balance
                    ? formatUsd(supplierData.balance.availableBalanceUsd)
                    : "Unavailable"
                }
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              <Stat
                label="Worker Heartbeat"
                value={supplierData?.workerHeartbeat?.healthy ? "HEALTHY" : "OFFLINE/IDLE"}
              />
              <Stat
                label="Sync Cursor"
                value={supplierData?.syncCursor?.cursor ?? "0"}
              />
              <Stat
                label="Manual Pending"
                value={String(supplierData?.counts?.manualPendingCount ?? 0)}
              />
              <Stat
                label="Uncertain Orders"
                value={String(supplierData?.counts?.uncertainCount ?? 0)}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h3 className="text-sm font-semibold text-ink">Recent Sync History</h3>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {(supplierData?.syncLogs ?? []).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline px-3 py-2"
              >
                <span className="font-mono text-ink-secondary">
                  {new Date(log.startedAt).toLocaleString()} · {log.adapterMode}
                </span>
                <div className="flex items-center gap-2 font-mono">
                  <span>
                    {log.productsSynced} synced ({log.productsCreated} new, {log.productsUpdated}{" "}
                    upd)
                  </span>
                  <Badge variant={log.status === "SUCCEEDED" ? "verified" : "danger"}>
                    {log.status}
                  </Badge>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (mode === "reports") {
    return (
      <Card>
        <CardHeader className="flex-wrap">
          <div>
            <h2 className="text-sm font-semibold text-ink">Sales & Profitability Reports</h2>
            <p className="text-xs text-ink-muted">
              Includes supplier cost, FX, estimated Stars payout rate, refunds, and amortized
              hosting cost.
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" asChild>
              <a href="/api/admin/reports?days=30&format=csv">
                <Download className="h-4 w-4" />
                Export CSV
              </a>
            </Button>
            <Button size="sm" onClick={generateReportSnapshot}>
              Save 30d Snapshot
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {(reportsData?.snapshots ?? []).length === 0 ? (
            <p className="py-6 text-center text-ink-muted">No saved report snapshots yet.</p>
          ) : (
            (reportsData?.snapshots ?? []).map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline px-3 py-2.5"
              >
                <span className="font-mono text-ink">
                  {s.periodType} · {new Date(s.createdAt).toLocaleString()}
                </span>
                <span className="font-mono tabular-nums text-ink-secondary">
                  {s.fulfilledCount}/{s.ordersCount} fulfilled · {formatXtr(s.grossXtr)} · Est{" "}
                  {formatUsd(s.estimatedProfitUsd)} · Net {formatUsd(s.realizedProfitUsd)}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    );
  }

  if (mode === "audit") {
    return (
      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-ink">Immutable Audit Logs</h2>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 font-mono text-ink-muted">
                      {new Date(a.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-ink-secondary">
                      {a.actorType} ({a.actorRole ?? a.actorId.slice(0, 12)})
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-ink">{a.action}</td>
                    <td className="px-4 py-2.5 font-mono text-ink-secondary">
                      {a.targetType}:{a.targetId.slice(0, 14)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (mode === "users") {
    return (
      <div className="space-y-6">
        {canManageUsers && (
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold text-ink">Create RBAC Operator</h2>
            </CardHeader>
            <CardContent>
              <form onSubmit={createAdminUser} className="grid gap-3 sm:grid-cols-4">
                <Input
                  type="email"
                  required
                  placeholder="Email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
                <Input
                  required
                  placeholder="Full name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <Input
                  type="password"
                  required
                  minLength={10}
                  placeholder="Password (10+ chars)"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <div className="flex gap-2">
                  <Select value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                    <option value="ANALYST">ANALYST</option>
                    <option value="SUPPORT_AGENT">SUPPORT_AGENT</option>
                    <option value="OPS_MANAGER">OPS_MANAGER</option>
                    <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                  </Select>
                  <Button type="submit">
                    <UserPlus className="h-4 w-4" />
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <h3 className="text-sm font-semibold text-ink">Admin Operators</h3>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {adminUsers.map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline px-3 py-2.5"
              >
                <div>
                  <p className="font-semibold text-ink">{u.name}</p>
                  <p className="font-mono text-ink-muted">{u.email}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="accent">{u.role}</Badge>
                  <Badge variant={u.isActive ? "verified" : "danger"}>
                    {u.isActive ? "Active" : "Disabled"}
                  </Badge>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <h2 className="text-sm font-semibold text-ink">Business Settings & Safety Gates</h2>
          <p className="text-xs text-ink-muted">
            Environment safety flags control live Stars billing and live Stock Lara purchases.
          </p>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {envGates && (
          <div className="flex flex-wrap gap-2 rounded-xl border border-hairline bg-subtle p-4 text-xs">
            <Badge variant={envGates.enableLivePayments ? "verified" : "stars"}>
              LIVE_PAYMENTS: {String(envGates.enableLivePayments)}
            </Badge>
            <Badge variant={envGates.enableLiveSupplierPurchases ? "verified" : "stars"}>
              LIVE_SUPPLIER: {String(envGates.enableLiveSupplierPurchases)}
            </Badge>
            <Badge variant="neutral">
              ADAPTER: {envGates.supplierAdapterMode.toUpperCase()}
            </Badge>
            <Badge variant={envGates.supplierApiDocsVerified ? "verified" : "danger"}>
              DOCS_VERIFIED: {String(envGates.supplierApiDocsVerified)}
            </Badge>
            <Badge variant={envGates.supplierLiveContractConfirmed ? "verified" : "danger"}>
              CONTRACT_CONFIRMED: {String(Boolean(envGates.supplierLiveContractConfirmed))}
            </Badge>
            <Badge variant={envGates.supplierCatalogCompleteConfirmed ? "verified" : "danger"}>
              CATALOG_COMPLETE: {String(Boolean(envGates.supplierCatalogCompleteConfirmed))}
            </Badge>
            <Badge variant={envGates.supplierCurrency === "USD" ? "verified" : "stars"}>
              CURRENCY: {envGates.supplierCurrency ?? "UNCONFIRMED"}
            </Badge>
          </div>
        )}

        {settingsForm && (
          <form onSubmit={saveSettings} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Brand Name">
                <Input
                  disabled={!canWriteSettings}
                  value={settingsForm.brandName}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, brandName: e.target.value })
                  }
                />
              </Field>
              <Field label="Support Handle">
                <Input
                  disabled={!canWriteSettings}
                  value={settingsForm.supportHandle}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, supportHandle: e.target.value })
                  }
                />
              </Field>
              <Field label="XTR -> USD Payout Rate">
                <Input
                  type="number"
                  step="0.0001"
                  disabled={!canWriteSettings}
                  value={settingsForm.xtrUsdPayoutRate}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, xtrUsdPayoutRate: e.target.value })
                  }
                />
              </Field>
              <Field label="Supplier Currency FX -> USD">
                <Input
                  type="number"
                  step="0.0001"
                  disabled={!canWriteSettings}
                  value={settingsForm.supplierFxToUsd}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, supplierFxToUsd: e.target.value })
                  }
                />
              </Field>
              <Field label="Default Markup (%)">
                <Input
                  type="number"
                  step="0.5"
                  disabled={!canWriteSettings}
                  value={settingsForm.defaultMarkupPercentage}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      defaultMarkupPercentage: e.target.value
                    })
                  }
                />
              </Field>
              <Field label="Min Profit Margin Floor (%)">
                <Input
                  type="number"
                  step="0.5"
                  disabled={!canWriteSettings}
                  value={settingsForm.minProfitMarginPct}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, minProfitMarginPct: e.target.value })
                  }
                />
              </Field>
              <Field label="Monthly Hosting Cost (USD)">
                <Input
                  type="number"
                  step="0.5"
                  disabled={!canWriteSettings}
                  value={settingsForm.monthlyHostingCostUsd}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      monthlyHostingCostUsd: e.target.value
                    })
                  }
                />
              </Field>
              <Field label="Low Supplier Balance Alert (USD)">
                <Input
                  type="number"
                  step="1"
                  disabled={!canWriteSettings}
                  value={settingsForm.lowSupplierBalanceUsd}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      lowSupplierBalanceUsd: e.target.value
                    })
                  }
                />
              </Field>
            </div>
            <Field label="Terms & Conditions">
              <Textarea
                disabled={!canWriteSettings}
                value={settingsForm.termsText}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, termsText: e.target.value })
                }
              />
            </Field>
            {canWriteSettings ? (
              <Button type="submit">
                <Save className="h-4 w-4" />
                Save Business Settings
              </Button>
            ) : (
              <p className="flex items-center gap-1.5 text-xs text-ink-muted">
                <Shield className="h-4 w-4" />
                Only SUPER_ADMIN may modify business settings.
              </p>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-hairline bg-subtle p-3.5">
      <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{label}</p>
      <p className="mt-1 font-mono text-base font-semibold text-ink tabular-nums">{value}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-semibold text-ink-secondary">{label}</label>
      {children}
    </div>
  );
}
