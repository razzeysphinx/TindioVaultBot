import type { MiniAppProduct } from "./types";

export type CatalogSort = "featured" | "price_asc" | "price_desc" | "newest";
export interface CatalogFilters {
  category: string;
  search: string;
  inStock: boolean;
  sort: CatalogSort;
  page: number;
}
export interface CatalogPage {
  items: MiniAppProduct[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
export type CatalogFetch = <T>(url: string, init?: RequestInit, overrideInitData?: string) => Promise<T>;

export const DEFAULT_CATALOG_FILTERS: CatalogFilters = {
  category: "", search: "", inStock: false, sort: "featured", page: 1
};

export function catalogUrl(filters: CatalogFilters): string {
  const params = new URLSearchParams({ page: String(filters.page), pageSize: "24", sort: filters.sort });
  if (filters.category) params.set("category", filters.category);
  if (filters.search.trim()) params.set("search", filters.search.trim());
  if (filters.inStock) params.set("inStock", "true");
  return `/api/miniapp/products?${params.toString()}`;
}
