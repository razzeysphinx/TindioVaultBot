import { Prisma, type PrismaClient } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
import { redactSecrets, redactString } from "../security/redact.js";
import { recordAuditLog } from "./audit.service.js";
import { lockCheckoutCustomer, pendingCheckoutWhere } from "./checkout-safety.js";
import { requireCurrentAcceptance, TermsError } from "./terms.service.js";
import { hasStock } from "./inventory-policy.js";
import { ownerPilotHasGrant, ownerPilotOrderAllowed, reserveOwnerPilotSale } from "./owner-pilot.js";
import { hasSupplierFunding } from "./supplier-funding.js";

export interface PreCheckoutValidationInput {
  telegramId: string;
  invoicePayload: string;
  totalAmountXtr: number;
  currency: string;
  preCheckoutQueryId?: string;
}

export interface PreCheckoutValidationResult {
  ok: boolean;
  reason?: string;
  orderId?: string;
}

export async function isLivePaymentsEnabled(prisma: PrismaClient): Promise<boolean> {
  const env = getEnv();
  if (env.TINDIOVAULT_OWNER_PILOT && Date.parse(env.PILOT_EXPIRES_AT) <= Date.now()) return false;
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
    return { ok: false, reason: "Only Telegram Stars (XTR) are accepted" };
  }
  const env = getEnv();
  const realMode = env.NODE_ENV === "production" || env.SUPPLIER_ADAPTER_MODE === "http";
  if (realMode && !(await isLivePaymentsEnabled(prisma))) {
    return { ok: false, reason: "Store checkout is paused" };
  }
  const queryId = input.preCheckoutQueryId;
  if ((realMode && !queryId) || (queryId !== undefined && (!queryId.trim() || queryId.length > 256))) {
    return { ok: false, reason: "Invalid checkout query" };
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const identity = await tx.order.findUnique({
        where: { invoicePayload: input.invoicePayload },
        select: { userId: true }
      });
      if (!identity || !(await lockCheckoutCustomer(tx, identity.userId))) {
        return { ok: false, reason: "Order not found" };
      }
      const order = await tx.order.findUnique({
        where: { invoicePayload: input.invoicePayload },
        include: { user: true, items: { include: { product: { include: { category: true } } } } }
      });
      if (!order || order.user.telegramId !== input.telegramId) {
        return { ok: false, reason: "Invoice owner mismatch" };
      }
      if (order.user.isBlocked) {
        return { ok: false, reason: "Account suspended" };
      }
      if (env.SUPPLIER_ADAPTER_MODE === "http" && !order.user.username?.trim()) {
        return { ok: false, reason: "Telegram @username required" };
      }
      if (order.status !== "AWAITING_PAYMENT" || order.paidAt || order.totalXtr !== input.totalAmountXtr) {
        return { ok: false, reason: "Invoice is not payable or amount changed" };
      }
      if (!order.expiresAt || order.expiresAt.getTime() <= Date.now()) {
        return { ok: false, reason: "Invoice expired; check order status" };
      }
      if (!ownerPilotOrderAllowed({ telegramId: order.user.telegramId, totalXtr: order.totalXtr, items: order.items.map(i => ({ quantity: i.quantity, supplierProductId: i.product.supplierProductId, deliveryMode: i.product.deliveryMode, supplierCostUsd: Math.max(Number(i.unitSupplierCostUsd), Number(i.product.supplierCostDecimal)) })) }, env)) {
        return { ok: false, reason: "Pilot order is not permitted" };
      }
      if (order.preCheckoutApprovedAt) {
        // Same Telegram query replay is idempotent; a different query must never be approved.
        return queryId && order.preCheckoutQueryId === queryId && await ownerPilotHasGrant(tx, order.id)
          ? { ok: true, orderId: order.id }
          : { ok: false, reason: "Another payment is awaiting confirmation. Do not pay again." };
      }
      // Lock capacity before requireCurrentAcceptance takes its shared settings
      // lock, avoiding concurrent SHARE -> UPDATE lock upgrades.
      if (!await hasSupplierFunding(tx, order.id)) {
        return { ok: false, reason: "The store cannot accept this payment right now. Please try later or contact support." };
      }
      try {
        const { revision, receipt } = await requireCurrentAcceptance(tx, order.userId);
        if (order.termsAcceptanceId !== receipt.id || order.acceptedTermsVersion !== revision.version) {
          return { ok: false, reason: "Terms changed. Abandon the old unpaid invoice and review current terms." };
        }
      } catch (err) {
        if (err instanceof TermsError) return { ok: false, reason: err.message };
        throw err;
      }
      const pending = await tx.order.findMany({
        where: pendingCheckoutWhere(order.userId),
        select: { id: true },
        take: 2
      });
      if (pending.length !== 1 || pending[0]?.id !== order.id) {
        return { ok: false, reason: "Unresolved checkout requires review" };
      }
      if (
        env.SUPPLIER_ADAPTER_MODE === "http" &&
        (order.items.length !== 1 || order.items[0]?.quantity !== 1)
      ) {
        return { ok: false, reason: "One unit per live checkout" };
      }
      for (const item of order.items) {
        if (
          !item.product.resaleAuthorized ||
          !item.product.isActive ||
          item.product.supplierDeleted ||
          item.product.supplierSource !== env.SUPPLIER_ADAPTER_MODE ||
          item.product.deliveryMode === "UNKNOWN" ||
          !item.product.category.isActive ||
          !hasStock(item.product, item.quantity)
        ) {
          return { ok: false, reason: "An item is no longer available" };
        }
      }
      // The read-only mock validator without queryId is retained solely for core integration tests; actual bot always claims.
      if (!queryId) {
        return { ok: true, orderId: order.id };
      }
      if (!await reserveOwnerPilotSale(tx, order.id)) {
        return { ok: false, reason: "The pilot sale is reserved or requires review" };
      }
      const claim = await tx.order.updateMany({
        where: { id: order.id, status: "AWAITING_PAYMENT", preCheckoutApprovedAt: null, paidAt: null },
        data: { preCheckoutQueryId: queryId, preCheckoutApprovedAt: new Date() }
      });
      if (claim.count !== 1) {
        return { ok: false, reason: "Checkout approval conflict" };
      }
      await recordAuditLog(tx, {
        actorType: "BOT",
        actorId: order.userId,
        action: "PRECHECKOUT_APPROVAL_CLAIMED",
        targetType: "Order",
        targetId: order.id,
        details: {}
      });
      return { ok: true, orderId: order.id };
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { ok: false, reason: "Checkout approval conflict" };
    }
    throw err;
  }
}

export interface SuccessfulPaymentInput {
  telegramId: string;
  invoicePayload: string;
  totalAmountXtr: number;
  currency: string;
  telegramPaymentChargeId: string;
  providerPaymentChargeId?: string;
  rawPayload?: unknown;
  recoveredFromLedger?: boolean;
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
    env.NODE_ENV === "production" || env.SUPPLIER_ADAPTER_MODE === "http"
      ? await isLivePaymentsEnabled(prisma)
      : true;

  const record = () =>
    prisma.$transaction(async (tx) => {
      const identity = await tx.order.findUnique({
        where: { invoicePayload: input.invoicePayload },
        select: { userId: true }
      });
      if (!identity || !(await lockCheckoutCustomer(tx, identity.userId))) {
        throw new PaymentVerificationError("ORDER_NOT_FOUND", "Invoice payload does not match any order");
      }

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
      include: { user: true, items: { include: { product: true } } }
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

    if (input.providerPaymentChargeId === "DEV_SANDBOX") {
      try {
        const { revision, receipt } = await requireCurrentAcceptance(tx, order.userId);
        if (order.termsAcceptanceId !== receipt.id || order.acceptedTermsVersion !== revision.version) {
          throw new PaymentVerificationError(
            "INVOICE_TERMS_OUTDATED",
            "Terms changed. Abandon the old unpaid invoice, review current terms, and create a new checkout."
          );
        }
      } catch (err) {
        if (err instanceof TermsError) {
          throw new PaymentVerificationError(err.code, err.message);
        }
        throw err;
      }
    }

    const now = new Date();
    const liveMode = env.NODE_ENV === "production" || env.SUPPLIER_ADAPTER_MODE === "http";
    const late =
      order.status === "EXPIRED" ||
      (order.expiresAt !== null && order.expiresAt.getTime() <= now.getTime());
    const missingClaim = liveMode && !order.preCheckoutApprovedAt;
    const pilotAllowed = !env.TINDIOVAULT_OWNER_PILOT || (
      ownerPilotOrderAllowed({ telegramId: order.user.telegramId, totalXtr: order.totalXtr, items: order.items.map(i => ({ quantity: i.quantity, supplierProductId: i.product.supplierProductId, deliveryMode: i.product.deliveryMode, supplierCostUsd: Math.max(Number(i.unitSupplierCostUsd), Number(i.product.supplierCostDecimal)) })) }, env) &&
      await ownerPilotHasGrant(tx, order.id) && !input.telegramPaymentChargeId.startsWith("DEV-SIM-") && input.providerPaymentChargeId !== "DEV_SANDBOX"
    );
    const holdReason = input.recoveredFromLedger
      ? "Payment recovered from Telegram ledger; operator review required"
      : !pilotAllowed
        ? "Payment received outside the granted pilot scope; operator review required"
      : late
        ? "Payment received after invoice expiry or abandonment; operator review required"
        : order.user.isBlocked
          ? "Payment received for suspended customer; operator review required"
          : missingClaim
            ? "Payment received without a recorded pre-checkout approval; operator review required"
            : liveMode && !liveReadyNow
              ? "Payment settled while live purchase gate was disabled; operator review required"
              : null;
    const shouldHoldForReview = holdReason !== null;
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
              failureReason: holdReason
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

    if (!shouldHoldForReview && order.source === "MINIAPP") {
      for (const item of order.items) {
        await tx.cartItem.deleteMany({
          where: { userId: order.userId, productId: item.productId, quantity: item.quantity }
        });
      }
    }

    await recordAuditLog(tx, {
      actorType: input.recoveredFromLedger ? "SYSTEM" : "BOT",
      actorId: order.userId,
      action: shouldHoldForReview ? "PAYMENT_VERIFIED_HELD_FOR_REVIEW" : "PAYMENT_VERIFIED_XTR",
      targetType: "Order",
      targetId: order.id,
      details: {
        orderNumber: order.orderNumber,
        amountXtr: input.totalAmountXtr,
        telegramPaymentChargeId: input.telegramPaymentChargeId,
        ...(input.recoveredFromLedger ? { recoveredFromLedger: true } : {})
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

  let result: Awaited<ReturnType<typeof record>>;
  try {
    result = await record();
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
      throw error;
    }
    result = await record();
  }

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
    include: {
      user: true,
      payments: {
        where: { telegramPaymentChargeId: { startsWith: "DEV-SIM-" } },
        orderBy: { createdAt: "asc" },
        take: 1
      }
    }
  });
  if (!order) {
    throw new PaymentVerificationError("ORDER_NOT_FOUND", "Order not found");
  }
  if (order.user.telegramId !== params.telegramId) {
    throw new PaymentVerificationError("IDENTITY_MISMATCH", "Customer does not own order");
  }

  const existingSimCharge = order.payments[0]?.telegramPaymentChargeId;
  if (!existingSimCharge) {
    if (
      order.status !== "AWAITING_PAYMENT" ||
      order.paidAt ||
      order.preCheckoutApprovedAt ||
      (order.expiresAt && order.expiresAt.getTime() <= Date.now())
    ) {
      throw new PaymentVerificationError(
        "ORDER_NOT_PAYABLE",
        "Simulated payment cannot be applied to an expired, approved, or already settled order"
      );
    }
  }

  const syntheticChargeId = existingSimCharge ?? `DEV-SIM-XTR-${order.orderNumber}`;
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
