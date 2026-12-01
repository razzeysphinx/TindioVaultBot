import type { AdminRole, PrismaClient } from "@tindiovault/db";
import { roundMoney } from "../pricing/pricing-engine.js";
import { assertPermission } from "../security/rbac.js";
import { recordAuditLog } from "./audit.service.js";

export async function requestOrderRefund(
  prisma: PrismaClient,
  params: { orderId: string; userId: string; reason: string }
) {
  const order = await prisma.order.findFirst({
    where: { id: params.orderId, userId: params.userId },
    include: {
      payments: { where: { status: "VERIFIED" }, take: 1 },
      refundRequests: { where: { status: { in: ["PENDING", "APPROVED", "PROCESSED"] } } }
    }
  });

  if (!order) {
    throw new Error("Order not found");
  }
  if (!["FULFILLED", "FAILED", "UNCERTAIN", "PAID_VERIFIED"].includes(order.status)) {
    throw new Error(`Order in status ${order.status} cannot be refunded`);
  }
  if (order.payments.length === 0) {
    throw new Error("No verified payment exists for this order");
  }
  if (order.refundRequests.length > 0) {
    throw new Error("A refund request already exists for this order");
  }

  return prisma.$transaction(async (tx) => {
    const req = await tx.refundRequest.create({
      data: {
        orderId: order.id,
        userId: params.userId,
        reason: params.reason.trim().slice(0, 500),
        status: "PENDING",
        requestedXtr: order.totalXtr,
        telegramChargeId: order.payments[0]?.telegramPaymentChargeId ?? null
      }
    });

    await tx.order.update({
      where: { id: order.id },
      data: { status: "REFUND_REQUESTED" }
    });

    await recordAuditLog(tx, {
      actorType: "BOT",
      actorId: params.userId,
      action: "REFUND_REQUESTED",
      targetType: "RefundRequest",
      targetId: req.id,
      details: { orderNumber: order.orderNumber, requestedXtr: req.requestedXtr }
    });

    return req;
  });
}

export async function processRefundRequest(
  prisma: PrismaClient,
  params: {
    refundRequestId: string;
    adminId: string;
    adminRole: AdminRole;
    approve: boolean;
    adminNote?: string;
    telegramRefundFn?: (telegramUserId: string, telegramPaymentChargeId: string) => Promise<void>;
    livePaymentsEnabled?: boolean;
  }
) {
  assertPermission(params.adminRole, "refunds:process");

  const refundReq = await prisma.refundRequest.findUnique({
    where: { id: params.refundRequestId },
    include: {
      user: true,
      order: {
        include: {
          payments: { where: { status: "VERIFIED" }, take: 1 }
        }
      }
    }
  });

  if (!refundReq) {
    throw new Error("Refund request not found");
  }
  if (refundReq.status !== "PENDING") {
    throw new Error(`Refund request already processed (${refundReq.status})`);
  }

  if (!params.approve) {
    const restoredStatus = refundReq.order.fulfilledAt
      ? "FULFILLED"
      : refundReq.order.failureReason
        ? "FAILED"
        : "PAID_VERIFIED";

    const rejected = await prisma.$transaction(async (tx) => {
      const updated = await tx.refundRequest.update({
        where: { id: refundReq.id },
        data: {
          status: "REJECTED",
          adminNote: params.adminNote ?? "Rejected by operator",
          processedByAdminId: params.adminId,
          processedAt: new Date()
        }
      });
      await tx.order.update({
        where: { id: refundReq.orderId },
        data: { status: restoredStatus }
      });
      await recordAuditLog(tx, {
        actorType: "ADMIN",
        actorId: params.adminId,
        actorRole: params.adminRole,
        action: "REFUND_REJECTED",
        targetType: "RefundRequest",
        targetId: refundReq.id,
        details: { orderNumber: refundReq.order.orderNumber }
      });
      return updated;
    });

    return rejected;
  }

  const payment = refundReq.order.payments[0];
  if (!payment) {
    throw new Error("Cannot approve refund without verified PaymentTransaction");
  }

  const isDevSimulatedCharge = payment.telegramPaymentChargeId.startsWith("DEV-SIM-");
  if (params.livePaymentsEnabled && !isDevSimulatedCharge) {
    if (!params.telegramRefundFn) {
      throw new Error("telegramRefundFn is required when live Stars refunds are enabled");
    }
    await params.telegramRefundFn(refundReq.user.telegramId, payment.telegramPaymentChargeId);
  }

  const now = new Date();
  const refundUsd = roundMoney(
    refundReq.requestedXtr * Number(refundReq.order.xtrUsdPayoutRate),
    4
  );
  const incurredCost = Number(refundReq.order.realizedSupplierCostUsd ?? 0);
  const realizedRevenueUsd = Number(
    refundReq.order.realizedRevenueUsd ?? refundReq.order.estimatedGrossUsd
  );
  const netRealizedProfit = roundMoney(realizedRevenueUsd - refundUsd - incurredCost, 4);

  return prisma.$transaction(async (tx) => {
    const updatedReq = await tx.refundRequest.update({
      where: { id: refundReq.id },
      data: {
        status: "PROCESSED",
        refundedXtr: refundReq.requestedXtr,
        adminNote: params.adminNote ?? "Refund processed",
        processedByAdminId: params.adminId,
        processedAt: now
      }
    });

    await tx.paymentTransaction.update({
      where: { id: payment.id },
      data: { status: "REFUNDED", refundedAt: now }
    });

    await tx.order.update({
      where: { id: refundReq.orderId },
      data: {
        status: "REFUNDED",
        refundedAt: now,
        requiresManualReview: false,
        realizedRevenueUsd,
        realizedRefundUsd: refundUsd,
        realizedProfitUsd: netRealizedProfit
      }
    });

    await recordAuditLog(tx, {
      actorType: "ADMIN",
      actorId: params.adminId,
      actorRole: params.adminRole,
      action: "REFUND_PROCESSED",
      targetType: "RefundRequest",
      targetId: refundReq.id,
      details: {
        orderNumber: refundReq.order.orderNumber,
        refundedXtr: refundReq.requestedXtr,
        refundUsd
      }
    });

    return updatedReq;
  });
}
