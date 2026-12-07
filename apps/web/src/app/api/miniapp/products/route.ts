import { NextResponse, type NextRequest } from "next/server";
import { listPublicProducts } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, requireMiniAppUser } from "@/lib/server-auth";

function boundedPositiveInt(raw: string | null, fallback: number, max: number): number {
  if (raw === null || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

export async function GET(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const { searchParams } = req.nextUrl;
  const sortRaw = searchParams.get("sort");
  const sort =
    sortRaw === "price_asc" || sortRaw === "price_desc" || sortRaw === "newest"
      ? sortRaw
      : "featured";

  const result = await listPublicProducts(getPrisma(), {
    categorySlug: searchParams.get("category") ?? undefined,
    search: searchParams.get("search") ?? undefined,
    inStockOnly: searchParams.get("inStock") === "true",
    sort,
    page: boundedPositiveInt(searchParams.get("page"), 1, 10000),
    pageSize: boundedPositiveInt(searchParams.get("pageSize"), 24, 50)
  });

  return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE_HEADERS });
}
