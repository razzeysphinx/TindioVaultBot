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
import { jsonError, requireMiniAppUser } from "@/lib/server-auth";

const bodySchema = z.object({
  orderId: z.string().min(1)
});

export async function POST(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  try {
    const body = bodySchema.parse(await req.json());
    const prisma = getPrisma();
    const env = getEnv();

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
      include: {
        items: true,
        delivery: {
          select: { id: true, deliverySummary: true, deliveredAt: true }
        }
      }
    });

    return NextResponse.json({
      ok: true,
      alreadyProcessed: payment.alreadyProcessed,
      order: updatedOrder
    });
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
