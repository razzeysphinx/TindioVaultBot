import { NextResponse, type NextRequest } from "next/server";
import { getPrisma } from "@tindiovault/db";
import { requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "catalog:read");
  if (auth.error) return auth.error;

  const prisma = getPrisma();
  const search = req.nextUrl.searchParams.get("search")?.trim();
  const filterAuth = req.nextUrl.searchParams.get("resaleAuthorized");

  const products = await prisma.product.findMany({
    where: {
      ...(filterAuth === "true"
        ? { resaleAuthorized: true }
        : filterAuth === "false"
          ? { resaleAuthorized: false }
          : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              { sku: { contains: search, mode: "insensitive" } },
              { supplierProductId: { contains: search, mode: "insensitive" } }
            ]
          }
        : {})
    },
    orderBy: [{ resaleAuthorized: "desc" }, { createdAt: "desc" }],
    select: {
      id: true, sku: true, supplierProductId: true, supplierSource: true, title: true,
      supplierCostDecimal: true, supplierStock: true, supplierStockUnlimited: true,
      deliveryMode: true, supplierDeleted: true, lowStockThreshold: true, sellingPriceXtr: true,
      markupType: true, markupPercentage: true, markupFixedXtr: true, resaleAuthorized: true,
      isActive: true, isFeatured: true, authorizationNote: true,
      category: { select: { id: true, name: true, slug: true } }
    }
  });

  return NextResponse.json({ ok: true, products }, { headers: { "Cache-Control": "private, no-store" } });
}
