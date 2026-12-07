import type { AdminRole, PrismaClient } from "@tindiovault/db";
import { roundMoney } from "../pricing/pricing-engine.js";
import { assertPermission } from "../security/rbac.js";
import { redactString } from "../security/redact.js";
import { recordAuditLog } from "./audit.service.js";

export async function requestOrderRefund(
  prisma: PrismaClient,
  params: { orderId: string; userId: string; reason: string }
) {
  const order = await prisma.order.findFirst({
    where: { id: params.orderId, userId: params.userId },
    include: {
      payments: { where: { status: "VERIFIED" }, take: 1 },
      refundRequests: {
        where: { status: { in: ["PENDING", "PROCESSING", "APPROVED", "PROCESSED", "UNCERTAIN"] } }
      }
    }
  });

  if (!order) {
    throw new Error("Order not found");
  }
  if (
    !["FULFILLED", "FAILED", "UNCERTAIN", "PAID_VERIFIED", "SUPPLIER_PROCESSING"].includes(
      order.status
    )
  ) {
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
        telegramChargeId: order.payments[0]?.telegramPaymentChargeId ?? null,
        idempotencyKey: `ref_${order.id}_${order.payments[0]?.telegramPaymentChargeId ?? "none"}`
      }
    });

    // Do NOT overwrite UNCERTAIN or SUPPLIER_PROCESSING so supplier reconciliation continues uninterrupted
    if (!["UNCERTAIN", "SUPPLIER_PROCESSING"].includes(order.status)) {
      await tx.order.update({
        where: { id: order.id },
        data: { status: "REFUND_REQUESTED" }
      });
    }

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
    allowPartialMultiItemOverride?: boolean;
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
          items: true,
          payments: { where: { status: "VERIFIED" }, take: 1 }
        }
      }
    }
  });

  if (!refundReq) {
    throw new Error("Refund request not found");
  }
  if (refundReq.status !== "PENDING") {
    throw new Error(`Refund request is in state ${refundReq.status} and cannot be re-run automatically`);
  }

  if (!params.approve) {
    const restoredStatus = refundReq.order.fulfilledAt
      ? "FULFILLED"
      : refundReq.order.failureReason
        ? "FAILED"
        : ["UNCERTAIN", "SUPPLIER_PROCESSING"].includes(refundReq.order.status)
          ? refundReq.order.status
          : "PAID_VERIFIED";

    return prisma.$transaction(async (tx) => {
      const cas = await tx.refundRequest.updateMany({
        where: { id: refundReq.id, status: "PENDING" },
        data: {
          status: "REJECTED",
          adminNote: params.adminNote ?? "Rejected by operator",
          processedByAdminId: params.adminId,
          processedAt: new Date()
        }
      });
      if (cas.count === 0) {
        throw new Error("Refund request was modified concurrently");
      }
      if (refundReq.order.status === "REFUND_REQUESTED") {
        await tx.order.update({
          where: { id: refundReq.orderId },
          data: { status: restoredStatus }
        });
      }
      await recordAuditLog(tx, {
        actorType: "ADMIN",
        actorId: params.adminId,
        actorRole: params.adminRole,
        action: "REFUND_REJECTED",
        targetType: "RefundRequest",
        targetId: refundReq.id,
        details: { orderNumber: refundReq.order.orderNumber }
      });
      return tx.refundRequest.findUniqueOrThrow({ where: { id: refundReq.id } });
    });
  }

  // Block automatic refund while supplier outcome is still pending/uncertain
  if (["UNCERTAIN", "SUPPLIER_PROCESSING"].includes(refundReq.order.status)) {
    throw new Error(
      `Cannot approve refund while order is in ${refundReq.order.status}; reconcile supplier order first`
    );
  }

  if (
    refundReq.order.items.length > 1 &&
    !params.allowPartialMultiItemOverride
  ) {
    throw new Error(
      "Multi-item historical orders require explicit manual review override before full Stars refund"
    );
  }

  const payment = refundReq.order.payments[0];
  if (!payment) {
    throw new Error("Cannot approve refund without verified PaymentTransaction");
  }

  const isDevSimulatedCharge = payment.telegramPaymentChargeId.startsWith("DEV-SIM-");
  if (!isDevSimulatedCharge && (!params.livePaymentsEnabled || !params.telegramRefundFn)) {
    throw new Error(
      "Real Telegram refund capability is unavailable. No refund was processed; verify configuration before proceeding."
    );
  }

  const claim = await prisma.refundRequest.updateMany({
    where: { id: refundReq.id, status: "PENDING" },
    data: {
      status: "PROCESSING",
      attemptCount: { increment: 1 },
      processedByAdminId: params.adminId,
      telegramChargeId: payment.telegramPaymentChargeId
    }
  });
  if (claim.count === 0) {
    throw new Error("Refund request already claimed by another operator");
  }

  const shouldCallTelegramRefund = !isDevSimulatedCharge && Boolean(params.livePaymentsEnabled);

  if (shouldCallTelegramRefund) {
    if (!params.telegramRefundFn) {
      await prisma.refundRequest.update({
        where: { id: refundReq.id },
        data: { status: "UNCERTAIN", externalRefundError: "Missing telegramRefundFn" }
      });
      throw new Error("telegramRefundFn is required for real Telegram Stars refunds");
    }

    try {
      await params.telegramRefundFn(refundReq.user.telegramId, payment.telegramPaymentChargeId);
    } catch (err) {
      const msg = redactString(err instanceof Error ? err.message : "Telegram refund failed");
      await prisma.refundRequest.update({
        where: { id: refundReq.id },
        data: {
          status: "UNCERTAIN",
          externalRefundError: msg.slice(0, 400)
        }
      });
      throw new Error(`Refund outcome uncertain (${msg}); verify in Telegram before retrying`);
    }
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
