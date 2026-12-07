import type { AdminRole, OrderStatus, Prisma, PrismaClient } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
import { roundMoney } from "../pricing/pricing-engine.js";
import { assertPermission } from "../security/rbac.js";
import { redactString } from "../security/redact.js";
import { recordAuditLog } from "./audit.service.js";
import { lockFinancialOrder } from "./financial-lock.js";

const REQUESTABLE: OrderStatus[] = ["FULFILLED", "FAILED", "UNCERTAIN", "PAID_VERIFIED", "SUPPLIER_PROCESSING"];
const IN_FLIGHT: OrderStatus[] = ["UNCERTAIN", "SUPPLIER_PROCESSING"];
const FINALIZABLE: OrderStatus[] = ["REFUND_REQUESTED", "FULFILLED", "FAILED", "PAID_VERIFIED"];
const EVIDENCE_SOURCES = ["TELEGRAM_ACK", "TELEGRAM_LEDGER", "MOCK"] as const;
export type RefundEvidenceSource = typeof EVIDENCE_SOURCES[number];

type Operator = { adminId: string; adminRole: AdminRole };
type RefundInput = Operator & {
  refundRequestId: string; approve: boolean; adminNote?: string;
  allowPartialMultiItemOverride?: boolean;
  telegramRefundFn?: (telegramUserId: string, telegramPaymentChargeId: string) => Promise<void>;
  livePaymentsEnabled?: boolean;
};

async function readLockedRefund(tx: Prisma.TransactionClient, id: string) {
  const reference = await tx.refundRequest.findUnique({ where: { id }, select: { orderId: true } });
  if (!reference) throw new Error("Refund request not found");
  await lockFinancialOrder(tx, reference.orderId);
  return tx.refundRequest.findUniqueOrThrow({ where: { id }, include: {
    user: true, order: { include: { items: true, payments: true, supplierAttempts: true } }
  } });
}
type LockedRefund = Awaited<ReturnType<typeof readLockedRefund>>;

function refundPayment(r: LockedRefund) {
  const payment = r.order.payments.find(p => p.telegramPaymentChargeId === r.telegramChargeId);
  if (!payment || payment.status !== "VERIFIED" || payment.currency !== "XTR" ||
      payment.provider !== "TELEGRAM_STARS" || r.userId !== r.order.userId ||
      payment.amountXtr !== r.requestedXtr || r.requestedXtr !== r.order.totalXtr) {
    throw new Error("Refund charge, customer or amount does not match the verified payment");
  }
  return payment;
}
function assertSupplierSettled(r: LockedRefund) {
  if (IN_FLIGHT.includes(r.order.status) || r.order.supplierAttempts.some(a => a.status === "IN_FLIGHT" || a.status === "UNCERTAIN")) {
    throw new Error(`Cannot approve refund while order is in ${r.order.status}; reconcile supplier order first`);
  }
  if (!FINALIZABLE.includes(r.order.status)) throw new Error("Order state does not permit refund accounting");
}
function isMockCharge(charge: string) { return charge.startsWith("DEV-SIM-"); }
function assertMockAllowed() {
  const env = getEnv();
  if (env.NODE_ENV === "production" || env.SUPPLIER_ADAPTER_MODE !== "mock" || env.ENABLE_LIVE_PAYMENTS || env.ENABLE_LIVE_SUPPLIER_PURCHASES) {
    throw new Error("Synthetic refunds are disabled outside isolated mock development");
  }
}

export async function requestOrderRefund(prisma: PrismaClient, params: { orderId: string; userId: string; reason: string }) {
  return prisma.$transaction(async tx => {
    // Check ownership before taking a foreign customer's lock.
    const owned = await tx.order.findFirst({ where: { id: params.orderId, userId: params.userId }, select: { id: true } });
    if (!owned) throw new Error("Order not found");
    await lockFinancialOrder(tx, owned.id);
    const order = await tx.order.findFirst({ where: { id: owned.id, userId: params.userId }, include: {
      payments: { where: { status: "VERIFIED" } },
      refundRequests: { where: { status: { in: ["PENDING", "PROCESSING", "APPROVED", "PROCESSED", "UNCERTAIN"] } } }
    } });
    if (!order) throw new Error("Order not found");
    if (!REQUESTABLE.includes(order.status)) throw new Error(`Order in status ${order.status} cannot be refunded`);
    if (order.payments.length !== 1 || order.payments[0]?.amountXtr !== order.totalXtr || order.payments[0]?.currency !== "XTR") throw new Error("Exactly one matching verified payment is required");
    if (order.refundRequests.length) throw new Error("A refund request already exists for this order");
    const payment = order.payments[0]!;
    const req = await tx.refundRequest.create({ data: {
      orderId: order.id, userId: params.userId, reason: redactString(params.reason.trim().slice(0, 500)),
      status: "PENDING", requestedXtr: order.totalXtr, telegramChargeId: payment.telegramPaymentChargeId,
      idempotencyKey: `ref_${order.id}_${payment.telegramPaymentChargeId}`, preRefundOrderStatus: order.status
    } });
    if (!IN_FLIGHT.includes(order.status)) await tx.order.update({ where: { id: order.id }, data: { status: "REFUND_REQUESTED" } });
    await recordAuditLog(tx, { actorType: "BOT", actorId: params.userId, action: "REFUND_REQUESTED", targetType: "RefundRequest", targetId: req.id, details: { orderNumber: order.orderNumber, requestedXtr: req.requestedXtr } });
    return req;
  });
}

// Only called by trusted server code after successful provider acknowledgement or exact ledger evidence.
// Persists evidence separately so accounting failures do not erase the provider outcome.
export async function persistRefundEvidence(prisma: PrismaClient, params: Operator & {
  refundRequestId: string; chargeId: string; source: RefundEvidenceSource; confirmedAt: Date;
}) {
  assertPermission(params.adminRole, "refunds:process");
  if (!EVIDENCE_SOURCES.includes(params.source) || !Number.isFinite(params.confirmedAt.getTime()) || params.confirmedAt.getTime() > Date.now() + 300_000) throw new Error("Invalid refund evidence");
  if (params.source === "MOCK") assertMockAllowed();
  if (isMockCharge(params.chargeId) !== (params.source === "MOCK")) throw new Error("Refund evidence mode mismatch");
  return prisma.$transaction(async tx => {
    const r = await readLockedRefund(tx, params.refundRequestId);
    if (r.telegramChargeId !== params.chargeId) throw new Error("Refund charge mismatch");
    if (r.status === "PROCESSED") return r;
    if (!["PROCESSING", "UNCERTAIN", "APPROVED"].includes(r.status)) throw new Error("Refund has no unresolved claim");
    refundPayment(r);
    if (r.externalConfirmedAt) return r;
    const updated = await tx.refundRequest.update({ where: { id: r.id }, data: {
      externalConfirmedAt: params.confirmedAt, externalEvidenceSource: params.source,
      ...(params.source === "TELEGRAM_LEDGER" ? { reconciledByAdminId: params.adminId } : {}),
      externalRefundError: null
    } });
    await recordAuditLog(tx, { actorType: "ADMIN", actorId: params.adminId, actorRole: params.adminRole, action: "REFUND_EXTERNAL_CONFIRMED", targetType: "RefundRequest", targetId: r.id, details: { source: params.source, orderNumber: r.order.orderNumber, confirmedAt: params.confirmedAt.toISOString() } });
    return updated;
  });
}

// Local-only accounting; safe to invoke repeatedly. NEVER calls the provider.
export async function finalizeConfirmedRefund(prisma: PrismaClient, params: Operator & { refundRequestId: string; adminNote?: string }) {
  assertPermission(params.adminRole, "refunds:process");
  return prisma.$transaction(async tx => {
    const r = await readLockedRefund(tx, params.refundRequestId);
    if (r.status === "PROCESSED") return r;
    if (!["PROCESSING", "UNCERTAIN", "APPROVED"].includes(r.status) || !r.externalConfirmedAt ||
        !EVIDENCE_SOURCES.includes(r.externalEvidenceSource as RefundEvidenceSource)) throw new Error("No confirmed refund evidence; do not resend refund");
    const payment = refundPayment(r);
    if (r.externalEvidenceSource === "MOCK") assertMockAllowed();
    if (isMockCharge(payment.telegramPaymentChargeId) !== (r.externalEvidenceSource === "MOCK")) throw new Error("Refund evidence mode mismatch");
    assertSupplierSettled(r);
    const now = new Date();
    const refundUsd = roundMoney(r.requestedXtr * Number(r.order.xtrUsdPayoutRate), 4);
    const incurredCost = Number(r.order.realizedSupplierCostUsd ?? 0);
    const realizedRevenueUsd = Number(r.order.realizedRevenueUsd ?? r.order.estimatedGrossUsd);
    const netRealizedProfit = roundMoney(realizedRevenueUsd - refundUsd - incurredCost, 4);
    const changed = await tx.paymentTransaction.updateMany({ where: { id: payment.id, status: "VERIFIED" }, data: { status: "REFUNDED", refundedAt: r.externalConfirmedAt } });
    if (changed.count !== 1) throw new Error("Payment changed during refund accounting");
    await tx.order.update({ where: { id: r.orderId }, data: {
      status: "REFUNDED", refundedAt: r.externalConfirmedAt, requiresManualReview: false,
      realizedRevenueUsd, realizedRefundUsd: refundUsd, realizedProfitUsd: netRealizedProfit
    } });
    const updated = await tx.refundRequest.update({ where: { id: r.id }, data: {
      status: "PROCESSED", refundedXtr: r.requestedXtr,
      adminNote: redactString(params.adminNote ?? r.adminNote ?? "Refund confirmed and recorded"),
      processedByAdminId: r.processedByAdminId ?? params.adminId, processedAt: now, externalRefundError: null
    } });
    await recordAuditLog(tx, { actorType: "ADMIN", actorId: params.adminId, actorRole: params.adminRole, action: "REFUND_PROCESSED", targetType: "RefundRequest", targetId: r.id, details: { orderNumber: r.order.orderNumber, refundedXtr: r.requestedXtr, refundUsd, evidenceSource: r.externalEvidenceSource } });
    return updated;
  });
}

export async function processRefundRequest(prisma: PrismaClient, params: RefundInput) {
  assertPermission(params.adminRole, "refunds:process");
  const claimed = await prisma.$transaction(async tx => {
    const r = await readLockedRefund(tx, params.refundRequestId);
    if (r.status !== "PENDING" || r.externalConfirmedAt || r.attemptCount > 0) throw new Error(`Refund request is in state ${r.status} and cannot be re-run automatically`);
    if (!params.approve) {
      if (r.order.status === "REFUND_REQUESTED") {
        // Legacy records without a status snapshot are restored conservatively.
        const restored: OrderStatus = r.preRefundOrderStatus && !IN_FLIGHT.includes(r.preRefundOrderStatus)
          ? r.preRefundOrderStatus : r.order.fulfilledAt ? "FULFILLED" : r.order.failureReason ? "FAILED" : "PAID_VERIFIED";
        if (!["FULFILLED", "FAILED", "PAID_VERIFIED"].includes(restored)) throw new Error("Original order state requires operator review");
        await tx.order.update({ where: { id: r.orderId }, data: { status: restored, ...(restored === "PAID_VERIFIED" ? { requiresManualReview: true } : {}) } });
      }
      const rejected = await tx.refundRequest.update({ where: { id: r.id }, data: {
        status: "REJECTED", adminNote: redactString(params.adminNote ?? "Rejected by operator"), processedByAdminId: params.adminId, processedAt: new Date()
      } });
      await recordAuditLog(tx, { actorType: "ADMIN", actorId: params.adminId, actorRole: params.adminRole, action: "REFUND_REJECTED", targetType: "RefundRequest", targetId: r.id, details: { orderNumber: r.order.orderNumber } });
      return { kind: "rejected" as const, refund: rejected };
    }
    assertSupplierSettled(r);
    if (r.order.items.length > 1 && !params.allowPartialMultiItemOverride) throw new Error("Multi-item historical orders require explicit manual review override before full Stars refund");
    // Capability check precedes strict charge matching to preserve fail-closed legacy test behavior.
    const verified = r.order.payments.filter(p => p.status === "VERIFIED");
    if (verified.length !== 1) throw new Error("Cannot approve refund without exactly one verified PaymentTransaction");
    const mock = isMockCharge(verified[0]!.telegramPaymentChargeId);
    if (mock) assertMockAllowed();
    else if (!params.livePaymentsEnabled || !params.telegramRefundFn) throw new Error("Real Telegram refund capability is unavailable. No refund was processed; verify configuration before proceeding.");
    const payment = refundPayment(r);
    const refund = await tx.refundRequest.update({ where: { id: r.id }, data: {
      status: "PROCESSING", attemptCount: { increment: 1 }, refundClaimedAt: new Date(),
      processedByAdminId: params.adminId, adminNote: redactString(params.adminNote ?? "Refund approved; awaiting confirmation")
    } });
    // Freeze even a supplier-reconciled order before releasing row locks.
    await tx.order.update({ where: { id: r.orderId }, data: { status: "REFUND_REQUESTED" } });
    await recordAuditLog(tx, { actorType: "ADMIN", actorId: params.adminId, actorRole: params.adminRole, action: "REFUND_EXTERNAL_CLAIMED", targetType: "RefundRequest", targetId: r.id, details: { orderNumber: r.order.orderNumber, attemptCount: refund.attemptCount } });
    return { kind: "claimed" as const, refund, chargeId: payment.telegramPaymentChargeId, telegramId: r.user.telegramId, mock };
  });
  if (claimed.kind === "rejected") return claimed.refund;
  if (!claimed.mock) {
    try { await params.telegramRefundFn!(claimed.telegramId, claimed.chargeId); }
    catch {
      // Never infer failure from timeout, invalid response, provider error or lost connection.
      await prisma.refundRequest.updateMany({ where: { id: claimed.refund.id, status: "PROCESSING", externalConfirmedAt: null }, data: { status: "UNCERTAIN", externalRefundError: "Telegram refund outcome uncertain. Check transaction ledger before any further action." } });
      throw new Error("Refund outcome uncertain; verify in Telegram before retrying (automatic retry is blocked)");
    }
  }
  // If this write fails, PROCESSING survives and read-only reconciliation can recover.
  await persistRefundEvidence(prisma, { ...params, chargeId: claimed.chargeId, source: claimed.mock ? "MOCK" : "TELEGRAM_ACK", confirmedAt: new Date() });
  // If this transaction fails, positive evidence survives and local-only reconciliation can finish.
  return finalizeConfirmedRefund(prisma, params);
}
