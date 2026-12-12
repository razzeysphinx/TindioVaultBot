import { Prisma } from "@tindiovault/db";
import { getEnv } from "../config/env.js";

type FundedOrder = {
  estimatedSupplierCostUsd: Prisma.Decimal;
  realizedSupplierCostUsd: Prisma.Decimal | null;
  items: Array<{ quantity: number; unitSupplierCostUsd: Prisma.Decimal; product: { supplierCostDecimal: Prisma.Decimal } }>;
};

function committedCost(order: FundedOrder): Prisma.Decimal {
  const amounts = [order.estimatedSupplierCostUsd, order.realizedSupplierCostUsd ?? new Prisma.Decimal(0),
    order.items.reduce((sum, item) => sum.add(Prisma.Decimal.max(item.unitSupplierCostUsd, item.product.supplierCostDecimal).mul(item.quantity)), new Prisma.Decimal(0))];
  if (amounts.some(amount => !amount.isFinite() || amount.isNegative())) throw new Error("Invalid supplier funding cost");
  return Prisma.Decimal.max(...amounts);
}

// The caller must persist preCheckoutApprovedAt in this same transaction. The
// existing settings row provides a cross-process lock without a schema change.
export async function hasSupplierFunding(tx: Prisma.TransactionClient, orderId: string): Promise<boolean> {
  const env = getEnv();
  if (env.SUPPLIER_ADAPTER_MODE !== "http") return true;
  const lock = await tx.$queryRaw<Array<{ id: string; livePaymentsEnabled: boolean; liveSupplierPurchasesEnabled: boolean; supplierFxToUsd: Prisma.Decimal }>>`SELECT "id", "livePaymentsEnabled", "liveSupplierPurchasesEnabled", "supplierFxToUsd" FROM "BusinessSetting" WHERE "id" = 'default' FOR UPDATE`;
  if (lock.length !== 1 || !lock[0]?.livePaymentsEnabled || !lock[0].liveSupplierPurchasesEnabled || Number(lock[0].supplierFxToUsd) !== 1) return false;
  const sync = await tx.supplierSyncLog.findFirst({ where: { adapterMode: "http", status: { in: ["SUCCEEDED", "FAILED"] } }, orderBy: { startedAt: "desc" } });
  if (sync?.status !== "SUCCEEDED" || !sync.finishedAt || !sync.supplierBalanceUsd ||
      Date.now() - sync.finishedAt.getTime() > env.SUPPLIER_MAX_CATALOG_AGE_SECONDS * 1000 ||
      sync.startedAt.getTime() > Date.now() + 5000 || !sync.supplierBalanceUsd.isFinite() || sync.supplierBalanceUsd.isNegative()) return false;
  const include = { items: { include: { product: true } } } as const;
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include });
  const commitments = await tx.order.findMany({
    where: {
      id: { not: orderId }, items: { some: { product: { supplierSource: "http" } } },
      AND: [
        { OR: [{ preCheckoutApprovedAt: { not: null } }, { paidAt: { not: null } }, { supplierAttempts: { some: {} } }] },
        { OR: [{ fulfilledAt: null }, { fulfilledAt: { gte: sync.startedAt } }, { paidAt: { gte: sync.startedAt } }, { supplierAttempts: { some: { createdAt: { gte: sync.startedAt } } } }] }
      ]
    }, include
  });
  // Unpaid approvals and uncertain/manual orders remain committed even after
  // expiry or a new sync. Fulfilled costs leave this sum only once a later
  // balance snapshot can already include their debit. Never release on timeout.
  const reserved = commitments.reduce((sum, pending) => sum.add(committedCost(pending)), new Prisma.Decimal(0));
  for (const item of order.items) {
    if (item.product.supplierStockUnlimited) continue;
    const reservedUnits = commitments.reduce((sum, pending) => sum + pending.items
      .filter(line => line.productId === item.productId).reduce((units, line) => units + line.quantity, 0), 0);
    if (reservedUnits + item.quantity > item.product.supplierStock) return false;
  }
  return reserved.add(committedCost(order)).lte(sync.supplierBalanceUsd);
}
