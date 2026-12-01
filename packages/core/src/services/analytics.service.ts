import type { Prisma, PrismaClient, ReportPeriodType } from "@tindiovault/db";
import { calculateProfitabilitySummary, roundMoney } from "../pricing/pricing-engine.js";

export async function getDashboardAnalytics(
  prisma: PrismaClient,
  params: { periodDays?: number } = {}
) {
  const periodDays = Math.min(365, Math.max(1, params.periodDays ?? 30));
  const since = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);

  const [settings, orders, pendingRefundsCount, openTicketsCount, reviewOrdersCount, lowStockCount, latestSync, topOrderItems] =
    await Promise.all([
      prisma.businessSetting.findUnique({ where: { id: "default" } }),
      prisma.order.findMany({
        where: { createdAt: { gte: since } },
        orderBy: { createdAt: "asc" }
      }),
      prisma.refundRequest.count({ where: { status: "PENDING" } }),
      prisma.supportTicket.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
      prisma.order.count({ where: { requiresManualReview: true } }),
      prisma.product.count({
        where: { isActive: true, resaleAuthorized: true, supplierStock: { lte: 5 } }
      }),
      prisma.supplierSyncLog.findFirst({ orderBy: { startedAt: "desc" } }),
      prisma.orderItem.groupBy({
        by: ["productId", "productTitleSnapshot", "skuSnapshot"],
        where: {
          order: {
            createdAt: { gte: since },
            status: { in: ["FULFILLED", "PAID_VERIFIED", "FULFILLMENT_QUEUED"] }
          }
        },
        _sum: { quantity: true, lineTotalXtr: true },
        orderBy: { _sum: { lineTotalXtr: "desc" } },
        take: 5
      })
    ]);

  const monthlyHostingCostUsd = Number(settings?.monthlyHostingCostUsd ?? 25);
  const summary = calculateProfitabilitySummary({
    orders: orders.map((o) => ({
      status: o.status,
      totalXtr: o.totalXtr,
      xtrUsdPayoutRate: Number(o.xtrUsdPayoutRate),
      estimatedGrossUsd: Number(o.estimatedGrossUsd),
      estimatedSupplierCostUsd: Number(o.estimatedSupplierCostUsd),
      estimatedProfitUsd: Number(o.estimatedProfitUsd),
      realizedRevenueUsd: o.realizedRevenueUsd !== null ? Number(o.realizedRevenueUsd) : null,
      realizedSupplierCostUsd:
        o.realizedSupplierCostUsd !== null ? Number(o.realizedSupplierCostUsd) : null,
      realizedRefundUsd: o.realizedRefundUsd !== null ? Number(o.realizedRefundUsd) : null,
      realizedProfitUsd: o.realizedProfitUsd !== null ? Number(o.realizedProfitUsd) : null
    })),
    periodDays,
    monthlyHostingCostUsd
  });

  // Group daily series for chart rendering
  const byDay = new Map<
    string,
    { date: string; grossXtr: number; realizedProfitUsd: number; orders: number }
  >();
  for (const order of orders) {
    if (order.status === "AWAITING_PAYMENT" || order.status === "EXPIRED") continue;
    const date = order.createdAt.toISOString().slice(0, 10);
    const current = byDay.get(date) ?? { date, grossXtr: 0, realizedProfitUsd: 0, orders: 0 };
    current.grossXtr += order.totalXtr;
    current.orders += 1;
    if (order.realizedProfitUsd !== null) {
      current.realizedProfitUsd = roundMoney(
        current.realizedProfitUsd + Number(order.realizedProfitUsd),
        4
      );
    }
    byDay.set(date, current);
  }

  return {
    periodDays,
    summary,
    alerts: {
      pendingRefundsCount,
      openTicketsCount,
      reviewOrdersCount,
      lowStockCount
    },
    latestSync: latestSync
      ? {
          id: latestSync.id,
          adapterMode: latestSync.adapterMode,
          status: latestSync.status,
          productsSynced: latestSync.productsSynced,
          supplierBalanceUsd:
            latestSync.supplierBalanceUsd !== null ? Number(latestSync.supplierBalanceUsd) : null,
          finishedAt: latestSync.finishedAt
        }
      : null,
    dailySeries: Array.from(byDay.values()),
    topProducts: topOrderItems.map((t) => ({
      productId: t.productId,
      title: t.productTitleSnapshot,
      sku: t.skuSnapshot,
      unitsSold: t._sum.quantity ?? 0,
      revenueXtr: t._sum.lineTotalXtr ?? 0
    }))
  };
}

export async function generateBusinessReport(
  prisma: PrismaClient,
  params: { periodType: ReportPeriodType; periodDays: number }
) {
  const analytics = await getDashboardAnalytics(prisma, { periodDays: params.periodDays });
  const now = new Date();
  const start = new Date(now.getTime() - params.periodDays * 24 * 60 * 60 * 1000);

  return prisma.businessReport.create({
    data: {
      periodType: params.periodType,
      periodStart: start,
      periodEnd: now,
      ordersCount: analytics.summary.ordersCount,
      fulfilledCount: analytics.summary.fulfilledCount,
      failedCount: analytics.summary.failedCount,
      refundedCount: analytics.summary.refundedCount,
      grossXtr: analytics.summary.grossXtr,
      estimatedProfitUsd: analytics.summary.estimatedProfitUsd,
      realizedProfitUsd: analytics.summary.realizedProfitUsd,
      hostingAllocationUsd: analytics.summary.hostingAllocationUsd,
      summaryJson: analytics as unknown as Prisma.InputJsonValue
    }
  });
}
