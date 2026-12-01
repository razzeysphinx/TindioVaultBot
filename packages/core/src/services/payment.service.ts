import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
import { redactSecrets } from "../security/redact.js";
import { recordAuditLog } from "./audit.service.js";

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

export async function validatePreCheckout(
  prisma: PrismaClient,
  input: PreCheckoutValidationInput
): Promise<PreCheckoutValidationResult> {
  if (input.currency !== "XTR") {
    return { ok: false, reason: "Unsupported currency; only Telegram Stars (XTR) accepted" };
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
  if (order.status !== "AWAITING_PAYMENT") {
    return { ok: false, reason: "Order is no longer awaiting payment" };
  }
  if (order.totalXtr !== input.totalAmountXtr) {
    return { ok: false, reason: "Invoice total mismatch; please restart checkout" };
  }

  for (const item of order.items) {
    if (!item.product.resaleAuthorized || !item.product.isActive || !item.product.category.isActive) {
      return {
        ok: false,
        reason: `${item.productTitleSnapshot} is no longer authorized or active`
      };
    }
    if (item.product.supplierStock < item.quantity) {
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

  const result = await prisma.$transaction(async (tx) => {
    const existingCharge = await tx.paymentTransaction.findUnique({
      where: { telegramPaymentChargeId: input.telegramPaymentChargeId },
      include: { order: true }
    });

    if (existingCharge) {
      return {
        alreadyProcessed: true,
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

    if (order.status !== "AWAITING_PAYMENT") {
      // Another charge already paid this order
      const existingOrderTx = await tx.paymentTransaction.findFirst({
        where: { orderId: order.id, status: "VERIFIED" }
      });
      if (existingOrderTx) {
        return {
          alreadyProcessed: true,
          orderId: order.id,
          orderNumber: order.orderNumber,
          paymentId: existingOrderTx.id
        };
      }
      throw new PaymentVerificationError(
        "INVALID_ORDER_STATE",
        `Order ${order.orderNumber} is in state ${order.status}`
      );
    }

    const now = new Date();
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

    await tx.order.update({
      where: { id: order.id },
      data: {
        status: "FULFILLMENT_QUEUED",
        paidAt: now
      }
    });

    if (order.source === "MINIAPP") {
      await tx.cartItem.deleteMany({ where: { userId: order.userId } });
    }

    await recordAuditLog(tx, {
      actorType: "BOT",
      actorId: order.userId,
      action: "PAYMENT_VERIFIED_XTR",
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
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentId: payment.id
    };
  });

  if (!result.alreadyProcessed && input.dispatchFulfillment) {
    await input.dispatchFulfillment(result.orderId);
  }

  return result;
}

export async function isLivePaymentsEnabled(prisma: PrismaClient): Promise<boolean> {
  const env = getEnv();
  if (!env.ENABLE_LIVE_PAYMENTS) return false;
  const settings = await prisma.businessSetting.findUnique({ where: { id: "default" } });
  return Boolean(settings?.livePaymentsEnabled);
}

/**
 * Simulates a verified Telegram Stars checkout strictly in non-production environments
 * while ENABLE_LIVE_PAYMENTS=false so QA/local users can exercise end-to-end delivery.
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
  if (env.NODE_ENV === "production" || env.ENABLE_LIVE_PAYMENTS) {
    throw new PaymentVerificationError(
      "DEV_SIM_DISABLED",
      "Simulated payment is disabled when production or live payments are active"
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
