import { NextResponse, type NextRequest } from "next/server";
import { listPublicProducts } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { requireMiniAppUser } from "@/lib/server-auth";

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
    page: Number(searchParams.get("page") ?? "1") || 1,
    pageSize: Number(searchParams.get("pageSize") ?? "24") || 24
  });

  return NextResponse.json({ ok: true, ...result });
}
