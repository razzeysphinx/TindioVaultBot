"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Package, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ProductCard } from "./product-card";
import { DEFAULT_CATALOG_FILTERS, catalogUrl, type CatalogFetch, type CatalogFilters, type CatalogPage, type CatalogSort } from "./catalog-state";
import type { MiniAppCategory, MiniAppProduct } from "./types";

type Result = { key: string; status: "loading" | "ready" | "error"; data?: CatalogPage };

function useCatalogPage(apiFetch: CatalogFetch, filters: CatalogFilters) {
  const url = catalogUrl(filters);
  const [attempt, setAttempt] = React.useState(0);
  const key = `${url}#${attempt}`;
  const [result, setResult] = React.useState<Result>({ key: "", status: "loading" });

  React.useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const data = await apiFetch<CatalogPage>(url, { signal: controller.signal });
        if (!Array.isArray(data.items) || !Number.isSafeInteger(data.totalPages) || data.totalPages < 1 ||
            !Number.isSafeInteger(data.total) || data.total < 0 || !Number.isSafeInteger(data.page) ||
            data.page < 1 || !Number.isSafeInteger(data.pageSize) || data.pageSize < 1) {
          throw new Error("Invalid catalog response");
        }
        if (!controller.signal.aborted) setResult({ key, status: "ready", data });
      } catch {
        if (!controller.signal.aborted) setResult({ key, status: "error" });
      }
    }, 180);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [apiFetch, key, url]);

  // Never show previous-query results under the new query, even during debounce.
  const current: Result = result.key === key ? result : { key, status: "loading" };
  return { ...current, retry: () => setAttempt((n) => n + 1) };
}

export function CatalogScreen({ apiFetch, categories, filters, onFilters, busyAction, onSelect, onAdd }: {
  apiFetch: CatalogFetch;
  categories: MiniAppCategory[];
  filters: CatalogFilters;
  onFilters: React.Dispatch<React.SetStateAction<CatalogFilters>>;
  busyAction: string | null;
  onSelect: (product: MiniAppProduct) => void;
  onAdd: (id: string) => void;
}) {
  const result = useCatalogPage(apiFetch, filters);
  const page = result.data;
  const change = (patch: Partial<Omit<CatalogFilters, "page">>) => onFilters((old) => ({ ...old, ...patch, page: 1 }));
  const go = (next: number) => onFilters((old) => ({ ...old, page: next }));
  const clear = () => onFilters({ ...DEFAULT_CATALOG_FILTERS });

  return (
    <section aria-labelledby="catalog-heading" className="min-w-0 space-y-4">
      <div>
        <h1 id="catalog-heading" className="text-2xl font-semibold tracking-tight">Browse products</h1>
        <p className="mt-1 text-sm text-ink-secondary">Find the right product and check its delivery type before ordering.</p>
      </div>
      <div className="space-y-3 rounded-[var(--tv-radius)] border border-hairline bg-surface p-3 sm:p-4">
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-ink-muted" />
          <Input type="search" aria-label="Search products" placeholder="Search products or SKU" maxLength={200} value={filters.search} onChange={(e) => change({ search: e.target.value })} className="pl-9" />
        </div>
        <div role="group" aria-label="Product categories" className="flex flex-wrap gap-2">
          {[{ slug: "", name: "All" }, ...categories].map((category) => (
            <button key={category.slug} type="button" aria-pressed={filters.category === category.slug} onClick={() => change({ category: category.slug })}
              className={cn("min-h-[44px] max-w-full rounded-lg border px-3 py-2 text-left text-xs font-semibold [overflow-wrap:anywhere]", filters.category === category.slug ? "border-accent bg-[var(--accent-soft)] text-accent" : "border-hairline bg-surface text-ink-secondary hover:bg-subtle")}>
              {category.name}
            </button>
          ))}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-ink-secondary">
            <input type="checkbox" checked={filters.inStock} onChange={(e) => change({ inStock: e.target.checked })} className="h-5 w-5 accent-[var(--accent-primary)]" />In stock only
          </label>
          <Select aria-label="Sort products" value={filters.sort} onChange={(e) => change({ sort: e.target.value as CatalogSort })} className="w-auto max-w-full text-sm">
            <option value="featured">Featured</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
            <option value="newest">Newest</option>
          </Select>
        </div>
      </div>
      {result.status === "loading" && (
        <div role="status" aria-label="Loading products" className="grid min-w-0 gap-3 sm:grid-cols-2"><span className="sr-only">Loading products</span>{[0, 1, 2, 3].map((n) => <Skeleton key={n} className="h-40 w-full" />)}</div>
      )}
      {result.status === "error" && (
        <div role="alert" className="space-y-3 rounded-lg border border-hairline bg-surface p-4">
          <p className="text-sm font-semibold text-danger">Unable to load products.</p>
          <p className="text-sm text-ink-secondary">Check your connection and try again. Your filters are unchanged.</p>
          <Button variant="outline" onClick={result.retry}>Retry products</Button>
        </div>
      )}
      {result.status === "ready" && page && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" aria-live="polite" className="text-sm text-ink-secondary">{page.total.toLocaleString("en-US")} {page.total === 1 ? "product" : "products"}</p>
            <Button variant="ghost" size="sm" onClick={clear}>Clear filters</Button>
          </div>
          {page.page > page.totalPages ? (
            <div className="space-y-3 rounded-lg border border-hairline bg-surface p-4"><p className="text-sm">The catalog changed and this page is no longer available.</p><Button onClick={() => go(page.totalPages)}>Go to last page</Button></div>
          ) : page.items.length === 0 ? (
            <div className="space-y-3 rounded-lg border border-hairline bg-surface p-6 text-center">
              <Package aria-hidden="true" className="mx-auto h-8 w-8 text-ink-muted" />
              <p className="font-semibold">No verified products found</p>
              <p className="text-sm text-ink-secondary">Try another search or clear your filters.</p>
              <Button variant="outline" onClick={clear}>Show all products</Button>
            </div>
          ) : (
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              {page.items.map((p) => <ProductCard key={p.id} product={p} busy={busyAction !== null} onSelect={() => onSelect(p)} onAddToCart={() => onAdd(p.id)} />)}
            </div>
          )}
          {page.totalPages > 1 && page.page <= page.totalPages && (
            <nav aria-label="Catalog pagination" className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-surface p-2">
              <Button size="sm" variant="outline" disabled={page.page <= 1} onClick={() => go(page.page - 1)}><ChevronLeft aria-hidden="true" className="h-4 w-4" /> Previous</Button>
              <span className="text-xs text-ink-secondary tabular-nums">Page {page.page} of {page.totalPages}</span>
              <Button size="sm" variant="outline" disabled={page.page >= page.totalPages} onClick={() => go(page.page + 1)}>Next <ChevronRight aria-hidden="true" className="h-4 w-4" /></Button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
