export interface AdminIdentity {
  id: string;
  email: string;
  name: string;
  role: string;
  permissions: string[];
}

export interface AdminOverviewData {
  analytics: {
    periodDays: number;
    summary: {
      ordersCount: number;
      paidOrdersCount: number;
      fulfilledCount: number;
      failedCount: number;
      uncertainCount: number;
      refundedCount: number;
      grossXtr: number;
      refundedXtr: number;
      grossPayoutUsd: number;
      supplierCostUsd: number;
      refundImpactUsd: number;
      hostingAllocationUsd: number;
      estimatedProfitUsd: number;
      realizedProfitUsd: number;
      netMarginPct: number;
    };
    alerts: {
      pendingRefundsCount: number;
      openTicketsCount: number;
      reviewOrdersCount: number;
      lowStockCount: number;
    };
    dailySeries: Array<{
      date: string;
      grossXtr: number;
      realizedProfitUsd: number;
      orders: number;
    }>;
    topProducts: Array<{
      productId: string;
      title: string;
      sku: string;
      unitsSold: number;
      revenueXtr: number;
    }>;
  };
  recentOrders: Array<{
    id: string;
    orderNumber: string;
    status: string;
    totalXtr: number;
    createdAt: string;
    user: { telegramId: string; username: string | null; firstName: string | null };
  }>;
  supplierHealth: {
    mode: string;
    configured: boolean;
    docsVerified: boolean;
    livePurchasesEnabled: boolean;
    circuitState: string;
    consecutiveFailures: number;
    lastError: string | null;
  };
  safetyPosture: {
    livePaymentsEnabled: boolean;
    liveSupplierPurchasesEnabled: boolean;
    adapterMode: string;
    docsVerified: boolean;
  };
}
