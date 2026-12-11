import type { Prisma, PrismaClient } from "@tindiovault/db";
import { getEnv, type AppEnv } from "../config/env.js";
import { recordAuditLog } from "./audit.service.js";

export const OWNER_PILOT_PRODUCT_ID = "ext_6b0980804dc57b73dee1f18b";
export const OWNER_PILOT_MAX_XTR = 78;
export const OWNER_PILOT_OBSERVED_COST_USD = 0.75;
const GRANT_ACTION = "OWNER_PILOT_SALE_GRANTED";

export function ownerPilotProductFilter(): Prisma.ProductWhereInput {
  return getEnv().TINDIOVAULT_OWNER_PILOT ? {
    supplierProductId: OWNER_PILOT_PRODUCT_ID, deliveryMode: "INSTANT",
    sellingPriceXtr: { gt: 0, lte: OWNER_PILOT_MAX_XTR }
  } : {};
}

export interface OwnerPilotOrder {
  telegramId: string;
  totalXtr: number;
  items: Array<{ quantity: number; supplierProductId: string; deliveryMode: string; supplierCostUsd: number }>;
}

export function ownerPilotOrderAllowed(order: OwnerPilotOrder, env: AppEnv = getEnv()): boolean {
  if (!env.TINDIOVAULT_OWNER_PILOT) return true;
  return order.telegramId === env.PILOT_OWNER_TELEGRAM_ID &&
    Date.parse(env.PILOT_EXPIRES_AT) > Date.now() &&
    Number.isSafeInteger(order.totalXtr) && order.totalXtr > 0 && order.totalXtr <= OWNER_PILOT_MAX_XTR &&
    order.items.length === 1 && order.items[0]?.quantity === 1 &&
    Number.isFinite(order.items[0].supplierCostUsd) && order.items[0].supplierCostUsd >= 0 && order.items[0].supplierCostUsd <= OWNER_PILOT_OBSERVED_COST_USD &&
    order.items[0].supplierProductId === OWNER_PILOT_PRODUCT_ID && order.items[0].deliveryMode === "INSTANT";
}

type GrantReader = Pick<PrismaClient, "auditLog"> | Prisma.TransactionClient;

export async function ownerPilotHasGrant(db: GrantReader, orderId: string): Promise<boolean> {
  if (!getEnv().TINDIOVAULT_OWNER_PILOT) return true;
  const grants = await db.auditLog.findMany({ where: { action: GRANT_ACTION }, select: { targetId: true }, take: 2 });
  return grants.length === 1 && grants[0]?.targetId === orderId;
}

export async function ownerPilotBudgetUsed(db: GrantReader): Promise<boolean> {
  return getEnv().TINDIOVAULT_OWNER_PILOT && !!await db.auditLog.findFirst({ where: { action: GRANT_ACTION }, select: { id: true } });
}

// Caller holds the customer row lock. The global transaction lock also prevents
// owner configuration changes or independent clients from granting a second sale.
// The grant is permanent for this database; expiry/owner edits do not reset it.
export async function reserveOwnerPilotSale(tx: Prisma.TransactionClient, orderId: string): Promise<boolean> {
  const env = getEnv();
  if (!env.TINDIOVAULT_OWNER_PILOT) return true;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(7840611)::text`;
  const order = await tx.order.findUnique({ where: { id: orderId }, include: { user: true, items: { include: { product: true } } } });
  if (!order || !ownerPilotOrderAllowed({ telegramId: order.user.telegramId, totalXtr: order.totalXtr, items: order.items.map(i => ({ quantity: i.quantity, supplierProductId: i.product.supplierProductId, deliveryMode: i.product.deliveryMode, supplierCostUsd: Math.max(Number(i.unitSupplierCostUsd), Number(i.product.supplierCostDecimal)) })) }, env)) return false;
  const grants = await tx.auditLog.findMany({ where: { action: GRANT_ACTION }, select: { targetId: true }, take: 2 });
  if (grants.length) return grants.length === 1 && grants[0]?.targetId === orderId;
  // Unknown earlier real money or purchase history is not a fresh pilot budget.
  if (await tx.paymentTransaction.findFirst({ where: { NOT: { telegramPaymentChargeId: { startsWith: "DEV-SIM-" } } }, select: { id: true } }) ||
      await tx.duplicatePaymentReview.findFirst({ where: { NOT: { telegramChargeId: { startsWith: "DEV-SIM-" } } }, select: { telegramChargeId: true } }) ||
      await tx.supplierOrderAttempt.findFirst({ where: { order: { items: { some: { product: { supplierSource: "http" } } } } }, select: { id: true } }) ||
      await tx.order.findFirst({ where: { id: { not: orderId }, preCheckoutApprovedAt: { not: null }, userId: order.userId }, select: { id: true } })) return false;
  await recordAuditLog(tx, { actorType: "SYSTEM", actorId: "owner-pilot", action: GRANT_ACTION, targetType: "Order", targetId: orderId, details: { maxXtr: OWNER_PILOT_MAX_XTR } });
  return true;
}
