"use client";

import * as React from "react";
import { Check, Edit3, FolderPlus, ShieldCheck, ShieldOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { formatUsd, formatXtr } from "@/lib/utils";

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
  onFeedback
}: {
  canEditPricing: boolean;
  canToggleAuth: boolean;
  onFeedback: (type: "success" | "error", text: string) => void;
}) {
  const [products, setProducts] = React.useState<AdminProductRow[]>([]);
  const [categories, setCategories] = React.useState<AdminCategoryRow[]>([]);
  const [search, setSearch] = React.useState("");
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
  const [authNote, setAuthNote] = React.useState("");

  const load = React.useCallback(async () => {
    try {
      const [pRes, cRes] = await Promise.all([
        fetch(`/api/admin/products?search=${encodeURIComponent(search)}`),
        fetch("/api/admin/categories")
      ]);
      const pJson = (await pRes.json()) as { products?: AdminProductRow[] };
      const cJson = (await cRes.json()) as { categories?: AdminCategoryRow[] };
      if (pJson.products) setProducts(pJson.products);
      if (cJson.categories) setCategories(cJson.categories);
    } catch {
      onFeedback("error", "Failed to load catalog");
    }
  }, [onFeedback, search]);

  React.useEffect(() => {
    load();
  }, [load]);

  async function toggleAuthorization(p: AdminProductRow) {
    try {
      const res = await fetch(`/api/admin/products/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resaleAuthorized: !p.resaleAuthorized,
          isActive: !p.resaleAuthorized
        })
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Forbidden");
      onFeedback(
        "success",
        `${p.sku} resale authorization set to ${!p.resaleAuthorized ? "VERIFIED" : "REVOKED"}`
      );
      await load();
    } catch (err) {
      onFeedback("error", err instanceof Error ? err.message : "Update failed");
    }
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
    setAuthNote(p.authorizationNote ?? "");
  }

  async function saveProductEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    try {
      const payload: Record<string, unknown> = {
        markupType,
        markupPercentage: Number(markupPct),
        markupFixedXtr: Number(markupFixed),
        lowStockThreshold: Number(threshold),
        authorizationNote: authNote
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
    <div className="space-y-6">
      {/* Categories */}
      <Card>
        <CardHeader>
          <div>
            <h2 className="text-sm font-semibold text-ink">Category Management</h2>
            <p className="text-xs text-ink-muted">Organizes Mini App and Bot catalog groupings</p>
          </div>
          {canEditPricing && (
            <Button size="sm" variant="outline" onClick={() => setNewCatOpen(true)}>
              <FolderPlus className="h-4 w-4" />
              Add Category
            </Button>
          )}
        </CardHeader>
        <CardContent>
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
        </CardContent>
      </Card>

      {/* Products & Resale Authorization */}
      <Card>
        <CardHeader className="flex-wrap">
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Products, Pricing Markups & Resale Authorization
            </h2>
            <p className="text-xs text-ink-muted">
              Only active, non-deleted, source-matched, known-delivery products with verified resale
              authorization appear to customers.
            </p>
          </div>
          <div className="w-full sm:w-64">
            <Input
              placeholder="Filter SKU or title..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="border-b border-hairline bg-subtle font-mono uppercase text-ink-secondary">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Source / Mode</th>
                  <th className="px-4 py-3">Cost</th>
                  <th className="px-4 py-3">Markup</th>
                  <th className="px-4 py-3">Sell Price</th>
                  <th className="px-4 py-3">Stock</th>
                  <th className="px-4 py-3">Resale Auth</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {products.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-ink">{p.title}</p>
                      <p className="font-mono text-[11px] text-ink-muted">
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
                            onClick={() => toggleAuthorization(p)}
                            title="Toggle verified resale authorization"
                          >
                            {p.resaleAuthorized ? (
                              <ShieldOff className="h-3.5 w-3.5 text-danger" />
                            ) : (
                              <ShieldCheck className="h-3.5 w-3.5 text-verified" />
                            )}
                          </Button>
                        )}
                        {canToggleAuth && p.resaleAuthorized && !p.supplierDeleted && (
                          <Button size="sm" variant="outline" onClick={() => toggleActive(p)}>
                            {p.isActive ? "Hide" : "Publish"}
                          </Button>
                        )}
                        {canEditPricing && (
                          <Button size="sm" variant="outline" onClick={() => openEditModal(p)}>
                            <Edit3 className="h-3.5 w-3.5" />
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
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        {editing && (
          <DialogContent title={`Edit Pricing & Stock — ${editing.sku}`}>
            <form onSubmit={saveProductEdit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Markup Strategy
                </label>
                <Select
                  value={markupType}
                  onChange={(e) =>
                    setMarkupType(e.target.value as "PERCENTAGE" | "FIXED_XTR" | "HYBRID")
                  }
                >
                  <option value="PERCENTAGE">Percentage Markup (%)</option>
                  <option value="FIXED_XTR">Fixed Stars Markup (XTR)</option>
                  <option value="HYBRID">Hybrid (% + Fixed XTR)</option>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Percentage (%)
                  </label>
                  <Input
                    type="number"
                    step="0.5"
                    value={markupPct}
                    onChange={(e) => setMarkupPct(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Fixed Markup (XTR)
                  </label>
                  <Input
                    type="number"
                    value={markupFixed}
                    onChange={(e) => setMarkupFixed(e.target.value)}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Inventory Stock {editing.supplierSource === "http" ? "(Supplier-managed)" : ""}
                  </label>
                  <Input
                    type="number"
                    min="0"
                    disabled={editing.supplierSource === "http"}
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Low Stock Alert
                  </label>
                  <Input
                    type="number"
                    min="0"
                    value={threshold}
                    onChange={(e) => setThreshold(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Authorization Note
                </label>
                <Input value={authNote} onChange={(e) => setAuthNote(e.target.value)} />
              </div>
              <Button type="submit" className="w-full">
                <Check className="h-4 w-4" />
                Save Pricing & Recalculate XTR
              </Button>
            </form>
          </DialogContent>
        )}
      </Dialog>

      {/* New Category Modal */}
      <Dialog open={newCatOpen} onOpenChange={setNewCatOpen}>
        <DialogContent title="Create Product Category">
          <form onSubmit={createCategory} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Category Name
              </label>
              <Input
                required
                placeholder="Cloud Utilities"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Slug (lowercase-dashed)
              </label>
              <Input
                required
                pattern="^[a-z0-9-]+$"
                placeholder="cloud-utilities"
                value={catSlug}
                onChange={(e) => setCatSlug(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full">
              Save Category
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
