import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
import { redactSecrets, redactString } from "../security/redact.js";
import { recordAuditLog } from "./audit.service.js";
import { hasStock } from "./inventory-policy.js";

export interface PreCheckoutValidationInput {
  telegramId: string;
  invoicePayload: string;
  totalAmountXtr: number;
  currency: string;
}

export interface PreCheckoutValidationResult {
  ok: boolean;
  reason?: string;
  orderId?: string;
}

export async function isLivePaymentsEnabled(prisma: PrismaClient): Promise<boolean> {
  const env = getEnv();
  if (
    !env.ENABLE_LIVE_PAYMENTS ||
    !env.ENABLE_LIVE_SUPPLIER_PURCHASES ||
    !env.SUPPLIER_API_DOCS_VERIFIED ||
    !env.SUPPLIER_LIVE_CONTRACT_CONFIRMED ||
    !env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED ||
    env.SUPPLIER_CURRENCY !== "USD" ||
    env.SUPPLIER_ADAPTER_MODE !== "http" ||
    env.QUEUE_MODE !== "bullmq"
  ) {
    return false;
  }

  const [settings, lastSync, heartbeat] = await Promise.all([
    prisma.businessSetting.findUnique({ where: { id: "default" } }),
    prisma.supplierSyncLog.findFirst({
      where: { adapterMode: "http", status: { in: ["SUCCEEDED", "FAILED"] } },
      orderBy: { startedAt: "desc" }
    }),
    prisma.workerHeartbeat.findUnique({ where: { id: "worker-primary" } })
  ]);

  if (
    !settings?.livePaymentsEnabled ||
    !settings.liveSupplierPurchasesEnabled ||
    Number(settings.supplierFxToUsd) !== 1 ||
    lastSync?.status !== "SUCCEEDED" ||
    !lastSync.finishedAt ||
    lastSync.supplierBalanceUsd === null ||
    Number(lastSync.supplierBalanceUsd) <= 0
  ) {
    return false;
  }

  const catalogFresh =
    Date.now() - lastSync.finishedAt.getTime() <= env.SUPPLIER_MAX_CATALOG_AGE_SECONDS * 1000;
  if (!catalogFresh) return false;

  // Require a live worker heartbeat within the past 2 minutes
  if (!heartbeat || Date.now() - heartbeat.lastSeenAt.getTime() > 120_000) {
    return false;
  }

  return true;
}

export async function validatePreCheckout(
  prisma: PrismaClient,
  input: PreCheckoutValidationInput
): Promise<PreCheckoutValidationResult> {
  if (input.currency !== "XTR") {
    return { ok: false, reason: "Unsupported currency; only Telegram Stars (XTR) accepted" };
  }

  const env = getEnv();
  if (env.SUPPLIER_ADAPTER_MODE === "http") {
    const liveOk = await isLivePaymentsEnabled(prisma);
    if (!liveOk) {
      return { ok: false, reason: "Store checkout is temporarily paused; please try later" };
    }
  }

  const order = await prisma.order.findUnique({
    where: { invoicePayload: input.invoicePayload },
    include: {
      user: true,
      items: {
        include: {
          product: { include: { category: true } }
        }
      }
    }
  });

  if (!order) {
    return { ok: false, reason: "Order invoice not found or expired" };
  }
  if (order.user.telegramId !== input.telegramId) {
    return { ok: false, reason: "Customer identity does not match invoice owner" };
  }
  if (order.user.isBlocked) {
    return { ok: false, reason: "Customer account is suspended" };
  }
  if (env.SUPPLIER_ADAPTER_MODE === "http" && !order.user.username?.trim()) {
    return { ok: false, reason: "Telegram @username is required for delivery" };
  }
  if (order.status !== "AWAITING_PAYMENT") {
    return { ok: false, reason: "Order is no longer awaiting payment" };
  }
  if (order.expiresAt && order.expiresAt.getTime() <= Date.now()) {
    return { ok: false, reason: "Checkout invoice expired; please start a new order" };
  }
  if (order.totalXtr !== input.totalAmountXtr) {
    return { ok: false, reason: "Invoice total mismatch; please restart checkout" };
  }

  if (
    env.SUPPLIER_ADAPTER_MODE === "http" &&
    (order.items.length !== 1 || order.items[0]?.quantity !== 1)
  ) {
    return { ok: false, reason: "Initial release supports one item per checkout" };
  }

  for (const item of order.items) {
    if (
      !item.product.resaleAuthorized ||
      !item.product.isActive ||
      item.product.supplierDeleted ||
      item.product.supplierSource !== env.SUPPLIER_ADAPTER_MODE ||
      item.product.deliveryMode === "UNKNOWN" ||
      !item.product.category.isActive
    ) {
      return {
        ok: false,
        reason: `${item.productTitleSnapshot} is no longer authorized or active`
      };
    }
    if (!hasStock(item.product, item.quantity)) {
      return {
        ok: false,
        reason: `${item.productTitleSnapshot} is currently out of stock`
      };
    }
  }

  return { ok: true, orderId: order.id };
}

export interface SuccessfulPaymentInput {
  telegramId: string;
  invoicePayload: string;
  totalAmountXtr: number;
  currency: string;
  telegramPaymentChargeId: string;
  providerPaymentChargeId?: string;
  rawPayload?: unknown;
  dispatchFulfillment?: (orderId: string) => Promise<void>;
}

export class PaymentVerificationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function verifyAndRecordSuccessfulPayment(
  prisma: PrismaClient,
  input: SuccessfulPaymentInput
) {
  if (input.currency !== "XTR") {
    throw new PaymentVerificationError("INVALID_CURRENCY", "Payment currency must be XTR");
  }
  if (!input.telegramPaymentChargeId) {
    throw new PaymentVerificationError("MISSING_CHARGE_ID", "Missing telegram_payment_charge_id");
  }

  const env = getEnv();
  const liveReadyNow =
    env.SUPPLIER_ADAPTER_MODE === "http" ? await isLivePaymentsEnabled(prisma) : true;

  const result = await prisma.$transaction(async (tx) => {
    const existingCharge = await tx.paymentTransaction.findUnique({
      where: { telegramPaymentChargeId: input.telegramPaymentChargeId },
      include: { order: { include: { user: true } } }
    });

    if (existingCharge) {
      const matchesOriginal =
        existingCharge.order.invoicePayload === input.invoicePayload &&
        existingCharge.amountXtr === input.totalAmountXtr &&
        existingCharge.order.user.telegramId === input.telegramId;

      if (!matchesOriginal) {
        await tx.duplicatePaymentReview.upsert({
          where: { telegramChargeId: input.telegramPaymentChargeId },
          update: {},
          create: {
            telegramChargeId: input.telegramPaymentChargeId,
            orderId: existingCharge.orderId,
            telegramId: input.telegramId,
            amountXtr: input.totalAmountXtr
          }
        });
        await recordAuditLog(tx, {
          actorType: "SYSTEM",
          actorId: "payment-verifier",
          action: "PAYMENT_REPLAY_MISMATCH_REVIEW",
          targetType: "Order",
          targetId: existingCharge.orderId,
          details: { amountXtr: input.totalAmountXtr }
        });
      }

      return {
        alreadyProcessed: true,
        duplicateChargeFlagged: !matchesOriginal,
        enqueueOutbox: false,
        orderId: existingCharge.orderId,
        orderNumber: existingCharge.order.orderNumber,
        paymentId: existingCharge.id
      };
    }

    const order = await tx.order.findUnique({
      where: { invoicePayload: input.invoicePayload },
      include: { user: true, items: true }
    });

    if (!order) {
      throw new PaymentVerificationError("ORDER_NOT_FOUND", "Invoice payload does not match any order");
    }
    if (order.user.telegramId !== input.telegramId) {
      throw new PaymentVerificationError("IDENTITY_MISMATCH", "Payment user does not match order owner");
    }
    if (order.totalXtr !== input.totalAmountXtr) {
      throw new PaymentVerificationError(
        "AMOUNT_MISMATCH",
        `Expected ${order.totalXtr} XTR, received ${input.totalAmountXtr} XTR`
      );
    }

    const now = new Date();
    const shouldHoldForReview = env.SUPPLIER_ADAPTER_MODE === "http" && !liveReadyNow;
    const nextStatus = shouldHoldForReview ? "PAID_VERIFIED" : "FULFILLMENT_QUEUED";

    // Atomic CAS claim prevents two distinct charge IDs concurrently paying one order
    const claimed = await tx.order.updateMany({
      where: {
        id: order.id,
        status: { in: ["AWAITING_PAYMENT", "EXPIRED"] }
      },
      data: {
        status: nextStatus,
        paidAt: now,
        ...(shouldHoldForReview
          ? {
              requiresManualReview: true,
              failureReason:
                "Payment settled while live purchase gate was disabled; hold for operator review or refund"
            }
          : {})
      }
    });

    if (claimed.count === 0) {
      // Distinct charge ID arrived on an already-paid order -> record for independent review/refund
      await tx.duplicatePaymentReview.upsert({
        where: { telegramChargeId: input.telegramPaymentChargeId },
        update: {},
        create: {
          telegramChargeId: input.telegramPaymentChargeId,
          orderId: order.id,
          telegramId: input.telegramId,
          amountXtr: input.totalAmountXtr
        }
      });

      await recordAuditLog(tx, {
        actorType: "SYSTEM",
        actorId: "payment-verifier",
        action: "DUPLICATE_PAYMENT_REVIEW_CREATED",
        targetType: "Order",
        targetId: order.id,
        details: {
          orderNumber: order.orderNumber,
          amountXtr: input.totalAmountXtr
        }
      });

      return {
        alreadyProcessed: true,
        duplicateChargeFlagged: true,
        enqueueOutbox: false,
        orderId: order.id,
        orderNumber: order.orderNumber,
        paymentId: ""
      };
    }

    const payment = await tx.paymentTransaction.create({
      data: {
        orderId: order.id,
        provider: "TELEGRAM_STARS",
        currency: "XTR",
        amountXtr: input.totalAmountXtr,
        status: "VERIFIED",
        telegramPaymentChargeId: input.telegramPaymentChargeId,
        providerPaymentChargeId: input.providerPaymentChargeId ?? null,
        idempotencyKey: `pay_${input.telegramPaymentChargeId}`,
        rawPayloadRedacted: input.rawPayload
          ? (redactSecrets(input.rawPayload) as Prisma.InputJsonValue)
          : undefined,
        verifiedAt: now
      }
    });

    if (!shouldHoldForReview) {
      await tx.fulfillmentOutbox.upsert({
        where: { orderId: order.id },
        update: {},
        create: { orderId: order.id }
      });
    }

    if (order.source === "MINIAPP") {
      await tx.cartItem.deleteMany({ where: { userId: order.userId } });
    }

    await recordAuditLog(tx, {
      actorType: "BOT",
      actorId: order.userId,
      action: shouldHoldForReview ? "PAYMENT_VERIFIED_HELD_FOR_REVIEW" : "PAYMENT_VERIFIED_XTR",
      targetType: "Order",
      targetId: order.id,
      details: {
        orderNumber: order.orderNumber,
        amountXtr: input.totalAmountXtr,
        telegramPaymentChargeId: input.telegramPaymentChargeId
      }
    });

    return {
      alreadyProcessed: false,
      duplicateChargeFlagged: false,
      enqueueOutbox: !shouldHoldForReview,
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentId: payment.id
    };
  });

  // Best-effort immediate dispatch; durable FulfillmentOutbox guarantees recovery on transient error
  if (!result.alreadyProcessed && result.enqueueOutbox && input.dispatchFulfillment) {
    try {
      await input.dispatchFulfillment(result.orderId);
      await prisma.fulfillmentOutbox.updateMany({
        where: { orderId: result.orderId, dispatchedAt: null },
        data: { dispatchedAt: new Date() }
      });
    } catch (err) {
      console.error(
        "Best-effort fulfillment dispatch deferred to outbox:",
        redactString(err instanceof Error ? err.message : String(err))
      );
    }
  }

  return result;
}

/**
 * Simulates a verified Telegram Stars checkout strictly in non-production mock environments.
 */
export async function simulateDevPaymentForOrder(
  prisma: PrismaClient,
  params: {
    orderId: string;
    telegramId: string;
    dispatchFulfillment?: (orderId: string) => Promise<void>;
  }
) {
  const env = getEnv();
  if (
    env.NODE_ENV === "production" ||
    env.ENABLE_LIVE_PAYMENTS ||
    env.ENABLE_LIVE_SUPPLIER_PURCHASES ||
    env.SUPPLIER_ADAPTER_MODE !== "mock"
  ) {
    throw new PaymentVerificationError(
      "DEV_SIM_DISABLED",
      "Simulated payment is strictly disabled outside mock non-production environments"
    );
  }

  const order = await prisma.order.findUnique({
    where: { id: params.orderId },
    include: { user: true }
  });
  if (!order) {
    throw new PaymentVerificationError("ORDER_NOT_FOUND", "Order not found");
  }
  if (order.user.telegramId !== params.telegramId) {
    throw new PaymentVerificationError("IDENTITY_MISMATCH", "Customer does not own order");
  }

  const syntheticChargeId = `DEV-SIM-XTR-${order.orderNumber}-${randomBytes(4).toString("hex").toUpperCase()}`;
  return verifyAndRecordSuccessfulPayment(prisma, {
    telegramId: params.telegramId,
    invoicePayload: order.invoicePayload,
    totalAmountXtr: order.totalXtr,
    currency: "XTR",
    telegramPaymentChargeId: syntheticChargeId,
    providerPaymentChargeId: "DEV_SANDBOX",
    rawPayload: { simulated: true, mode: "non-production" },
    dispatchFulfillment: params.dispatchFulfillment
  });
}
