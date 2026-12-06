"use client";
import { ArrowRight, Package, Receipt, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProductCard } from "./product-card";
import type { MiniAppBootstrap, MiniAppProduct } from "./types";

export function StoreHome({ bootstrap, busyAction, ordersCount, onBrowse, onOrders, onSelect, onAdd }: {
  bootstrap: MiniAppBootstrap;
  busyAction: string | null;
  ordersCount: number | null;
  onBrowse: (category?: string) => void;
  onOrders: () => void;
  onSelect: (product: MiniAppProduct) => void;
  onAdd: (id: string) => void;
}) {
  return (
    <div className="min-w-0 space-y-6">
      <section className="space-y-4 border-b border-hairline pb-5">
        <p className="text-xs font-semibold text-accent">Your digital marketplace</p>
        <h1 className="text-2xl font-semibold leading-tight tracking-tight">Authorized Digital Keys &amp; Vouchers</h1>
        <p className="text-sm leading-relaxed text-ink-secondary">Find digital products, compare delivery options and keep your purchases in one place.</p>
        <Button variant="outline" className="w-full justify-start text-ink-secondary" onClick={() => onBrowse()}><Search aria-hidden="true" className="h-5 w-5" /> Search the catalog</Button>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => onBrowse()}>Browse Catalog <ArrowRight aria-hidden="true" className="h-4 w-4" /></Button>
          <Button variant="ghost" onClick={onOrders}><Receipt aria-hidden="true" className="h-4 w-4" /> My Orders{ordersCount === null ? "" : ` (${ordersCount})`}</Button>
        </div>
        <p className="flex items-start gap-2 text-xs text-ink-secondary"><Star aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-stars" /> Purchases use Telegram Stars when checkout is available. Manual delivery may take additional processing time.</p>
      </section>
      <section aria-labelledby="home-categories" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="home-categories" className="text-lg font-semibold tracking-tight">Categories</h2><Button variant="ghost" size="sm" onClick={() => onBrowse()}>View all</Button></div>
        {bootstrap.categories.length === 0 ? <p className="text-sm text-ink-secondary">No categories are available yet.</p> : (
          <div className="grid min-w-0 grid-cols-2 gap-2">
            {bootstrap.categories.map((category) => (
              <button key={category.id} type="button" onClick={() => onBrowse(category.slug)} className="flex min-h-[64px] min-w-0 items-start gap-2 rounded-lg border border-hairline bg-surface p-3 text-left hover:bg-subtle">
                <Package aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <span className="min-w-0"><span className="block text-sm font-semibold [overflow-wrap:anywhere]">{category.name}</span><span className="mt-1 block text-xs text-ink-muted tabular-nums">{category.productCount} products</span></span>
              </button>
            ))}
          </div>
        )}
      </section>
      <section aria-labelledby="home-featured" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="home-featured" className="text-lg font-semibold tracking-tight">Featured products</h2><Button variant="ghost" size="sm" onClick={() => onBrowse()}>Browse all</Button></div>
        {bootstrap.featuredProducts.length === 0 ? (
          <div className="space-y-2 rounded-lg border border-hairline bg-surface p-4"><p className="text-sm text-ink-secondary">No featured products right now.</p><Button variant="outline" onClick={() => onBrowse()}>Explore catalog</Button></div>
        ) : (
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {bootstrap.featuredProducts.map((p) => <ProductCard key={p.id} product={p} busy={busyAction !== null} onSelect={() => onSelect(p)} onAddToCart={() => onAdd(p.id)} />)}
          </div>
        )}
      </section>
    </div>
  );
}
