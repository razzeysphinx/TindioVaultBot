import { NextResponse, type NextRequest } from "next/server";
import {
  getCart,
  getEnv,
  getPendingCheckout,
  isLivePaymentsEnabled,
  listPublicCategories,
  listPublicProducts
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, requireMiniAppUser } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const prisma = getPrisma();
  const env = getEnv();

  const [settings, categories, featured, catalog, cart, livePaymentsEnabled, pendingCheckout] = await Promise.all([
    prisma.businessSetting.findUnique({ where: { id: "default" } }),
    listPublicCategories(prisma),
    listPublicProducts(prisma, { featuredOnly: true, pageSize: 6 }),
    listPublicProducts(prisma, { pageSize: 24 }),
    getCart(prisma, auth.user.id),
    isLivePaymentsEnabled(prisma),
    getPendingCheckout(prisma, auth.user.id)
  ]);

  const termsAcceptedCurrent =
    Boolean(auth.user.acceptedTermsAt) &&
    (!settings?.termsVersion || auth.user.acceptedTermsVersion === settings.termsVersion);

  return NextResponse.json({
    ok: true,
    user: {
      id: auth.user.id,
      telegramId: auth.user.telegramId,
      username: auth.user.username,
      firstName: auth.user.firstName,
      lastName: auth.user.lastName,
      acceptedTermsAt: termsAcceptedCurrent ? auth.user.acceptedTermsAt : null,
      acceptedTermsVersion: auth.user.acceptedTermsVersion
    },
    brand: {
      name: settings?.brandName ?? env.APP_BRAND_NAME,
      supportHandle: settings?.supportHandle ?? env.APP_SUPPORT_HANDLE,
      termsVersion: settings?.termsVersion ?? "2026-12-02",
      termsText: settings?.termsText ?? ""
    },
    flags: {
      livePaymentsEnabled,
      canDevSimulatePayment:
        env.NODE_ENV !== "production" &&
        !livePaymentsEnabled &&
        env.SUPPLIER_ADAPTER_MODE === "mock",
      isLiveSupplierMode: env.SUPPLIER_ADAPTER_MODE === "http",
      supplierMode: env.SUPPLIER_ADAPTER_MODE
    },
    categories,
    featuredProducts: featured.items,
    products: catalog.items,
    cart,
    pendingCheckout
  }, { headers: NO_STORE_HEADERS });
}
