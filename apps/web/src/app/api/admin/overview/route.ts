import { NextResponse, type NextRequest } from "next/server";
import { createSupplierAdapter, getDashboardAnalytics, getEnv, isLivePaymentsEnabled } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "dashboard:read");
  if (auth.error) return auth.error;
  const prisma = getPrisma();
  const env = getEnv();
  const adapter = createSupplierAdapter();
  const raw = req.nextUrl.searchParams.get("days") ?? "30";
  const parsed = /^\d+$/.test(raw) ? Number(raw) : 30;
  const days = Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(365, parsed) : 30;
  const [analytics, recentOrders, settings, liveReady] = await Promise.all([
    getDashboardAnalytics(prisma, { periodDays: days }),
    prisma.order.findMany({ orderBy: { createdAt: "desc" }, take: 8, select: {
      id: true, orderNumber: true, status: true, totalXtr: true, createdAt: true,
      user: { select: { telegramId: true, username: true, firstName: true } }
    } }),
    prisma.businessSetting.findUnique({ where: { id: "default" }, select: { livePaymentsEnabled: true, liveSupplierPurchasesEnabled: true } }),
    isLivePaymentsEnabled(prisma)
  ]);
  const health = adapter.getHealth();
  return NextResponse.json({ ok: true, analytics, recentOrders,
    supplierHealth: { ...health, lastError: null },
    safetyPosture: {
      livePaymentsReady: liveReady,
      livePaymentsEnabled: Boolean(env.ENABLE_LIVE_PAYMENTS && settings?.livePaymentsEnabled),
      liveSupplierPurchasesEnabled: Boolean(env.ENABLE_LIVE_SUPPLIER_PURCHASES && settings?.liveSupplierPurchasesEnabled),
      adapterMode: env.SUPPLIER_ADAPTER_MODE,
      docsVerified: env.SUPPLIER_API_DOCS_VERIFIED,
      contractConfirmed: env.SUPPLIER_LIVE_CONTRACT_CONFIRMED,
      currency: env.SUPPLIER_CURRENCY || "UNCONFIRMED"
    }
  }, { headers: { "Cache-Control": "private, no-store" } });
}
