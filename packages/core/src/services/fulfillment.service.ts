import type { Prisma, PrismaClient } from "@tindiovault/db";
import { decryptDeliveryData, encryptDeliveryData } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
import { roundMoney } from "../pricing/pricing-engine.js";
import { redactSecrets } from "../security/redact.js";
import type { SupplierAdapter } from "../supplier/types.js";
import { recordAuditLog } from "./audit.service.js";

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
      supplierAttempts: true
    }
  });

  if (!preCheck) {
    return { orderId, orderNumber: "UNKNOWN", status: "SKIPPED", reason: "Order not found" };
  }

  // HARD INVARIANT: Never contact supplier without verified payment
  if (preCheck.payments.length === 0) {
    throw new PaymentNotVerifiedError(orderId);
  }

  // HARD INVARIANT: Never automatically retry an uncertain purchase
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

  // Atomic state claim prevents concurrent duplicate worker processing
  const claimed = await prisma.order.updateMany({
    where: {
      id: orderId,
      status: { in: ["PAID_VERIFIED", "FULFILLMENT_QUEUED"] }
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

  // Safety gate: if adapter is HTTP, verify live supplier purchases are explicitly enabled
  if (adapter.mode === "http") {
    const settings = await prisma.businessSetting.findUnique({ where: { id: "default" } });
    if (!env.ENABLE_LIVE_SUPPLIER_PURCHASES || !settings?.liveSupplierPurchasesEnabled) {
      await prisma.order.update({
        where: { id: orderId },
        data: {
          status: "FAILED",
          requiresManualReview: true,
          failureReason: "Live supplier purchases are disabled in safety configuration"
        }
      });
      return {
        orderId,
        orderNumber: preCheck.orderNumber,
        status: "FAILED",
        reason: "Live supplier purchases disabled"
      };
    }
  }

  const deliveredBundles: Array<{
    itemId: string;
    sku: string;
    title: string;
    supplierOrderId: string;
    delivery: Record<string, unknown>;
  }> = [];
  const supplierOrderIds: string[] = [];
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

    const supplierRes = await adapter.createOrder({
      idempotencyKey: itemIdemKey,
      internalOrderId: preCheck.id,
      supplierProductId: item.product.supplierProductId,
      quantity: item.quantity,
      expectedMaxUnitCostUsd: Number(item.unitSupplierCostUsd) * 1.15
    });

    if (supplierRes.outcome === "FULFILLED") {
      await prisma.supplierOrderAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "SUCCEEDED",
          supplierOrderId: supplierRes.supplierOrderId,
          responseRedacted: redactSecrets({
            supplierOrderId: supplierRes.supplierOrderId,
            deliverySummary: supplierRes.deliverySummary
          }) as Prisma.InputJsonValue
        }
      });

      supplierOrderIds.push(supplierRes.supplierOrderId);
      realizedSupplierCostUsd += roundMoney(supplierRes.unitCostDecimal * item.quantity, 4);
      deliveredBundles.push({
        itemId: item.id,
        sku: item.skuSnapshot,
        title: item.productTitleSnapshot,
        supplierOrderId: supplierRes.supplierOrderId,
        delivery: supplierRes.deliveryPayload
      });

      await prisma.product.update({
        where: { id: item.productId },
        data: {
          supplierStock: {
            decrement: Math.min(item.product.supplierStock, item.quantity)
          }
        }
      });
    } else if (supplierRes.outcome === "PROCESSING") {
      await prisma.supplierOrderAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "IN_FLIGHT",
          supplierOrderId: supplierRes.supplierOrderId
        }
      });
      await prisma.order.update({
        where: { id: preCheck.id },
        data: {
          status: "SUPPLIER_PROCESSING",
          supplierOrderId: supplierRes.supplierOrderId
        }
      });
      return {
        orderId: preCheck.id,
        orderNumber: preCheck.orderNumber,
        status: "SUPPLIER_PROCESSING"
      };
    } else if (supplierRes.outcome === "UNCERTAIN") {
      await prisma.supplierOrderAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "UNCERTAIN",
          supplierOrderId: supplierRes.supplierOrderId ?? null,
          httpStatus: supplierRes.httpStatus ?? null,
          errorCode: supplierRes.errorCode,
          errorMessage: supplierRes.errorMessage
        }
      });

      await prisma.order.update({
        where: { id: preCheck.id },
        data: {
          status: "UNCERTAIN",
          supplierOrderId: supplierRes.supplierOrderId ?? preCheck.supplierOrderId,
          requiresManualReview: true,
          failureReason: `${supplierRes.errorCode}: ${supplierRes.errorMessage}`
        }
      });

      await recordAuditLog(prisma, {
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
      // DEFINITIVE_FAILURE
      await prisma.supplierOrderAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "DEFINITIVE_FAILURE",
          httpStatus: supplierRes.httpStatus ?? null,
          errorCode: supplierRes.errorCode,
          errorMessage: supplierRes.errorMessage
        }
      });

      await prisma.order.update({
        where: { id: preCheck.id },
        data: {
          status: "FAILED",
          requiresManualReview: true,
          failureReason: `${supplierRes.errorCode}: ${supplierRes.errorMessage}`
        }
      });

      await recordAuditLog(prisma, {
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

      if (options.onAdminAlert) {
        await options.onAdminAlert({
          severity: "WARNING",
          title: `Failed Order: ${preCheck.orderNumber}`,
          message: `Supplier rejected order (${supplierRes.errorCode}: ${supplierRes.errorMessage}).`,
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

  const encrypted = encryptDeliveryData({ items: deliveredBundles }, encryptionKey);
  const deliverySummary = deliveredBundles
    .map((b) => `${b.title} (${b.sku})`)
    .join("; ");
  const realizedRevenueUsd = Number(preCheck.estimatedGrossUsd);
  const realizedProfitUsd = roundMoney(realizedRevenueUsd - realizedSupplierCostUsd, 4);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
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

    await tx.order.update({
      where: { id: preCheck.id },
      data: {
        status: "FULFILLED",
        supplierOrderId: supplierOrderIds.join(","),
        fulfilledAt: now,
        requiresManualReview: false,
        realizedRevenueUsd,
        realizedSupplierCostUsd: roundMoney(realizedSupplierCostUsd, 4),
        realizedRefundUsd: 0,
        realizedProfitUsd
      }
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
      items: true,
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
  const attempt = order.supplierAttempts[0];
  const lookupIdem = attempt?.idempotencyKey ?? `${order.idempotencyKey}:${order.items[0]?.id ?? ""}`;

  const statusRes = await adapter.getOrderStatus({
    supplierOrderId: attempt?.supplierOrderId ?? order.supplierOrderId ?? undefined,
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
          supplierOrderId: statusRes.supplierOrderId ?? "RECONCILED",
          delivery: statusRes.deliveryPayload
        }
      ]
    };
    const encrypted = encryptDeliveryData(bundle, encryptionKey);
    const realizedRevenueUsd = Number(order.estimatedGrossUsd);
    const realizedSupplierCostUsd = roundMoney(
      (statusRes.unitCostDecimal ?? Number(firstItem?.unitSupplierCostUsd ?? 0)) *
        (firstItem?.quantity ?? 1),
      4
    );
    const realizedProfitUsd = roundMoney(realizedRevenueUsd - realizedSupplierCostUsd, 4);

    await prisma.$transaction(async (tx) => {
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
            supplierOrderId: statusRes.supplierOrderId ?? attempt.supplierOrderId
          }
        });
      }

      await tx.order.update({
        where: { id: order.id },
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

      await recordAuditLog(tx, {
        actorType: "SYSTEM",
        actorId: "reconciliation-job",
        action: "ORDER_RECONCILED_FULFILLED",
        targetType: "Order",
        targetId: order.id,
        details: { orderNumber: order.orderNumber, supplierOrderId: statusRes.supplierOrderId }
      });
    });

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
    await prisma.$transaction(async (tx) => {
      if (attempt) {
        await tx.supplierOrderAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "RECONCILED_FAILED",
            errorMessage: statusRes.reason ?? "Supplier confirmed failure"
          }
        });
      }
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: "FAILED",
          requiresManualReview: true,
          failureReason: statusRes.reason ?? "Reconciled as FAILED by supplier"
        }
      });
      await recordAuditLog(tx, {
        actorType: "SYSTEM",
        actorId: "reconciliation-job",
        action: "ORDER_RECONCILED_FAILED",
        targetType: "Order",
        targetId: order.id,
        details: { orderNumber: order.orderNumber, reason: statusRes.reason }
      });
    });

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      previousStatus: order.status,
      newStatus: "FAILED",
      reconciled: true,
      message: "Supplier confirmed order failed; eligible for safe refund"
    };
  }

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    previousStatus: order.status,
    newStatus: order.status,
    reconciled: false,
    message: `Supplier status is ${statusRes.status}; remaining in ${order.status} for manual review`
  };
}

export async function getDecryptedDeliveryForCustomer(
  prisma: PrismaClient,
  params: { orderId: string; userId: string; encryptionKey?: string }
) {
  const order = await prisma.order.findFirst({
    where: { id: params.orderId, userId: params.userId },
    include: { delivery: true }
  });

  if (!order || !order.delivery) {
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
