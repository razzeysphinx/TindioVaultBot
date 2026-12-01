import { NextResponse, type NextRequest } from "next/server";
import {
  getCart,
  getEnv,
  isLivePaymentsEnabled,
  listPublicCategories,
  listPublicProducts
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { requireMiniAppUser } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const prisma = getPrisma();
  const env = getEnv();

  const [settings, categories, featured, catalog, cart, livePaymentsEnabled] = await Promise.all([
    prisma.businessSetting.findUnique({ where: { id: "default" } }),
    listPublicCategories(prisma),
    listPublicProducts(prisma, { featuredOnly: true, pageSize: 6 }),
    listPublicProducts(prisma, { pageSize: 24 }),
    getCart(prisma, auth.user.id),
    isLivePaymentsEnabled(prisma)
  ]);

  return NextResponse.json({
    ok: true,
    user: {
      id: auth.user.id,
      telegramId: auth.user.telegramId,
      username: auth.user.username,
      firstName: auth.user.firstName,
      lastName: auth.user.lastName,
      acceptedTermsAt: auth.user.acceptedTermsAt
    },
    brand: {
      name: settings?.brandName ?? env.APP_BRAND_NAME,
      supportHandle: settings?.supportHandle ?? env.APP_SUPPORT_HANDLE,
      termsVersion: settings?.termsVersion ?? "2026-12-01",
      termsText: settings?.termsText ?? ""
    },
    flags: {
      livePaymentsEnabled,
      canDevSimulatePayment: env.NODE_ENV !== "production" && !livePaymentsEnabled,
      supplierMode: env.SUPPLIER_ADAPTER_MODE
    },
    categories,
    featuredProducts: featured.items,
    products: catalog.items,
    cart
  });
}
