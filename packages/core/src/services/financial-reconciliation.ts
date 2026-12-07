import type { AdminRole, PrismaClient } from "@tindiovault/db";
import { assertPermission } from "../security/rbac.js";
import { recordAuditLog } from "./audit.service.js";
import { lockFinancialOrder } from "./financial-lock.js";
import { finalizeConfirmedRefund, persistRefundEvidence } from "./refund.service.js";
import { verifyAndRecordSuccessfulPayment } from "./payment.service.js";
import { incomingMatches, outgoingRefundMatches, readTelegramLedgerPage, validateLedgerOffset, type LedgerReader } from "./telegram-ledger.js";

type Operator = { adminId: string; adminRole: AdminRole };
export async function reconcileRefund(prisma: PrismaClient, params: Operator & { refundRequestId: string; offset: number }, read: LedgerReader = readTelegramLedgerPage) {
  assertPermission(params.adminRole, "refunds:process");
  validateLedgerOffset(params.offset);
  const r = await prisma.refundRequest.findUnique({ where: { id: params.refundRequestId }, include: { user: true, order: { include: { payments: true } } } });
  if (!r) throw new Error("Refund request not found");
  if (r.status === "PROCESSED") return { outcome: "CONFIRMED" as const, nextOffset: null };
  if (!["PROCESSING", "UNCERTAIN", "APPROVED"].includes(r.status)) throw new Error("Only unresolved claimed refunds can be reconciled");
  if (!r.externalConfirmedAt) {
    const payment = r.order.payments.find(p => p.telegramPaymentChargeId === r.telegramChargeId);
    if (!payment || payment.status !== "VERIFIED" || payment.currency !== "XTR" || payment.amountXtr !== r.requestedXtr || r.requestedXtr !== r.order.totalXtr || r.userId !== r.order.userId || !payment.verifiedAt) throw new Error("Refund payment evidence mismatch");
    if (payment.telegramPaymentChargeId.startsWith("DEV-SIM-")) throw new Error("Unconfirmed mock refund requires isolated test investigation; no live ledger lookup");
    const page = await read(params.offset);
    const match = page.transactions.find(t => outgoingRefundMatches(t, { chargeId: payment.telegramPaymentChargeId, telegramId: r.user.telegramId, invoicePayload: r.order.invoicePayload, amountXtr: r.requestedXtr, earliest: payment.verifiedAt! }));
    if (!match) return { outcome: "NOT_CONFIRMED" as const, nextOffset: page.nextOffset };
    await persistRefundEvidence(prisma, { ...params, chargeId: payment.telegramPaymentChargeId, source: "TELEGRAM_LEDGER", confirmedAt: new Date(match.date * 1000) });
  }
  // If supplier or DB accounting is unresolved, receipt remains durable. Operator can retry local finalization only.
  await finalizeConfirmedRefund(prisma, params);
  return { outcome: "CONFIRMED" as const, nextOffset: null };
}

export async function recoverCheckoutPayment(prisma: PrismaClient, params: Operator & { orderId: string; offset: number }, read: LedgerReader = readTelegramLedgerPage) {
  assertPermission(params.adminRole, "orders:reconcile");
  validateLedgerOffset(params.offset);
  const order = await prisma.order.findUnique({ where: { id: params.orderId }, include: { user: true } });
  if (!order) throw new Error("Order not found");
  if (!["AWAITING_PAYMENT", "EXPIRED"].includes(order.status) || order.paidAt) throw new Error("Order is no longer an unresolved unpaid checkout");
  const page = await read(params.offset);
  const matches = [...new Map(page.transactions.filter(t => incomingMatches(t, { telegramId: order.user.telegramId, invoicePayload: order.invoicePayload, amountXtr: order.totalXtr, earliest: order.createdAt })).map(t => [t.id, t])).values()];
  if (!matches.length) return { outcome: "NOT_CONFIRMED" as const, nextOffset: page.nextOffset, recorded: 0 };
  let recorded = 0;
  for (const t of matches) {
    const result = await verifyAndRecordSuccessfulPayment(prisma, { telegramId: order.user.telegramId, invoicePayload: order.invoicePayload, totalAmountXtr: order.totalXtr, currency: "XTR", telegramPaymentChargeId: t.id, recoveredFromLedger: true });
    if (!result.alreadyProcessed) recorded++;
  }
  await recordAuditLog(prisma, { actorType: "ADMIN", actorId: params.adminId, actorRole: params.adminRole, action: "CHECKOUT_LEDGER_PAYMENT_REVIEW", targetType: "Order", targetId: order.id, details: { matched: matches.length, newlyRecorded: recorded } });
  return { outcome: "RECORDED_FOR_REVIEW" as const, nextOffset: page.nextOffset, recorded };
}

export async function reconcileDuplicateRefund(prisma: PrismaClient, params: Operator & { chargeId: string; incomingOffset: number; outgoingOffset: number }, read: LedgerReader = readTelegramLedgerPage) {
  assertPermission(params.adminRole, "refunds:process");
  validateLedgerOffset(params.incomingOffset); validateLedgerOffset(params.outgoingOffset);
  const d = await prisma.duplicatePaymentReview.findUnique({ where: { telegramChargeId: params.chargeId } });
  if (!d) throw new Error("Duplicate review not found");
  if (d.resolvedAt) return { outcome: "CONFIRMED" as const, incomingNextOffset: null, outgoingNextOffset: null };
  const order = await prisma.order.findUnique({ where: { id: d.orderId }, include: { user: true, payments: true } });
  if (!order || order.user.telegramId !== d.telegramId || order.totalXtr !== d.amountXtr || !order.payments.length || await prisma.paymentTransaction.findUnique({ where: { telegramPaymentChargeId: d.telegramChargeId } })) throw new Error("Charge collision or mismatched duplicate review; manual incident investigation required");
  const target = { chargeId: d.telegramChargeId, telegramId: d.telegramId, invoicePayload: order.invoicePayload, amountXtr: d.amountXtr, earliest: order.createdAt };
  const incomingPage = await read(params.incomingOffset);
  const outgoingPage = params.incomingOffset === params.outgoingOffset ? incomingPage : await read(params.outgoingOffset);
  const incoming = incomingPage.transactions.find(t => incomingMatches(t, target));
  const outgoing = outgoingPage.transactions.find(t => outgoingRefundMatches(t, target) && (!incoming || t.date >= incoming.date));
  if (!incoming || !outgoing) return { outcome: "NOT_CONFIRMED" as const, incomingNextOffset: incomingPage.nextOffset, outgoingNextOffset: outgoingPage.nextOffset };
  await prisma.$transaction(async tx => {
    await lockFinancialOrder(tx, order.id);
    const current = await tx.duplicatePaymentReview.findUniqueOrThrow({ where: { telegramChargeId: d.telegramChargeId } });
    if (current.resolvedAt) return;
    if (current.orderId !== order.id || current.telegramId !== d.telegramId || current.amountXtr !== d.amountXtr || await tx.paymentTransaction.findUnique({ where: { telegramPaymentChargeId: d.telegramChargeId } })) throw new Error("Duplicate evidence changed; stop and review");
    await tx.duplicatePaymentReview.update({ where: { telegramChargeId: d.telegramChargeId }, data: { resolvedAt: new Date(), externalConfirmedAt: new Date(outgoing.date * 1000), externalEvidenceSource: "TELEGRAM_LEDGER", resolvedByAdminId: params.adminId, resolutionNote: "Matched incoming duplicate and outgoing refund in Telegram ledger" } });
    await recordAuditLog(tx, { actorType: "ADMIN", actorId: params.adminId, actorRole: params.adminRole, action: "DUPLICATE_CHARGE_REFUND_CONFIRMED", targetType: "Order", targetId: order.id, details: { amountXtr: d.amountXtr } });
  });
  // Does not alter primary order/payment/refund/profit or call a refund endpoint.
  return { outcome: "CONFIRMED" as const, incomingNextOffset: null, outgoingNextOffset: null };
}
