import type { Prisma, PrismaClient } from "@tindiovault/db";
import { decryptDeliveryData, encryptDeliveryData } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
import { roundMoney } from "../pricing/pricing-engine.js";
import { redactSecrets } from "../security/redact.js";
import type { SupplierAdapter } from "../supplier/types.js";
import { recordAuditLog } from "./audit.service.js";
import { lockFinancialOrder } from "./financial-lock.js";
import { OWNER_PILOT_OBSERVED_COST_USD, ownerPilotHasGrant, ownerPilotOrderAllowed } from "./owner-pilot.js";

export class PaymentNotVerifiedError extends Error {
  constructor(orderId: string) {
    super(`Refusing supplier fulfillment for order ${orderId}: no verified payment transaction exists`);
  }
}

export interface FulfillmentResult {
  orderId: string;
  orderNumber: string;
  status: "FULFILLED" | "SUPPLIER_PROCESSING" | "UNCERTAIN" | "FAILED" | "SKIPPED";
  reason?: string;
  deliverySummary?: string;
}

export interface AdminAlertPayload {
  severity: "INFO" | "WARNING" | "URGENT";
  title: string;
  message: string;
  orderId?: string;
  orderNumber?: string;
}

export async function processOrderFulfillment(
  prisma: PrismaClient,
  adapter: SupplierAdapter,
  orderId: string,
  options: {
    encryptionKey?: string;
    onAdminAlert?: (alert: AdminAlertPayload) => Promise<void>;
    onCustomerDelivered?: (params: {
      telegramId: string;
      orderNumber: string;
      deliverySummary: string;
      decryptedItems: Array<{ title: string; delivery: unknown }>;
    }) => Promise<void>;
  } = {}
): Promise<FulfillmentResult> {
  const env = getEnv();
  const encryptionKey = options.encryptionKey ?? env.DELIVERY_ENCRYPTION_KEY;

  const preCheck = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      user: true,
      items: { include: { product: true } },
      payments: { where: { status: "VERIFIED" } },
      supplierAttempts: true,
      refundRequests: {
        where: { status: { in: ["PENDING", "PROCESSING", "APPROVED", "PROCESSED", "UNCERTAIN"] } },
        select: { id: true }
      }
    }
  });

  if (!preCheck) {
    return { orderId, orderNumber: "UNKNOWN", status: "SKIPPED", reason: "Order not found" };
  }

  // HARD INVARIANT: Never contact supplier without verified payment
  if (preCheck.payments.length === 0) {
    throw new PaymentNotVerifiedError(orderId);
  }
  if (env.TINDIOVAULT_OWNER_PILOT && (
    adapter.mode !== "http" ||
    !ownerPilotOrderAllowed({ telegramId: preCheck.user.telegramId, totalXtr: preCheck.totalXtr, items: preCheck.items.map(i => ({ quantity: i.quantity, supplierProductId: i.product.supplierProductId, deliveryMode: i.product.deliveryMode, supplierCostUsd: Math.max(Number(i.unitSupplierCostUsd), Number(i.product.supplierCostDecimal)) })) }, env) ||
    !await ownerPilotHasGrant(prisma, orderId)
  )) {
    await prisma.order.updateMany({ where: { id: orderId, status: { in: ["PAID_VERIFIED", "FULFILLMENT_QUEUED"] } }, data: { requiresManualReview: true, failureReason: "Pilot purchase is not permitted; operator review required" } });
    return { orderId, orderNumber: preCheck.orderNumber, status: "SKIPPED", reason: "Pilot purchase requires review" };
  }

  // HARD INVARIANT: Never automatically retry an uncertain or in-flight purchase
  const hasUncertainAttempt = preCheck.supplierAttempts.some(
    (a) => a.status === "UNCERTAIN" || a.status === "IN_FLIGHT"
  );
  if (preCheck.status === "UNCERTAIN" || hasUncertainAttempt) {
    return {
      orderId,
      orderNumber: preCheck.orderNumber,
      status: "UNCERTAIN",
      reason: "Existing supplier attempt is uncertain or in-flight; automatic retry blocked"
    };
  }

  if (preCheck.requiresManualReview || preCheck.refundRequests.length > 0) {
    return {
      orderId,
      orderNumber: preCheck.orderNumber,
      status: "SKIPPED",
      reason:
        preCheck.refundRequests.length > 0
          ? "Order has an active or processed refund request"
          : "Order held for operator review"
    };
  }

  // Atomic state claim prevents concurrent duplicate worker processing
  const claimed = await prisma.order.updateMany({
    where: {
      id: orderId,
      status: { in: ["PAID_VERIFIED", "FULFILLMENT_QUEUED"] },
      requiresManualReview: false,
      refundRequests: {
        none: { status: { in: ["PENDING", "PROCESSING", "APPROVED", "PROCESSED", "UNCERTAIN"] } }
      }
    },
    data: { status: "SUPPLIER_PROCESSING" }
  });

  if (claimed.count === 0) {
    return {
      orderId,
      orderNumber: preCheck.orderNumber,
      status: "SKIPPED",
      reason: `Order already claimed or in terminal state (${preCheck.status})`
    };
  }

  const settings = await prisma.businessSetting.findUnique({ where: { id: "default" } });

  // Live HTTP safety gate: enforce all prerequisites before making ANY upstream POST
  if (adapter.mode === "http") {
    const hasDevSimPayment = preCheck.payments.some((p) =>
      p.telegramPaymentChargeId.startsWith("DEV-SIM-")
    );
    const firstItem = preCheck.items[0];
    const normalizedUsername = preCheck.user.username
      ? `@${preCheck.user.username.replace(/^@/, "")}`
      : "";
    const validBuyerInfo = /^@[A-Za-z0-9_]{1,32}$/.test(normalizedUsername);

    const liveAllowed =
      !hasDevSimPayment &&
      env.ENABLE_LIVE_SUPPLIER_PURCHASES &&
      env.SUPPLIER_API_DOCS_VERIFIED &&
      env.SUPPLIER_LIVE_CONTRACT_CONFIRMED &&
      env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED &&
      env.SUPPLIER_CURRENCY === "USD" &&
      Boolean(settings?.liveSupplierPurchasesEnabled) &&
      Number(settings?.supplierFxToUsd ?? 1) === 1 &&
      preCheck.items.length === 1 &&
      firstItem?.quantity === 1 &&
      validBuyerInfo &&
      Boolean(
        firstItem.product.resaleAuthorized &&
          firstItem.product.isActive &&
          !firstItem.product.supplierDeleted &&
          firstItem.product.supplierSource === "http" &&
          firstItem.product.deliveryMode !== "UNKNOWN"
      );

    if (!liveAllowed) {
      await prisma.order.update({
        where: { id: orderId },
        data: {
          status: "FAILED",
          requiresManualReview: true,
          failureReason:
            "Live supplier purchase prerequisites not met; held for operator review or refund"
        }
      });
      return {
        orderId,
        orderNumber: preCheck.orderNumber,
        status: "FAILED",
        reason: "Live supplier prerequisites not met"
      };
    }
  }

  const buyerInfo = preCheck.user.username
    ? `@${preCheck.user.username.replace(/^@/, "")}`
    : undefined;
  const minMarginPct = Number(settings?.minProfitMarginPct ?? 12);

  const deliveredBundles: Array<{
    itemId: string;
    sku: string;
    title: string;
    supplierOrderId: string | null;
    delivery: Record<string, unknown>;
  }> = [];
  const supplierOrderIds: string[] = [];
  const attemptSuccessIds: Array<{ attemptId: string; supplierOrderId: string | null; acceptedCostUsd: number }> = [];
  const mockStockUpdates: Array<{ productId: string; maxQty: number; decrement: number }> = [];
  let realizedSupplierCostUsd = 0;

  for (let idx = 0; idx < preCheck.items.length; idx++) {
    const item = preCheck.items[idx]!;
    const itemIdemKey = `${preCheck.idempotencyKey}:${item.id}`;

    const attempt = await prisma.supplierOrderAttempt.create({
      data: {
        orderId: preCheck.id,
        attemptNumber: preCheck.supplierAttempts.length + idx + 1,
        idempotencyKey: itemIdemKey,
        status: "IN_FLIGHT"
      }
    });

    // Allowable unit cost given retail XTR payout and configured minimum margin floor (no arbitrary +15%)
    const unitGrossUsd = roundMoney(item.unitPriceXtr * Number(preCheck.xtrUsdPayoutRate), 4);
    const maxCostForFloor = roundMoney(unitGrossUsd * (1 - minMarginPct / 100), 4);
    const expectedMaxUnitCostUsd =
      adapter.mode === "http"
        ? Math.min(Number(item.unitSupplierCostUsd), maxCostForFloor, env.TINDIOVAULT_OWNER_PILOT ? OWNER_PILOT_OBSERVED_COST_USD : Infinity)
        : Math.max(Number(item.unitSupplierCostUsd), maxCostForFloor);

    const supplierRes = await adapter.createOrder({
      idempotencyKey: itemIdemKey,
      internalOrderId: preCheck.id,
      supplierProductId: item.product.supplierProductId,
      quantity: item.quantity,
      expectedMaxUnitCostUsd,
      buyerInfo
    });

    if (supplierRes.outcome === "FULFILLED") {
      const itemCostUsd = roundMoney(supplierRes.unitCostDecimal * item.quantity, 4);
      realizedSupplierCostUsd += itemCostUsd;
      if (supplierRes.supplierOrderId) {
        supplierOrderIds.push(supplierRes.supplierOrderId);
      }

      attemptSuccessIds.push({
        attemptId: attempt.id,
        supplierOrderId: supplierRes.supplierOrderId,
        acceptedCostUsd: itemCostUsd
      });

      deliveredBundles.push({
        itemId: item.id,
        sku: item.skuSnapshot,
        title: item.productTitleSnapshot,
        supplierOrderId: supplierRes.supplierOrderId,
        delivery: supplierRes.deliveryPayload
      });

      if (adapter.mode === "mock" && !item.product.supplierStockUnlimited) {
        mockStockUpdates.push({
          productId: item.productId,
          maxQty: item.product.supplierStock,
          decrement: Math.min(item.product.supplierStock, item.quantity)
        });
      }
    } else if (supplierRes.outcome === "PROCESSING") {
      const acceptedCost =
        supplierRes.unitCostDecimal === undefined
          ? undefined
          : roundMoney(supplierRes.unitCostDecimal * item.quantity, 4);

      await prisma.$transaction(async (tx) => {
        await tx.supplierOrderAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "IN_FLIGHT",
            supplierOrderId: supplierRes.supplierOrderId,
            ...(acceptedCost !== undefined ? { acceptedCostUsd: acceptedCost } : {})
          }
        });
        await tx.order.update({
          where: { id: preCheck.id },
          data: {
            status: "SUPPLIER_PROCESSING",
            supplierOrderId: supplierRes.supplierOrderId
          }
        });
        await recordAuditLog(tx, {
          actorType: "SYSTEM",
          actorId: "fulfillment-worker",
          action: "ORDER_SUPPLIER_PENDING_MANUAL",
          targetType: "Order",
          targetId: preCheck.id,
          details: {
            orderNumber: preCheck.orderNumber,
            supplierOrderId: supplierRes.supplierOrderId
          }
        });
      });

      if (options.onAdminAlert) {
        await options.onAdminAlert({
          severity: "INFO",
          title: `Manual Fulfillment Pending: ${preCheck.orderNumber}`,
          message: `Supplier accepted order ${supplierRes.supplierOrderId} as pending_manual. Polling reconciliation active.`,
          orderId: preCheck.id,
          orderNumber: preCheck.orderNumber
        });
      }

      return {
        orderId: preCheck.id,
        orderNumber: preCheck.orderNumber,
        status: "SUPPLIER_PROCESSING"
      };
    } else if (supplierRes.outcome === "UNCERTAIN") {
      await prisma.$transaction(async (tx) => {
        await tx.supplierOrderAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "UNCERTAIN",
            supplierOrderId: supplierRes.supplierOrderId ?? null,
            httpStatus: supplierRes.httpStatus ?? null,
            errorCode: supplierRes.errorCode,
            errorMessage: supplierRes.errorMessage
          }
        });

        await tx.order.update({
          where: { id: preCheck.id },
          data: {
            status: "UNCERTAIN",
            supplierOrderId: supplierRes.supplierOrderId ?? preCheck.supplierOrderId,
            requiresManualReview: true,
            failureReason: `${supplierRes.errorCode}: ${supplierRes.errorMessage}`
          }
        });

        await recordAuditLog(tx, {
          actorType: "SYSTEM",
          actorId: "fulfillment-worker",
          action: "ORDER_MARKED_UNCERTAIN",
          targetType: "Order",
          targetId: preCheck.id,
          details: {
            orderNumber: preCheck.orderNumber,
            errorCode: supplierRes.errorCode
          }
        });
      });

      if (options.onAdminAlert) {
        await options.onAdminAlert({
          severity: "URGENT",
          title: `Uncertain Supplier Order: ${preCheck.orderNumber}`,
          message: `Supplier outcome is uncertain (${supplierRes.errorCode}). Auto-retry blocked; reconcile before retrying or refunding.`,
          orderId: preCheck.id,
          orderNumber: preCheck.orderNumber
        });
      }

      return {
        orderId: preCheck.id,
        orderNumber: preCheck.orderNumber,
        status: "UNCERTAIN",
        reason: supplierRes.errorMessage
      };
    } else {
      await prisma.$transaction(async (tx) => {
        await tx.supplierOrderAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "DEFINITIVE_FAILURE",
            httpStatus: supplierRes.httpStatus ?? null,
            errorCode: supplierRes.errorCode,
            errorMessage: supplierRes.errorMessage
          }
        });

        await tx.order.update({
          where: { id: preCheck.id },
          data: {
            status: "FAILED",
            requiresManualReview: true,
            failureReason: `${supplierRes.errorCode}: ${supplierRes.errorMessage}`
          }
        });

        await recordAuditLog(tx, {
          actorType: "SYSTEM",
          actorId: "fulfillment-worker",
          action: "ORDER_FULFILLMENT_FAILED",
          targetType: "Order",
          targetId: preCheck.id,
          details: {
            orderNumber: preCheck.orderNumber,
            errorCode: supplierRes.errorCode
          }
        });
      });

      if (options.onAdminAlert) {
        await options.onAdminAlert({
          severity: "WARNING",
          title: `Failed Order: ${preCheck.orderNumber}`,
          message: `Supplier rejected order (${supplierRes.errorCode}).`,
          orderId: preCheck.id,
          orderNumber: preCheck.orderNumber
        });
      }

      return {
        orderId: preCheck.id,
        orderNumber: preCheck.orderNumber,
        status: "FAILED",
        reason: supplierRes.errorMessage
      };
    }
  }

  // Encrypt immediately upon receipt and commit attempt success + delivery + status + notification atomically
  const encrypted = encryptDeliveryData({ items: deliveredBundles }, encryptionKey);
  const deliverySummary = deliveredBundles
    .map((b) => `${b.title} (${b.sku})`)
    .join("; ");
  const realizedRevenueUsd = Number(preCheck.estimatedGrossUsd);
  const realizedProfitUsd = roundMoney(realizedRevenueUsd - realizedSupplierCostUsd, 4);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    // Acquire customer -> order lock before touching product stock so workers share global lock order.
    await lockFinancialOrder(tx, preCheck.id);

    const cas = await tx.order.updateMany({
      where: { id: preCheck.id, status: "SUPPLIER_PROCESSING" },
      data: {
        status: "FULFILLED",
        supplierOrderId: supplierOrderIds.length ? supplierOrderIds.join(",") : null,
        fulfilledAt: now,
        requiresManualReview: false,
        realizedRevenueUsd,
        realizedSupplierCostUsd: roundMoney(realizedSupplierCostUsd, 4),
        realizedRefundUsd: 0,
        realizedProfitUsd
      }
    });
    if (cas.count !== 1) {
      throw new Error("Order changed concurrently while committing fulfillment");
    }

    for (const s of attemptSuccessIds) {
      await tx.supplierOrderAttempt.update({
        where: { id: s.attemptId },
        data: {
          status: "SUCCEEDED",
          supplierOrderId: s.supplierOrderId,
          acceptedCostUsd: s.acceptedCostUsd,
          responseRedacted: redactSecrets({
            supplierOrderId: s.supplierOrderId,
            deliverySummary
          }) as Prisma.InputJsonValue
        }
      });
    }

    for (const stk of mockStockUpdates) {
      if (stk.decrement > 0) {
        await tx.product.updateMany({
          where: { id: stk.productId, supplierStock: { gte: stk.decrement } },
          data: { supplierStock: { decrement: stk.decrement } }
        });
      }
    }

    await tx.orderDelivery.create({
      data: {
        orderId: preCheck.id,
        encryptedPayload: encrypted.encryptedPayload,
        encryptionIv: encrypted.encryptionIv,
        encryptionAuthTag: encrypted.encryptionAuthTag,
        keyVersion: encrypted.keyVersion,
        deliverySummary,
        deliveredAt: now
      }
    });

    await tx.deliveryNotification.upsert({
      where: { orderId: preCheck.id },
      update: {},
      create: { orderId: preCheck.id, telegramId: preCheck.user.telegramId }
    });

    await recordAuditLog(tx, {
      actorType: "SYSTEM",
      actorId: "fulfillment-worker",
      action: "ORDER_FULFILLED",
      targetType: "Order",
      targetId: preCheck.id,
      details: {
        orderNumber: preCheck.orderNumber,
        supplierOrderIds,
        realizedProfitUsd
      }
    });
  });

  if (options.onCustomerDelivered) {
    await options.onCustomerDelivered({
      telegramId: preCheck.user.telegramId,
      orderNumber: preCheck.orderNumber,
      deliverySummary,
      decryptedItems: deliveredBundles.map((b) => ({ title: b.title, delivery: b.delivery }))
    });
  }

  return {
    orderId: preCheck.id,
    orderNumber: preCheck.orderNumber,
    status: "FULFILLED",
    deliverySummary
  };
}

export async function reconcileOrderWithSupplier(
  prisma: PrismaClient,
  adapter: SupplierAdapter,
  orderId: string,
  options: { encryptionKey?: string } = {}
): Promise<{
  orderId: string;
  orderNumber: string;
  previousStatus: string;
  newStatus: string;
  reconciled: boolean;
  message: string;
}> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      user: { select: { telegramId: true } },
      items: { include: { product: { select: { supplierSource: true } } } },
      supplierAttempts: { orderBy: { attemptNumber: "desc" } },
      delivery: true
    }
  });

  if (!order) {
    throw new Error("Order not found");
  }
  if (order.status !== "UNCERTAIN" && order.status !== "SUPPLIER_PROCESSING") {
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      previousStatus: order.status,
      newStatus: order.status,
      reconciled: false,
      message: `Order status ${order.status} does not require reconciliation`
    };
  }

  const env = getEnv();
  const encryptionKey = options.encryptionKey ?? env.DELIVERY_ENCRYPTION_KEY;
  if (order.items.some((item) => item.product.supplierSource !== adapter.mode)) {
    await prisma.order.update({
      where: { id: order.id },
      data: { requiresManualReview: true }
    });
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      previousStatus: order.status,
      newStatus: order.status,
      reconciled: false,
      message: "Supplier adapter mode does not match product provenance; operator review required"
    };
  }
  if (adapter.mode === "http" && order.items.length !== 1) {
    await prisma.order.update({
      where: { id: order.id },
      data: { requiresManualReview: true }
    });
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      previousStatus: order.status,
      newStatus: order.status,
      reconciled: false,
      message: "Multi-item live supplier reconciliation unsupported; operator review required"
    };
  }

  const unresolvedAttempts = order.supplierAttempts.filter(
    (a) => a.status === "IN_FLIGHT" || a.status === "UNCERTAIN"
  );
  const distinctUnresolvedRefs = new Set(
    unresolvedAttempts.map((a) => a.supplierOrderId).filter((ref): ref is string => Boolean(ref))
  );
  if (distinctUnresolvedRefs.size > 1) {
    await prisma.order.update({
      where: { id: order.id },
      data: { requiresManualReview: true }
    });
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      previousStatus: order.status,
      newStatus: order.status,
      reconciled: false,
      message: "Multiple conflicting supplier references on unresolved attempts; operator review required"
    };
  }

  const attempt = unresolvedAttempts[0] ?? order.supplierAttempts[0];
  const supplierRef = attempt?.supplierOrderId ?? order.supplierOrderId ?? undefined;
  const lookupIdem = attempt?.idempotencyKey ?? `${order.idempotencyKey}:${order.items[0]?.id ?? ""}`;

  if (adapter.mode === "http" && !supplierRef) {
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      previousStatus: order.status,
      newStatus: order.status,
      reconciled: false,
      message: "No supplier reference recorded; operator manual portal review required"
    };
  }
  if (supplierRef) {
    const duplicateOrderCount = await prisma.order.count({
      where: {
        id: { not: order.id },
        OR: [
          { supplierOrderId: supplierRef },
          { supplierAttempts: { some: { supplierOrderId: supplierRef } } }
        ]
      }
    });
    if (duplicateOrderCount > 0) {
      await prisma.order.update({
        where: { id: order.id },
        data: { requiresManualReview: true }
      });
      return {
        orderId: order.id,
        orderNumber: order.orderNumber,
        previousStatus: order.status,
        newStatus: order.status,
        reconciled: false,
        message: "Duplicate supplier order reference across multiple orders; incident review required"
      };
    }
  }

  const statusRes = await adapter.getOrderStatus({
    supplierOrderId: supplierRef,
    idempotencyKey: lookupIdem
  });

  if (statusRes.status === "FULFILLED" && statusRes.deliveryPayload) {
    const firstItem = order.items[0];
    const bundle = {
      items: [
        {
          itemId: firstItem?.id ?? "reconciled",
          sku: firstItem?.skuSnapshot ?? "SKU",
          title: firstItem?.productTitleSnapshot ?? order.orderNumber,
          supplierOrderId: statusRes.supplierOrderId ?? supplierRef ?? null,
          delivery: statusRes.deliveryPayload
        }
      ]
    };
    const encrypted = encryptDeliveryData(bundle, encryptionKey);
    const realizedRevenueUsd = Number(order.estimatedGrossUsd);
    const fallbackCost =
      attempt?.acceptedCostUsd !== null && attempt?.acceptedCostUsd !== undefined
        ? Number(attempt.acceptedCostUsd)
        : Number(firstItem?.unitSupplierCostUsd ?? 0) * (firstItem?.quantity ?? 1);
    const realizedSupplierCostUsd = roundMoney(
      statusRes.unitCostDecimal !== undefined
        ? statusRes.unitCostDecimal * (firstItem?.quantity ?? 1)
        : fallbackCost,
      4
    );
    const realizedProfitUsd = roundMoney(realizedRevenueUsd - realizedSupplierCostUsd, 4);

    const committed = await prisma.$transaction(async (tx) => {
      await lockFinancialOrder(tx, order.id);
      const cas = await tx.order.updateMany({
        where: { id: order.id, status: { in: ["UNCERTAIN", "SUPPLIER_PROCESSING"] } },
        data: {
          status: "FULFILLED",
          supplierOrderId: statusRes.supplierOrderId ?? order.supplierOrderId,
          fulfilledAt: new Date(),
          requiresManualReview: false,
          failureReason: null,
          realizedRevenueUsd,
          realizedSupplierCostUsd,
          realizedRefundUsd: 0,
          realizedProfitUsd
        }
      });

      if (cas.count === 0) {
        return false;
      }

      if (!order.delivery) {
        await tx.orderDelivery.create({
          data: {
            orderId: order.id,
            encryptedPayload: encrypted.encryptedPayload,
            encryptionIv: encrypted.encryptionIv,
            encryptionAuthTag: encrypted.encryptionAuthTag,
            keyVersion: encrypted.keyVersion,
            deliverySummary: statusRes.deliverySummary ?? "Reconciled digital delivery"
          }
        });
      }

      if (attempt) {
        await tx.supplierOrderAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "RECONCILED_SUCCEEDED",
            supplierOrderId: statusRes.supplierOrderId ?? attempt.supplierOrderId,
            acceptedCostUsd: realizedSupplierCostUsd
          }
        });
      }

      await tx.deliveryNotification.upsert({
        where: { orderId: order.id },
        update: {},
        create: { orderId: order.id, telegramId: order.user.telegramId }
      });

      await recordAuditLog(tx, {
        actorType: "SYSTEM",
        actorId: "reconciliation-job",
        action: "ORDER_RECONCILED_FULFILLED",
        targetType: "Order",
        targetId: order.id,
        details: {
          orderNumber: order.orderNumber,
          supplierOrderId: statusRes.supplierOrderId ?? null
        }
      });

      return true;
    });

    if (!committed) {
      return {
        orderId: order.id,
        orderNumber: order.orderNumber,
        previousStatus: order.status,
        newStatus: order.status,
        reconciled: false,
        message: "Order already reconciled concurrently"
      };
    }

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      previousStatus: order.status,
      newStatus: "FULFILLED",
      reconciled: true,
      message: "Supplier confirmed order was fulfilled; encrypted delivery saved"
    };
  }

  if (statusRes.status === "FAILED") {
    const committed = await prisma.$transaction(async (tx) => {
      await lockFinancialOrder(tx, order.id);
      const cas = await tx.order.updateMany({
        where: { id: order.id, status: { in: ["UNCERTAIN", "SUPPLIER_PROCESSING"] } },
        data: {
          status: "FAILED",
          requiresManualReview: true,
          failureReason: statusRes.reason ?? "Reconciled as FAILED by supplier"
        }
      });
      if (cas.count !== 1) return false;
      if (attempt) {
        await tx.supplierOrderAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "RECONCILED_FAILED",
            errorMessage: statusRes.reason ?? "Supplier confirmed failure"
          }
        });
      }
      await recordAuditLog(tx, {
        actorType: "SYSTEM",
        actorId: "reconciliation-job",
        action: "ORDER_RECONCILED_FAILED",
        targetType: "Order",
        targetId: order.id,
        details: { orderNumber: order.orderNumber, reason: statusRes.reason }
      });
      return true;
    });

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      previousStatus: order.status,
      newStatus: committed ? "FAILED" : order.status,
      reconciled: committed,
      message: committed
        ? "Supplier confirmed order failed; eligible for safe refund"
        : "Order changed concurrently; refresh before acting"
    };
  }

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    previousStatus: order.status,
    newStatus: order.status,
    reconciled: false,
    message:
      statusRes.reason ??
      `Supplier status is ${statusRes.status}; remaining in ${order.status} for review`
  };
}

export async function getDecryptedDeliveryForCustomer(
  prisma: PrismaClient,
  params: { orderId: string; userId: string; encryptionKey?: string }
) {
  const order = await prisma.order.findFirst({
    where: { id: params.orderId, userId: params.userId, status: "FULFILLED" },
    include: { delivery: true }
  });

  if (!order || order.status !== "FULFILLED" || !order.delivery) {
    return null;
  }

  const key = params.encryptionKey ?? getEnv().DELIVERY_ENCRYPTION_KEY;
  const plaintext = decryptDeliveryData(
    {
      encryptedPayload: order.delivery.encryptedPayload,
      encryptionIv: order.delivery.encryptionIv,
      encryptionAuthTag: order.delivery.encryptionAuthTag,
      keyVersion: order.delivery.keyVersion
    },
    key
  );

  if (!order.delivery.viewedByCustomerAt) {
    await prisma.orderDelivery.update({
      where: { id: order.delivery.id },
      data: { viewedByCustomerAt: new Date() }
    });
  }

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    deliverySummary: order.delivery.deliverySummary,
    deliveredAt: order.delivery.deliveredAt,
    payload: JSON.parse(plaintext) as {
      items: Array<{ title: string; sku: string; delivery: Record<string, unknown> }>;
    }
  };
}
