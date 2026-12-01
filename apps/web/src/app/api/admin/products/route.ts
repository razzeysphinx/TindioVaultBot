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
    include: { category: true }
  });

  return NextResponse.json({ ok: true, products });
}
