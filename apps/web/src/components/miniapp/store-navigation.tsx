"use client";
import { Home, Package, ShoppingCart, Receipt, LifeBuoy } from "lucide-react";
import { cn } from "@/lib/utils";

export type MiniTab = "home" | "catalog" | "cart" | "orders" | "support";
const tabs = [
  { id: "home", label: "Home", icon: Home },
  { id: "catalog", label: "Catalog", icon: Package },
  { id: "cart", label: "Cart", icon: ShoppingCart },
  { id: "orders", label: "Orders", icon: Receipt },
  { id: "support", label: "Support", icon: LifeBuoy }
] as const;

export function StoreNavigation({ tab, quantity, onNavigate }: {
  tab: MiniTab; quantity: number; onNavigate: (tab: MiniTab) => void;
}) {
  return (
    <nav aria-label="Storefront navigation" className="tv-store-nav fixed bottom-0 left-0 right-0 z-30 border-t border-hairline bg-surface">
      <div className="mx-auto grid max-w-2xl grid-cols-5">
        {tabs.map(({ id, label, icon: Icon }) => {
          const name = id === "cart" && quantity > 0 ? `Cart (${quantity})` : label;
          const active = tab === id;
          return (
            <button key={id} type="button" onClick={() => onNavigate(id)}
              aria-current={active ? "page" : undefined} aria-label={name}
              className={cn("relative flex min-h-[56px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-semibold transition-colors", active ? "text-accent" : "text-ink-muted hover:text-ink")}>
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span className="max-w-full truncate">{label}</span>
              {id === "cart" && quantity > 0 && <span aria-hidden="true" className="absolute right-1 top-1 rounded-full bg-[var(--accent-primary)] px-1 text-[10px] font-semibold text-[var(--accent-text)] tabular-nums">{quantity > 99 ? "99+" : quantity}</span>}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
