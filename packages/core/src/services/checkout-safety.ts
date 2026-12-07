import type { Prisma, PrismaClient } from "@tindiovault/db";
import { recordAuditLog } from "./audit.service.js";

export async function lockCheckoutCustomer(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  return rows.length === 1;
}

export function pendingCheckoutWhere(userId: string, now = new Date()): Prisma.OrderWhereInput {
  return {
    userId,
    status: "AWAITING_PAYMENT",
    OR: [
      { preCheckoutApprovedAt: { not: null } },
      { expiresAt: null },
      { expiresAt: { gt: now } }
    ]
  };
}

export async function getPendingCheckout(prisma: PrismaClient, userId: string) {
  const rows = await prisma.order.findMany({
    where: pendingCheckoutWhere(userId),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 2,
    select: {
      id: true,
      orderNumber: true,
      totalXtr: true,
      expiresAt: true,
      preCheckoutApprovedAt: true,
      termsAcceptanceId: true,
      acceptedTermsVersion: true,
      items: {
        select: {
          productId: true,
          quantity: true,
          productTitleSnapshot: true,
          lineTotalXtr: true
        }
      }
    }
  });
  const order = rows[0];
  if (!order) return null;
  const settings = await prisma.businessSetting.findUnique({
    where: { id: "default" },
    select: { termsVersion: true, termsText: true }
  });
  const acceptance = order.termsAcceptanceId
    ? await prisma.termsAcceptance.findUnique({
        where: { id: order.termsAcceptanceId },
        include: { revision: true }
      })
    : null;
  const termsOutdated =
    !settings ||
    !settings.termsText.trim() ||
    !acceptance ||
    acceptance.userId !== userId ||
    acceptance.revision.version !== settings.termsVersion ||
    acceptance.revision.text !== settings.termsText ||
    order.acceptedTermsVersion !== settings.termsVersion;
  const paymentPending = Boolean(order.preCheckoutApprovedAt);
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    totalXtr: order.totalXtr,
    expiresAt: order.expiresAt,
    paymentPending,
    termsOutdated,
    multiple: rows.length > 1,
    canResume: !paymentPending && rows.length === 1,
    items: order.items
  };
}

// Only an unapproved invoice can be abandoned. This is NOT a refund or cancelled charge.
export async function abandonUnapprovedCheckout(prisma: PrismaClient, userId: string, orderId: string) {
  return prisma.$transaction(async (tx) => {
    if (!(await lockCheckoutCustomer(tx, userId))) return "NOT_FOUND" as const;
    const order = await tx.order.findFirst({
      where: { id: orderId, userId },
      select: { id: true, status: true, preCheckoutApprovedAt: true, paidAt: true }
    });
    if (!order) return "NOT_FOUND" as const;
    if (order.paidAt || order.preCheckoutApprovedAt || order.status !== "AWAITING_PAYMENT") {
      return "LOCKED" as const;
    }
    const changed = await tx.order.updateMany({
      where: {
        id: orderId,
        userId,
        status: "AWAITING_PAYMENT",
        preCheckoutApprovedAt: null,
        paidAt: null
      },
      data: { status: "EXPIRED", expiresAt: new Date() }
    });
    if (changed.count !== 1) return "LOCKED" as const;
    await recordAuditLog(tx, {
      actorType: "SYSTEM",
      actorId: userId,
      action: "CHECKOUT_ABANDONED_UNAPPROVED",
      targetType: "Order",
      targetId: orderId,
      details: {}
    });
    return "ABANDONED" as const;
  });
}
