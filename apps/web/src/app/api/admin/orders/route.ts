import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recordAuditLog, redactString } from "@tindiovault/core";
import { getPrisma, OrderStatus } from "@tindiovault/db";
import { jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "orders:read");
  if (auth.error) return auth.error;

  const statusParam = req.nextUrl.searchParams.get("status");
  if (statusParam && statusParam !== "ALL" && !Object.values(OrderStatus).includes(statusParam as OrderStatus)) {
    return jsonError(400, "INVALID_ORDER_STATUS", "Choose a valid order status.");
  }
  const reviewOnly = req.nextUrl.searchParams.get("reviewOnly") === "true";
  const prisma = getPrisma();

  const [orders, duplicateReviews] = await Promise.all([
    prisma.order.findMany({
      where: {
        ...(reviewOnly ? { requiresManualReview: true } : {}),
        ...(statusParam && statusParam !== "ALL" ? { status: statusParam as OrderStatus } : {})
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true, orderNumber: true, status: true, source: true, totalXtr: true,
        estimatedProfitUsd: true, realizedSupplierCostUsd: true, realizedProfitUsd: true,
        requiresManualReview: true, failureReason: true, supplierOrderId: true, createdAt: true,
        user: { select: { telegramId: true, username: true, firstName: true } },
        items: { select: { id: true, productTitleSnapshot: true, deliveryModeSnapshot: true, quantity: true } },
        supplierAttempts: {
          orderBy: { attemptNumber: "desc" },
          select: { id: true, attemptNumber: true, status: true, supplierOrderId: true,
            acceptedCostUsd: true, errorCode: true, errorMessage: true }
        }
      }
    }),
    prisma.duplicatePaymentReview.findMany({
      where: { resolvedAt: null },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { telegramChargeId: true, orderId: true, telegramId: true, amountXtr: true, createdAt: true }
    })
  ]);

  return NextResponse.json({ ok: true, orders: orders.map(order => ({
    ...order,
    failureReason: order.failureReason ? redactString(order.failureReason) : null,
    supplierAttempts: order.supplierAttempts.map(attempt => ({
      ...attempt, errorMessage: attempt.errorMessage ? redactString(attempt.errorMessage) : null
    }))
  })), duplicateReviews }, { headers: { "Cache-Control": "private, no-store" } });
}

const reviewSchema = z.object({
  orderId: z.string().min(1),
  reviewNote: z.string().min(3).max(400),
  clearManualReview: z.boolean().default(true)
});

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminSession(req, "orders:reconcile");
  if (auth.error) return auth.error;

  try {
    const rawBody = await readBoundedJson(req, 16 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = reviewSchema.parse(rawBody.data);
    const prisma = getPrisma();
    const updated = await prisma.order.update({
      where: { id: body.orderId },
      data: {
        requiresManualReview: !body.clearManualReview,
        reviewedByAdminId: auth.session.sub,
        reviewedAt: new Date(),
        reviewNote: body.reviewNote
      }
    });

    await recordAuditLog(prisma, {
      actorType: "ADMIN",
      actorId: auth.session.sub,
      actorRole: auth.session.role,
      action: "ORDER_MANUALLY_REVIEWED",
      targetType: "Order",
      targetId: updated.id,
      details: { orderNumber: updated.orderNumber, reviewNote: body.reviewNote }
    });

    return NextResponse.json({ ok: true, order: { id: updated.id, orderNumber: updated.orderNumber,
      status: updated.status, requiresManualReview: updated.requiresManualReview, reviewedAt: updated.reviewedAt
    } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return jsonError(400, "ORDER_REVIEW_ERROR", err instanceof Error ? err.message : "Failed");
  }
}
