"use client";

import * as React from "react";
import { Check, Edit3, FolderPlus, ShieldCheck, ShieldOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { formatUsd, formatXtr } from "@/lib/utils";
import { PanelStatus, readAdmin, requireList, useAdminActions, useAdminRead } from "./admin-panel-state";

interface AdminProductRow {
  id: string;
  sku: string;
  supplierProductId: string;
  supplierSource: string;
  title: string;
  supplierCostDecimal: string;
  supplierStock: number;
  supplierStockUnlimited: boolean;
  deliveryMode: "INSTANT" | "MANUAL" | "UNKNOWN";
  supplierDeleted: boolean;
  lowStockThreshold: number;
  sellingPriceXtr: number;
  markupType: "PERCENTAGE" | "FIXED_XTR" | "HYBRID";
  markupPercentage: string;
  markupFixedXtr: number;
  resaleAuthorized: boolean;
  isActive: boolean;
  isFeatured: boolean;
  authorizationNote: string | null;
  category: { id: string; name: string; slug: string };
}

interface AdminCategoryRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  _count: { products: number };
}

export function CatalogPanel({
  canEditPricing,
  canToggleAuth,
  canCreateCategory,
  onFeedback
}: {
  canEditPricing: boolean;
  canToggleAuth: boolean;
  canCreateCategory: boolean;
  onFeedback: (type: "success" | "error", text: string) => void;
}) {
  const [products, setProducts] = React.useState<AdminProductRow[]>([]);
  const [categories, setCategories] = React.useState<AdminCategoryRow[]>([]);
  const [search, setSearch] = React.useState("");
  const [filter, setFilter] = React.useState("ALL");
  const [editing, setEditing] = React.useState<AdminProductRow | null>(null);
  const [newCatOpen, setNewCatOpen] = React.useState(false);

  const [catSlug, setCatSlug] = React.useState("");
  const [catName, setCatName] = React.useState("");

  // Product modal form state
  const [markupType, setMarkupType] = React.useState<"PERCENTAGE" | "FIXED_XTR" | "HYBRID">(
    "PERCENTAGE"
  );
  const [markupPct, setMarkupPct] = React.useState("35");
  const [markupFixed, setMarkupFixed] = React.useState("0");
  const [stock, setStock] = React.useState("0");
  const [threshold, setThreshold] = React.useState("5");

  const read = React.useCallback(async (signal: AbortSignal) => {
    const [pJson, cJson] = await Promise.all([
      readAdmin<{ products: AdminProductRow[] }>(`/api/admin/products?search=${encodeURIComponent(search)}`, signal),
      readAdmin<{ categories: AdminCategoryRow[] }>("/api/admin/categories", signal)
    ]);
    const nextProducts = requireList(pJson.products);
    const nextCategories = requireList(cJson.categories);
    if (signal.aborted) return;
    setProducts(nextProducts); setCategories(nextCategories);
  }, [search]);
  const { state, message, load } = useAdminRead(search, read);
  const { busy, run } = useAdminActions(state === "ready");
  const visibleProducts = products.filter(p => {
    if (filter === "AUTHORIZED") return p.resaleAuthorized;
    if (filter === "UNVERIFIED") return !p.resaleAuthorized;
    if (filter === "LOW") return !p.supplierStockUnlimited && p.supplierStock <= p.lowStockThreshold;
    if (filter === "DELETED") return p.supplierDeleted;
    return true;
  });

  async function toggleAuthorization(p: AdminProductRow, authorizationNote: string) {
    try {
      const res = await fetch(`/api/admin/products/${p.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resaleAuthorized: !p.resaleAuthorized, isActive: false, authorizationNote })
      });
      const json = await res.json() as { error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Authorization update failed");
      onFeedback("success", p.resaleAuthorized ? `${p.sku} authorization revoked and product hidden` : `${p.sku} authorized; publish separately when ready`);
      await load();
    } catch (err) { onFeedback("error", err instanceof Error ? err.message : "Update failed"); }
  }
  function confirmAuthorization(p: AdminProductRow) {
    if (busy || state !== "ready" || !canToggleAuth) return;
    const note = window.prompt(p.resaleAuthorized ? "Reason for revoking authorization" : "Record evidence of resale authorization (do not include credentials)", p.authorizationNote ?? "");
    if (note === null || note.trim().length < 3 || note.trim().length > 300) return;
    void run(() => toggleAuthorization(p, note.trim()), p.resaleAuthorized ? `Revoke and hide ${p.sku}?` : `Authorize ${p.sku} for resale? It will remain hidden until separately published.`);
  }

  async function toggleActive(p: AdminProductRow) {
    try {
      const res = await fetch(`/api/admin/products/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !p.isActive })
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Failed");
      onFeedback("success", `${p.sku} visibility updated`);
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Update failed");
    }
  }

  function openEditModal(p: AdminProductRow) {
    setEditing(p);
    setMarkupType(p.markupType);
    setMarkupPct(String(Number(p.markupPercentage)));
    setMarkupFixed(String(p.markupFixedXtr));
    setStock(String(p.supplierStock));
    setThreshold(String(p.lowStockThreshold));
  }

  async function saveProductEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const values = [markupPct, markupFixed, threshold, ...(editing.supplierSource !== "http" ? [stock] : [])];
    if (values.some(v => !v.trim() || !Number.isFinite(Number(v)))) {
      onFeedback("error", "Enter valid numbers in all pricing and stock fields."); return;
    }
    try {
      const payload: Record<string, unknown> = {
        markupType,
        markupPercentage: Number(markupPct),
        markupFixedXtr: Number(markupFixed),
        lowStockThreshold: Number(threshold)
      };
      if (editing.supplierSource !== "http") {
        payload.supplierStock = Number(stock);
      }

      const res = await fetch(`/api/admin/products/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Failed");
      setEditing(null);
      onFeedback("success", "Product pricing & inventory updated");
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Save failed");
    }
  }

  async function createCategory(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch("/api/admin/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: catSlug, name: catName, isActive: true })
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Failed");
      setNewCatOpen(false);
      setCatSlug("");
      setCatName("");
      onFeedback("success", "Category saved");
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Category error");
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="grid min-w-0 grid-cols-1 items-end gap-3 rounded-lg border border-hairline bg-surface p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label className="block min-w-0 text-sm font-medium">Search catalog
          <Input className="mt-1 w-full" aria-label="Search catalog" placeholder="Filter SKU or title..." value={search} onChange={e => setSearch(e.target.value)} disabled={busy} />
        </label>
        <label className="block min-w-0 text-sm font-medium sm:w-56">Product filter
          <Select className="mt-1 w-full" aria-label="Product filter" value={filter} onChange={e => setFilter(e.target.value)} disabled={busy}>
            <option value="ALL">All products</option><option value="AUTHORIZED">Authorized</option><option value="UNVERIFIED">Unverified</option><option value="LOW">At or below stock threshold</option><option value="DELETED">Supplier deleted</option>
          </Select>
        </label>
      </div>
      <PanelStatus state={state} message={message} onRefresh={() => void load()} busy={busy}>
        {/* Categories */}
        <Card className="min-w-0">
          <CardHeader className="flex-wrap">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-ink">Category Management</h2>
              <p className="text-xs text-ink-muted">Organizes Mini App and Bot catalog groupings</p>
            </div>
            {canCreateCategory && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setNewCatOpen(true)}>
                <FolderPlus aria-hidden="true" className="h-4 w-4" />
                Add Category
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {categories.length === 0 ? (
              <p className="text-xs text-ink-muted">No categories configured yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {categories.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center gap-2 rounded-lg border border-hairline bg-subtle px-3 py-2 text-xs"
                  >
                    <span className="font-semibold text-ink">{c.name}</span>
                    <span className="font-mono text-ink-muted">({c._count.products})</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Products & Resale Authorization */}
        <Card className="min-w-0">
          <CardHeader className="flex-wrap">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-ink">
                Products, Pricing Markups &amp; Resale Authorization
              </h2>
              <p className="text-xs text-ink-muted">
                Only active, non-deleted, source-matched, known-delivery products with verified resale
                authorization appear to customers.
              </p>
            </div>
            <span className="text-xs text-ink-secondary tabular-nums" role="status">
              Showing {visibleProducts.length} of {products.length} loaded products
            </span>
          </CardHeader>
          <CardContent className="p-0">
            <div tabIndex={0} role="region" aria-label="Product table (scroll horizontally)" className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                  <tr>
                    <th scope="col" className="px-4 py-3">Product</th>
                    <th scope="col" className="px-4 py-3">Source / Mode</th>
                    <th scope="col" className="px-4 py-3">Cost</th>
                    <th scope="col" className="px-4 py-3">Markup</th>
                    <th scope="col" className="px-4 py-3">Sell Price</th>
                    <th scope="col" className="px-4 py-3">Stock</th>
                    <th scope="col" className="px-4 py-3">Resale Auth</th>
                    <th scope="col" className="px-4 py-3">Status</th>
                    <th scope="col" className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {visibleProducts.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-6 text-center text-ink-muted">
                        No matching products.
                      </td>
                    </tr>
                  ) : visibleProducts.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-ink [overflow-wrap:anywhere]">{p.title}</p>
                        <p className="font-mono text-[11px] text-ink-muted [overflow-wrap:anywhere]">
                          {p.sku} · {p.category.name}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge variant="neutral">{p.supplierSource}</Badge>
                          <Badge variant={p.deliveryMode === "MANUAL" ? "stars" : "accent"}>
                            {p.deliveryMode}
                          </Badge>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                        {formatUsd(p.supplierCostDecimal)}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-ink-secondary">
                        {p.markupType === "PERCENTAGE"
                          ? `+${Number(p.markupPercentage)}%`
                          : p.markupType === "FIXED_XTR"
                            ? `+${p.markupFixedXtr} XTR`
                            : `+${Number(p.markupPercentage)}% + ${p.markupFixedXtr} XTR`}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold tabular-nums text-ink">
                        {formatXtr(p.sellingPriceXtr)}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {p.supplierStockUnlimited ? (
                          <Badge variant="verified">Unlimited</Badge>
                        ) : (
                          <Badge
                            variant={
                              p.supplierStock === 0
                                ? "danger"
                                : p.supplierStock <= p.lowStockThreshold
                                  ? "stars"
                                  : "verified"
                            }
                          >
                            {p.supplierStock}
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {p.resaleAuthorized ? (
                          <Badge variant="verified">Authorized</Badge>
                        ) : (
                          <Badge variant="danger">Unverified</Badge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {p.supplierDeleted ? (
                          <Badge variant="danger">Supplier Deleted</Badge>
                        ) : (
                          <Badge variant={p.isActive ? "accent" : "neutral"}>
                            {p.isActive ? "Active" : "Hidden"}
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1.5">
                          {canToggleAuth && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy || (!p.resaleAuthorized && (p.supplierDeleted || p.deliveryMode === "UNKNOWN"))}
                              aria-label={`${p.resaleAuthorized ? "Revoke" : "Authorize"} ${p.sku}`}
                              onClick={() => confirmAuthorization(p)}
                              title="Toggle verified resale authorization"
                            >
                              {p.resaleAuthorized ? (
                                <ShieldOff aria-hidden="true" className="h-3.5 w-3.5 text-danger" />
                              ) : (
                                <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-verified" />
                              )}
                            </Button>
                          )}
                          {canToggleAuth && p.resaleAuthorized && !p.supplierDeleted && (
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => toggleActive(p), `${p.isActive ? "Hide" : "Publish"} ${p.sku}?`)}>
                              {p.isActive ? "Hide" : "Publish"}
                            </Button>
                          )}
                          {canEditPricing && (
                            <Button size="sm" variant="outline" disabled={busy} aria-label={`Edit pricing ${p.sku}`} onClick={() => openEditModal(p)}>
                              <Edit3 aria-hidden="true" className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* Edit Pricing & Inventory Modal */}
        <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && !busy && setEditing(null)}>
          {editing && (
            <DialogContent title={`Edit Pricing & Stock — ${editing.sku}`}>
              <form onSubmit={e => { e.preventDefault(); void run(() => saveProductEdit(e), "Save pricing and recalculate the selling price?"); }} className="space-y-4">
                <label className="block text-xs font-semibold text-ink-secondary">
                  Markup Strategy
                  <Select
                    className="mt-1"
                    disabled={busy}
                    value={markupType}
                    onChange={(e) =>
                      setMarkupType(e.target.value as "PERCENTAGE" | "FIXED_XTR" | "HYBRID")
                    }
                  >
                    <option value="PERCENTAGE">Percentage Markup (%)</option>
                    <option value="FIXED_XTR">Fixed Stars Markup (XTR)</option>
                    <option value="HYBRID">Hybrid (% + Fixed XTR)</option>
                  </Select>
                </label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Percentage (%)
                    <Input
                      className="mt-1"
                      type="number"
                      required
                      min="0"
                      max="1000"
                      step="0.5"
                      disabled={busy}
                      value={markupPct}
                      onChange={(e) => setMarkupPct(e.target.value)}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Fixed Markup (XTR)
                    <Input
                      className="mt-1"
                      type="number"
                      required
                      min="0"
                      max="100000"
                      step="1"
                      disabled={busy}
                      value={markupFixed}
                      onChange={(e) => setMarkupFixed(e.target.value)}
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Inventory Stock {editing.supplierSource === "http" ? "(Supplier-managed)" : ""}
                    <Input
                      className="mt-1"
                      type="number"
                      required={editing.supplierSource !== "http"}
                      min="0"
                      max="1000000"
                      step="1"
                      disabled={busy || editing.supplierSource === "http"}
                      value={stock}
                      onChange={(e) => setStock(e.target.value)}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Low Stock Alert
                    <Input
                      className="mt-1"
                      type="number"
                      required
                      min="0"
                      max="10000"
                      step="1"
                      disabled={busy}
                      value={threshold}
                      onChange={(e) => setThreshold(e.target.value)}
                    />
                  </label>
                </div>
                <Button type="submit" disabled={busy} className="w-full">
                  <Check aria-hidden="true" className="h-4 w-4" />
                  Save Pricing &amp; Recalculate XTR
                </Button>
              </form>
            </DialogContent>
          )}
        </Dialog>

        {/* New Category Modal */}
        <Dialog open={newCatOpen} onOpenChange={(o) => !busy && setNewCatOpen(o)}>
          <DialogContent title="Create Product Category">
            <form onSubmit={e => { e.preventDefault(); void run(() => createCategory(e)); }} className="space-y-4">
              <label className="block text-xs font-semibold text-ink-secondary">
                Category Name
                <Input
                  className="mt-1"
                  required
                  disabled={busy}
                  placeholder="Cloud Utilities"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                />
              </label>
              <label className="block text-xs font-semibold text-ink-secondary">
                Slug (lowercase-dashed)
                <Input
                  className="mt-1"
                  required
                  disabled={busy}
                  pattern="^[a-z0-9-]+$"
                  placeholder="cloud-utilities"
                  value={catSlug}
                  onChange={(e) => setCatSlug(e.target.value)}
                />
              </label>
              <Button type="submit" disabled={busy} className="w-full">
                Save Category
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </PanelStatus>
    </div>
  );
}
