import type { MarkupType } from "@tindiovault/db";

export interface PriceCalculationInput {
  supplierCostDecimal: number;
  supplierFxToUsd: number;
  xtrUsdPayoutRate: number;
  markupType: MarkupType;
  markupPercentage: number;
  markupFixedXtr: number;
  minProfitMarginPct: number;
  currentSellingPriceXtr?: number;
  maxAutoPriceSwingPct?: number;
  respectPriceSwingGuard?: boolean;
}

export interface PriceCalculationResult {
  sellingPriceXtr: number;
  supplierCostUsd: number;
  estimatedGrossUsd: number;
  estimatedProfitUsd: number;
  estimatedMarginPct: number;
  swingCapped: boolean;
  belowMinMarginWarning: boolean;
}

export function roundMoney(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function calculateSellingPriceXtr(input: PriceCalculationInput): PriceCalculationResult {
  const supplierCostUsd = roundMoney(input.supplierCostDecimal * input.supplierFxToUsd, 4);
  const baseXtrAtCost = supplierCostUsd / input.xtrUsdPayoutRate;

  let rawTargetXtr: number;
  switch (input.markupType) {
    case "PERCENTAGE":
      rawTargetXtr = baseXtrAtCost * (1 + input.markupPercentage / 100);
      break;
    case "FIXED_XTR":
      rawTargetXtr = baseXtrAtCost + input.markupFixedXtr;
      break;
    case "HYBRID":
      rawTargetXtr =
        baseXtrAtCost * (1 + input.markupPercentage / 100) + input.markupFixedXtr;
      break;
  }

  let sellingPriceXtr = Math.max(1, Math.ceil(roundMoney(rawTargetXtr, 6)));

  // Ensure minimum profit margin floor above supplier cost
  const minPriceForFloor = Math.ceil(
    roundMoney((supplierCostUsd * (1 + input.minProfitMarginPct / 100)) / input.xtrUsdPayoutRate, 6)
  );
  if (sellingPriceXtr < minPriceForFloor) {
    sellingPriceXtr = Math.max(1, minPriceForFloor);
  }

  let swingCapped = false;
  if (
    input.respectPriceSwingGuard &&
    input.currentSellingPriceXtr &&
    input.currentSellingPriceXtr > 0 &&
    input.maxAutoPriceSwingPct &&
    input.maxAutoPriceSwingPct > 0
  ) {
    const maxDelta = input.currentSellingPriceXtr * (input.maxAutoPriceSwingPct / 100);
    const upperBound = Math.ceil(input.currentSellingPriceXtr + maxDelta);
    const lowerBound = Math.max(1, Math.floor(input.currentSellingPriceXtr - maxDelta));

    if (sellingPriceXtr > upperBound) {
      sellingPriceXtr = upperBound;
      swingCapped = true;
    } else if (sellingPriceXtr < lowerBound) {
      sellingPriceXtr = lowerBound;
      swingCapped = true;
    }
  }

  const estimatedGrossUsd = roundMoney(sellingPriceXtr * input.xtrUsdPayoutRate, 4);
  const estimatedProfitUsd = roundMoney(estimatedGrossUsd - supplierCostUsd, 4);
  const estimatedMarginPct =
    estimatedGrossUsd > 0 ? roundMoney((estimatedProfitUsd / estimatedGrossUsd) * 100, 2) : 0;

  return {
    sellingPriceXtr,
    supplierCostUsd,
    estimatedGrossUsd,
    estimatedProfitUsd,
    estimatedMarginPct,
    swingCapped,
    belowMinMarginWarning: estimatedMarginPct < input.minProfitMarginPct
  };
}

export interface OrderProfitSnapshot {
  status: string;
  totalXtr: number;
  xtrUsdPayoutRate: number;
  estimatedGrossUsd: number;
  estimatedSupplierCostUsd: number;
  estimatedProfitUsd: number;
  realizedRevenueUsd: number | null;
  realizedSupplierCostUsd: number | null;
  realizedRefundUsd: number | null;
  realizedProfitUsd: number | null;
}

export interface ProfitabilitySummary {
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
}

export function calculateProfitabilitySummary(params: {
  orders: OrderProfitSnapshot[];
  periodDays: number;
  monthlyHostingCostUsd: number;
}): ProfitabilitySummary {
  const { orders, periodDays, monthlyHostingCostUsd } = params;
  const hostingAllocationUsd = roundMoney((monthlyHostingCostUsd * Math.max(1, periodDays)) / 30, 4);

  let paidOrdersCount = 0;
  let fulfilledCount = 0;
  let failedCount = 0;
  let uncertainCount = 0;
  let refundedCount = 0;
  let grossXtr = 0;
  let refundedXtr = 0;
  let grossPayoutUsd = 0;
  let supplierCostUsd = 0;
  let refundImpactUsd = 0;
  let estimatedProfitUsd = 0;
  let realizedProfitBeforeHostingUsd = 0;

  for (const order of orders) {
    if (order.status === "AWAITING_PAYMENT" || order.status === "EXPIRED") {
      continue;
    }

    paidOrdersCount += 1;
    grossXtr += order.totalXtr;
    const payout = order.realizedRevenueUsd ?? order.estimatedGrossUsd;
    grossPayoutUsd += payout;

    if (order.status === "FULFILLED") {
      fulfilledCount += 1;
      const cost = order.realizedSupplierCostUsd ?? order.estimatedSupplierCostUsd;
      supplierCostUsd += cost;
      const profit = order.realizedProfitUsd ?? roundMoney(payout - cost, 4);
      estimatedProfitUsd += order.estimatedProfitUsd;
      realizedProfitBeforeHostingUsd += profit;
    } else if (order.status === "FAILED") {
      failedCount += 1;
      estimatedProfitUsd += order.estimatedProfitUsd;
    } else if (order.status === "UNCERTAIN") {
      uncertainCount += 1;
      estimatedProfitUsd += order.estimatedProfitUsd;
    } else if (order.status === "REFUNDED") {
      refundedCount += 1;
      refundedXtr += order.totalXtr;
      const refundLoss = order.realizedRefundUsd ?? payout;
      const incurredSupplierCost = order.realizedSupplierCostUsd ?? 0;
      refundImpactUsd += refundLoss;
      supplierCostUsd += incurredSupplierCost;
      // Refunded revenue nets to 0 minus any unrecoverable supplier cost
      realizedProfitBeforeHostingUsd += roundMoney(payout - refundLoss - incurredSupplierCost, 4);
    } else {
      // PAID_VERIFIED, FULFILLMENT_QUEUED, SUPPLIER_PROCESSING, REFUND_REQUESTED
      estimatedProfitUsd += order.estimatedProfitUsd;
    }
  }

  const realizedProfitUsd = roundMoney(realizedProfitBeforeHostingUsd - hostingAllocationUsd, 4);
  const netRevenueAfterRefunds = roundMoney(grossPayoutUsd - refundImpactUsd, 4);
  const netMarginPct =
    netRevenueAfterRefunds > 0
      ? roundMoney((realizedProfitUsd / netRevenueAfterRefunds) * 100, 2)
      : 0;

  return {
    ordersCount: orders.length,
    paidOrdersCount,
    fulfilledCount,
    failedCount,
    uncertainCount,
    refundedCount,
    grossXtr,
    refundedXtr,
    grossPayoutUsd: roundMoney(grossPayoutUsd, 4),
    supplierCostUsd: roundMoney(supplierCostUsd, 4),
    refundImpactUsd: roundMoney(refundImpactUsd, 4),
    hostingAllocationUsd,
    estimatedProfitUsd: roundMoney(estimatedProfitUsd - hostingAllocationUsd, 4),
    realizedProfitUsd,
    netMarginPct
  };
}
