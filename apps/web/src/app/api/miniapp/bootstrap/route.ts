import { NextResponse, type NextRequest } from "next/server";
import {
  TermsError,
  getCart,
  getCurrentTermsState,
  getEnv,
  getPendingCheckout,
  isLivePaymentsEnabled,
  listPublicCategories,
  listPublicProducts
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, jsonError, requireMiniAppUser } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const prisma = getPrisma();
  const env = getEnv();

  let terms: Awaited<ReturnType<typeof getCurrentTermsState>>;
  try {
    terms = await getCurrentTermsState(prisma, auth.user.id);
  } catch (err) {
    if (err instanceof TermsError) {
      return jsonError(503, err.code, "Current terms are unavailable. Contact support.");
    }
    throw err;
  }

  const [settings, categories, featured, catalog, cart, livePaymentsEnabled, pendingCheckout] = await Promise.all([
    prisma.businessSetting.findUnique({ where: { id: "default" } }),
    listPublicCategories(prisma),
    listPublicProducts(prisma, { featuredOnly: true, pageSize: 6 }),
    listPublicProducts(prisma, { pageSize: 24 }),
    getCart(prisma, auth.user.id),
    isLivePaymentsEnabled(prisma),
    getPendingCheckout(prisma, auth.user.id)
  ]);

  return NextResponse.json({
    ok: true,
    user: {
      id: auth.user.id,
      telegramId: auth.user.telegramId,
      username: auth.user.username,
      firstName: auth.user.firstName,
      lastName: auth.user.lastName,
      acceptedTermsAt: terms.acceptance?.acceptedAt ?? null,
      acceptedTermsVersion: terms.acceptance ? terms.revision.version : null
    },
    brand: {
      name: settings?.brandName ?? env.APP_BRAND_NAME,
      supportHandle: settings?.supportHandle ?? env.APP_SUPPORT_HANDLE,
      termsRevisionId: terms.revision.id,
      termsVersion: terms.revision.version,
      termsText: terms.revision.text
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
