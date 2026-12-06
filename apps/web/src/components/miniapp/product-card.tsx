"use client";

import { Package, Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatXtr } from "@/lib/utils";
import type { MiniAppProduct } from "./types";

export function ProductCard({ product, busy, onSelect, onAddToCart }: {
  product: MiniAppProduct;
  busy: boolean;
  onSelect: () => void;
  onAddToCart: () => void;
}) {
  const delivery = product.deliveryMode === "MANUAL" ? "Manual" : product.deliveryMode === "INSTANT" ? "Instant" : "Unconfirmed";
  const canAdd = product.inStock && product.deliveryMode !== "UNKNOWN" && !busy;
  return (
    <article aria-label={product.title} className="flex min-w-0 flex-col justify-between gap-3 rounded-[var(--tv-radius)] border border-hairline bg-surface p-3 sm:p-4">
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-accent">
          <Package aria-hidden="true" className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words text-xs text-ink-muted">{product.category.name}</p>
          <button type="button" onClick={onSelect} className="block min-h-[44px] w-full text-left text-sm font-semibold leading-snug text-ink hover:text-accent [overflow-wrap:anywhere]">
            {product.title}
          </button>
          {product.shortDescription && <p className="line-clamp-2 text-xs leading-relaxed text-ink-secondary [overflow-wrap:anywhere]">{product.shortDescription}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge variant={product.deliveryMode === "MANUAL" ? "stars" : product.deliveryMode === "INSTANT" ? "accent" : "neutral"}>{delivery}</Badge>
            <Badge variant={product.inStock ? "neutral" : "danger"}>
              {!product.inStock ? "Out of stock" : product.stockUnlimited ? "Unlimited" : `${product.stock} left`}
            </Badge>
          </div>
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-base font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">
          <Star aria-hidden="true" className="h-4 w-4 shrink-0 text-stars" />{formatXtr(product.sellingPriceXtr)}
        </span>
        <Button size="sm" disabled={!canAdd} onClick={onAddToCart} aria-label={`Add ${product.title} to cart`}>
          {busy ? "Adding…" : "Add"}
        </Button>
      </div>
    </article>
  );
}
