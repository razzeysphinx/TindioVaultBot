import { NextResponse, type NextRequest } from "next/server";
import {
  createSupplierAdapter,
  getDashboardAnalytics,
  getEnv,
  isLivePaymentsEnabled
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "dashboard:read");
  if (auth.error) return auth.error;

  const prisma = getPrisma();
  const env = getEnv();
  const adapter = createSupplierAdapter();
  const days = Number(req.nextUrl.searchParams.get("days") ?? "30") || 30;

  const [analytics, recentOrders, settings, liveReady] = await Promise.all([
    getDashboardAnalytics(prisma, { periodDays: days }),
    prisma.order.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      include: {
        user: { select: { telegramId: true, username: true, firstName: true } },
        items: true
      }
    }),
    prisma.businessSetting.findUnique({ where: { id: "default" } }),
    isLivePaymentsEnabled(prisma)
  ]);

  return NextResponse.json({
    ok: true,
    analytics,
    recentOrders,
    supplierHealth: adapter.getHealth(),
    safetyPosture: {
      livePaymentsReady: liveReady,
      livePaymentsEnabled: Boolean(env.ENABLE_LIVE_PAYMENTS && settings?.livePaymentsEnabled),
      liveSupplierPurchasesEnabled: Boolean(
        env.ENABLE_LIVE_SUPPLIER_PURCHASES && settings?.liveSupplierPurchasesEnabled
      ),
      adapterMode: env.SUPPLIER_ADAPTER_MODE,
      docsVerified: env.SUPPLIER_API_DOCS_VERIFIED,
      contractConfirmed: env.SUPPLIER_LIVE_CONTRACT_CONFIRMED,
      currency: env.SUPPLIER_CURRENCY || "UNCONFIRMED"
    }
  });
}
