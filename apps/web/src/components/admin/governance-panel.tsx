"use client";

import * as React from "react";
import { Download, PauseOctagon, PlugZap, RefreshCw, Save, Shield, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input, Select, Textarea } from "@/components/ui/input";
import { formatUsd, formatXtr } from "@/lib/utils";
import { PanelStatus, readAdmin, requireList, useAdminActions, useAdminRead } from "./admin-panel-state";
import { TermsPublication } from "./terms-publication";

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
    balance: { availableBalanceUsd: number; updatedAt?: string } | null;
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
    revision: number;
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

  const [reportDays, setReportDays] = React.useState<7|30|90>(30);

  const read = React.useCallback(async (signal: AbortSignal) => {
    if (mode === "supplier") {
      const json = await readAdmin<NonNullable<typeof supplierData>>("/api/admin/supplier", signal);
      if (!json.health || !Array.isArray(json.syncLogs)) throw new Error("Incomplete supplier response.");
      if (!signal.aborted) setSupplierData(json);
    } else if (mode === "reports") {
      const json = await readAdmin<NonNullable<typeof reportsData>>(`/api/admin/reports?days=${reportDays}`, signal);
      requireList(json.snapshots); if (!signal.aborted) setReportsData(json);
    } else if (mode === "audit") {
      const json = await readAdmin<{ logs: typeof auditLogs }>("/api/admin/audit-logs", signal);
      const next = requireList(json.logs); if (!signal.aborted) setAuditLogs(next);
    } else if (mode === "users") {
      const json = await readAdmin<{ users: typeof adminUsers }>("/api/admin/users", signal);
      const next = requireList(json.users); if (!signal.aborted) setAdminUsers(next);
    } else {
      const json = await readAdmin<{ settings: NonNullable<typeof settingsForm>; envGates: NonNullable<typeof envGates> }>("/api/admin/settings", signal);
      if (!json.settings || !json.envGates) throw new Error("Business settings unavailable.");
      if (signal.aborted) return;
      const s = json.settings;
      setSettingsForm({revision: s.revision, brandName: s.brandName, supportHandle: s.supportHandle, xtrUsdPayoutRate: String(s.xtrUsdPayoutRate), supplierFxToUsd: String(s.supplierFxToUsd), defaultMarkupPercentage: String(s.defaultMarkupPercentage), minProfitMarginPct: String(s.minProfitMarginPct), monthlyHostingCostUsd: String(s.monthlyHostingCostUsd), lowSupplierBalanceUsd: String(s.lowSupplierBalanceUsd), termsText: s.termsText});
      setEnvGates(json.envGates);
    }
  }, [mode, reportDays]);
  const { state, message, load } = useAdminRead(`${mode}:${reportDays}`, read);
  const { busy, run } = useAdminActions(state === "ready");
  const [query, setQuery] = React.useState("");
  const needle = query.trim().toLowerCase();
  const visibleAudit = auditLogs.filter(a => `${a.actorType} ${a.actorId} ${a.action} ${a.targetType} ${a.targetId}`.toLowerCase().includes(needle));
  const visibleUsers = adminUsers.filter(u => `${u.name} ${u.email} ${u.role}`.toLowerCase().includes(needle));
  function wrapPanel(content: React.ReactNode) {
    return <div className="min-w-0 space-y-3">
      {mode === "reports" && <div role="group" aria-label="Report period" className="flex flex-wrap gap-2">{([7,30,90] as const).map(days => <Button key={days} variant={reportDays === days ? "default" : "outline"} aria-pressed={reportDays === days} disabled={busy} size="sm" onClick={() => setReportDays(days)}>{days} days</Button>)}</div>}
      {(mode === "audit" || mode === "users") && <Input type="search" aria-label="Search loaded records" placeholder="Search loaded records" value={query} disabled={busy} onChange={e => setQuery(e.target.value)} />}
      <PanelStatus state={state} message={message} onRefresh={() => void load()} busy={busy}>{content}</PanelStatus>
    </div>;
  }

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
        onFeedback("success", json.message ?? "Catalog sync queued onto worker");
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
        body: JSON.stringify({ periodDays: reportDays })
      });
      if (!res.ok) throw new Error("Failed");
      onFeedback("success", `${reportDays}-day business report snapshot saved`);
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
    const numeric = [settingsForm.xtrUsdPayoutRate, settingsForm.supplierFxToUsd, settingsForm.defaultMarkupPercentage, settingsForm.minProfitMarginPct, settingsForm.monthlyHostingCostUsd, settingsForm.lowSupplierBalanceUsd];
    if (numeric.some(v => !v.trim() || !Number.isFinite(Number(v)))) { onFeedback("error", "Enter valid numbers for all financial settings."); return; }
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: settingsForm.revision,
          brandName: settingsForm.brandName,
          supportHandle: settingsForm.supportHandle,
          xtrUsdPayoutRate: Number(settingsForm.xtrUsdPayoutRate),
          supplierFxToUsd: Number(settingsForm.supplierFxToUsd),
          defaultMarkupPercentage: Number(settingsForm.defaultMarkupPercentage),
          minProfitMarginPct: Number(settingsForm.minProfitMarginPct),
          monthlyHostingCostUsd: Number(settingsForm.monthlyHostingCostUsd),
          lowSupplierBalanceUsd: Number(settingsForm.lowSupplierBalanceUsd)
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
    return wrapPanel(
      <div className="min-w-0 space-y-6">
        <Card className="min-w-0">
          <CardHeader className="flex-wrap">
            <div className="min-w-0">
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
                  disabled={busy}
                  onClick={() => void run(() => runSupplierAction("test_connection"))}
                >
                  <PlugZap aria-hidden="true" className="h-4 w-4" />
                  Test Connection
                </Button>
                <Button size="sm" disabled={busy} onClick={() => void run(() => runSupplierAction("sync"), "Request catalog synchronization? New products remain unauthorized by default.")}>
                  <RefreshCw aria-hidden="true" className="h-4 w-4" />
                  Sync Catalog Now
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  onClick={() => void run(() => runSupplierAction("pause_sales"), "Pause new sales? Existing paid fulfillment and refunds must continue.")}
                >
                  <PauseOctagon aria-hidden="true" className="h-4 w-4" />
                  Pause New Sales
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label="Adapter Mode" value={supplierData?.health.mode.toUpperCase() ?? "Unavailable"} />
              <Stat
                label="Credentials"
                value={supplierData?.gates?.connectionConfigured ? "CONFIGURED" : "NOT SET"}
              />
              <Stat label="Currency" value={supplierData?.gates?.currency ?? "UNCONFIRMED"} />
              <Stat
                label={supplierData?.health.mode === "http" ? "Last synced supplier balance" : "Supplier Balance"}
                value={
                  supplierData?.balance
                    ? formatUsd(supplierData.balance.availableBalanceUsd)
                    : "Unavailable"
                }
              />
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Stat
                label="Worker Heartbeat"
                value={supplierData?.workerHeartbeat?.healthy ? "HEALTHY" : "OFFLINE/IDLE"}
              />
              <Stat
                label="Sync Cursor"
                value={supplierData?.syncCursor?.cursor ?? "Unavailable"}
              />
              <Stat
                label="Manual Pending"
                value={supplierData?.counts ? String(supplierData.counts.manualPendingCount) : "Unavailable"}
              />
              <Stat
                label="Uncertain Orders"
                value={supplierData?.counts ? String(supplierData.counts.uncertainCount) : "Unavailable"}
              />
            </div>
            <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">
              {supplierData?.workerHeartbeat?.lastSeenAt
                ? `Last worker heartbeat: ${new Date(supplierData.workerHeartbeat.lastSeenAt).toLocaleString()}.`
                : "Worker heartbeat timestamp unavailable."}{" "}
              {supplierData?.health.mode === "http" && supplierData.balance?.updatedAt
                ? `Last synced supplier balance snapshot: ${new Date(supplierData.balance.updatedAt).toLocaleString()} (refresh via Sync Catalog Now; not a direct wallet poll). `
                : ""}
              In live HTTP BullMQ mode, sync requests are queued for serialized worker execution rather than completing inline.
            </p>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="flex-wrap">
            <h3 className="text-sm font-semibold text-ink">Recent Sync History</h3>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {(supplierData?.syncLogs ?? []).length === 0 ? (
              <p className="py-4 text-center text-ink-muted">No supplier sync logs recorded yet.</p>
            ) : (supplierData?.syncLogs ?? []).map((log) => (
              <div
                key={log.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline px-3 py-2"
              >
                <span className="font-mono text-ink-secondary [overflow-wrap:anywhere]">
                  {new Date(log.startedAt).toLocaleString()} · {log.adapterMode}
                </span>
                <div className="flex flex-wrap items-center gap-2 font-mono">
                  <span className="tabular-nums">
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
    return wrapPanel(
      <Card className="min-w-0">
        <CardHeader className="flex-wrap">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink">Sales &amp; Profitability Reports</h2>
            <p className="text-xs text-ink-muted">
              Includes supplier cost, FX, estimated Stars payout rate, refunds, and amortized
              hosting cost. Estimates are pre-settlement; the snapshot list shows up to the 15 most recent reports across all periods.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {busy ? (
              <Button size="sm" variant="outline" disabled>
                <Download aria-hidden="true" className="h-4 w-4" />
                Export CSV
              </Button>
            ) : (
              <Button size="sm" variant="outline" asChild>
                <a href={`/api/admin/reports?days=${reportDays}&format=csv`}>
                  <Download aria-hidden="true" className="h-4 w-4" />
                  Export CSV
                </a>
              </Button>
            )}
            <Button size="sm" disabled={busy} onClick={() => void run(generateReportSnapshot, `Save a ${reportDays}-day report snapshot?`)}>
              Save {reportDays}d Snapshot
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
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline px-3 py-2.5"
              >
                <span className="font-mono text-ink [overflow-wrap:anywhere]">
                  {s.periodType} · {new Date(s.createdAt).toLocaleString()}
                </span>
                <span className="font-mono tabular-nums text-ink-secondary [overflow-wrap:anywhere]">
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
    return wrapPanel(
      <Card className="min-w-0">
        <CardHeader className="flex-wrap">
          <h2 className="text-sm font-semibold text-ink">Immutable Audit Logs</h2>
          <span className="text-xs text-ink-secondary tabular-nums" role="status">
            Showing {visibleAudit.length} of {auditLogs.length} loaded audit entries
          </span>
        </CardHeader>
        <CardContent className="p-0">
          <div tabIndex={0} role="region" aria-label="Audit logs table (scroll horizontally)" className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                <tr>
                  <th scope="col" className="px-4 py-3">Timestamp</th>
                  <th scope="col" className="px-4 py-3">Actor</th>
                  <th scope="col" className="px-4 py-3">Action</th>
                  <th scope="col" className="px-4 py-3">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {visibleAudit.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-ink-muted">
                      No matching records
                    </td>
                  </tr>
                ) : visibleAudit.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 font-mono text-ink-muted">
                      {new Date(a.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-ink-secondary [overflow-wrap:anywhere]">
                      {a.actorType} ({a.actorRole ?? a.actorId.slice(0, 12)})
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-ink [overflow-wrap:anywhere]">{a.action}</td>
                    <td className="px-4 py-2.5 font-mono text-ink-secondary [overflow-wrap:anywhere]">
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
    return wrapPanel(
      <div className="min-w-0 space-y-6">
        {canManageUsers && (
          <Card className="min-w-0">
            <CardHeader className="flex-wrap">
              <h2 className="text-sm font-semibold text-ink">Create RBAC Operator</h2>
            </CardHeader>
            <CardContent>
              <form onSubmit={e => { e.preventDefault(); void run(() => createAdminUser(e), `Create operator ${newEmail} with role ${newRole}?`); }} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <label className="min-w-0 text-xs font-semibold text-ink-secondary">Operator email
                  <Input
                    className="mt-1"
                    type="email"
                    required
                    disabled={busy}
                    placeholder="Email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                  />
                </label>
                <label className="min-w-0 text-xs font-semibold text-ink-secondary">Operator name
                  <Input
                    className="mt-1"
                    required
                    disabled={busy}
                    placeholder="Full name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </label>
                <label className="min-w-0 text-xs font-semibold text-ink-secondary">Initial password
                  <Input
                    className="mt-1"
                    type="password"
                    required
                    minLength={10}
                    disabled={busy}
                    placeholder="Password (10+ chars)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </label>
                <div className="flex min-w-0 items-end gap-2">
                  <label className="min-w-0 flex-1 text-xs font-semibold text-ink-secondary">Operator role
                    <Select className="mt-1" disabled={busy} value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                      <option value="ANALYST">ANALYST</option>
                      <option value="SUPPORT_AGENT">SUPPORT_AGENT</option>
                      <option value="OPS_MANAGER">OPS_MANAGER</option>
                      <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                    </Select>
                  </label>
                  <Button type="submit" disabled={busy} aria-label="Create operator">
                    <UserPlus aria-hidden="true" className="h-4 w-4" />
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        <Card className="min-w-0">
          <CardHeader className="flex-wrap">
            <h3 className="text-sm font-semibold text-ink">Admin Operators</h3>
            <span className="text-xs text-ink-secondary tabular-nums" role="status">
              Showing {visibleUsers.length} of {adminUsers.length} loaded operators
            </span>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {visibleUsers.length === 0 ? (
              <p className="py-4 text-center text-ink-muted">No matching records</p>
            ) : visibleUsers.map((u) => (
              <div
                key={u.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-ink [overflow-wrap:anywhere]">{u.name}</p>
                  <p className="font-mono text-ink-muted [overflow-wrap:anywhere]">{u.email}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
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
    <div className="min-w-0 space-y-6">
      {wrapPanel(
        <Card className="min-w-0">
      <CardHeader className="flex-wrap">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-ink">Business Settings &amp; Safety Gates</h2>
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
          <form onSubmit={e => { e.preventDefault(); void run(() => saveSettings(e), "Save these business settings? This does not enable live payments."); }} className="space-y-4">
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Brand Name">
                <Input
                  required
                  minLength={2}
                  maxLength={60}
                  disabled={!canWriteSettings || busy}
                  value={settingsForm.brandName}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, brandName: e.target.value })
                  }
                />
              </Field>
              <Field label="Support Handle">
                <Input
                  required
                  minLength={2}
                  maxLength={60}
                  disabled={!canWriteSettings || busy}
                  value={settingsForm.supportHandle}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, supportHandle: e.target.value })
                  }
                />
              </Field>
              <Field label="XTR -> USD Payout Rate">
                <Input
                  type="number"
                  required
                  min="0.0001"
                  max="1"
                  step="0.0001"
                  disabled={!canWriteSettings || busy}
                  value={settingsForm.xtrUsdPayoutRate}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, xtrUsdPayoutRate: e.target.value })
                  }
                />
              </Field>
              <Field label="Supplier Currency FX -> USD">
                <Input
                  type="number"
                  required
                  min="0.0001"
                  max="100"
                  step="0.0001"
                  disabled={!canWriteSettings || busy}
                  value={settingsForm.supplierFxToUsd}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, supplierFxToUsd: e.target.value })
                  }
                />
              </Field>
              <Field label="Default Markup (%)">
                <Input
                  type="number"
                  required
                  min="0"
                  max="500"
                  step="0.5"
                  disabled={!canWriteSettings || busy}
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
                  required
                  min="0"
                  max="200"
                  step="0.5"
                  disabled={!canWriteSettings || busy}
                  value={settingsForm.minProfitMarginPct}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, minProfitMarginPct: e.target.value })
                  }
                />
              </Field>
              <Field label="Monthly Hosting Cost (USD)">
                <Input
                  type="number"
                  required
                  min="0"
                  max="10000"
                  step="0.5"
                  disabled={!canWriteSettings || busy}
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
                  required
                  min="0"
                  max="100000"
                  step="1"
                  disabled={!canWriteSettings || busy}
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
                disabled
                value={settingsForm.termsText}
              />
            </Field>
            <p className="text-xs text-ink-muted">Terms editing requires a versioned release; contact the owner.</p>
            {canWriteSettings ? (
              <Button type="submit" disabled={busy}>
                <Save aria-hidden="true" className="h-4 w-4" />
                Save Business Settings
              </Button>
            ) : (
              <p className="flex items-center gap-1.5 text-xs text-ink-muted">
                <Shield aria-hidden="true" className="h-4 w-4" />
                Only SUPER_ADMIN may modify business settings.
              </p>
            )}
          </form>
        )}
      </CardContent>
    </Card>
      )}
      {settingsForm && canWriteSettings && <TermsPublication onPublished={() => void load()} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-hairline bg-subtle p-3.5">
      <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{label}</p>
      <p className="mt-1 font-mono text-base font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">{value}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactElement<{ id?: string }> }) {
  const id = React.useId();
  return <div className="min-w-0"><label htmlFor={id} className="mb-1 block text-xs font-semibold text-ink-secondary">{label}</label>{React.cloneElement(children, { id })}</div>;
}
