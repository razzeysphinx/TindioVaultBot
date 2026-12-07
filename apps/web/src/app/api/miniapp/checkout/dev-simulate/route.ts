import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  PaymentVerificationError,
  createSupplierAdapter,
  getEnv,
  processOrderFulfillment,
  simulateDevPaymentForOrder
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, jsonError, readBoundedJson, requireMiniAppUser } from "@/lib/server-auth";

const bodySchema = z.object({
  orderId: z.string().min(1)
});

export async function POST(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  try {
    const env = getEnv();
    if (
      env.NODE_ENV === "production" ||
      env.ENABLE_LIVE_PAYMENTS ||
      env.ENABLE_LIVE_SUPPLIER_PURCHASES ||
      env.SUPPLIER_ADAPTER_MODE !== "mock"
    ) {
      return jsonError(
        403,
        "DEV_SIM_DISABLED",
        "Simulated payment is strictly disabled outside mock non-production environments"
      );
    }

    const rawBody = await readBoundedJson(req, 16 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = bodySchema.parse(rawBody.data);
    const prisma = getPrisma();

    const payment = await simulateDevPaymentForOrder(prisma, {
      orderId: body.orderId,
      telegramId: auth.user.telegramId,
      dispatchFulfillment: async (orderId) => {
        if (env.QUEUE_MODE === "bullmq") {
          const { dispatchOrderFulfillment } = await import("@tindiovault/worker");
          await dispatchOrderFulfillment(orderId);
        } else {
          await processOrderFulfillment(prisma, createSupplierAdapter(), orderId);
        }
      }
    });

    const updatedOrder = await prisma.order.findUnique({
      where: { id: payment.orderId },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        source: true,
        totalXtr: true,
        createdAt: true,
        paidAt: true,
        fulfilledAt: true,
        items: {
          select: {
            id: true,
            productTitleSnapshot: true,
            skuSnapshot: true,
            deliveryModeSnapshot: true,
            quantity: true,
            unitPriceXtr: true,
            lineTotalXtr: true
          }
        },
        delivery: {
          select: { id: true, deliverySummary: true, deliveredAt: true }
        }
      }
    });

    return NextResponse.json({
      ok: true,
      alreadyProcessed: payment.alreadyProcessed,
      order: updatedOrder
    }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    if (err instanceof PaymentVerificationError) {
      return jsonError(400, err.code, err.message);
    }
    return jsonError(
      400,
      "DEV_PAYMENT_ERROR",
      err instanceof Error ? err.message : "Dev payment simulation failed"
    );
  }
}
