import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@tindiovault/core";
import { getPrisma, type OrderStatus } from "@tindiovault/db";
import { jsonError, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "orders:read");
  if (auth.error) return auth.error;

  const statusParam = req.nextUrl.searchParams.get("status");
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
      include: {
        user: { select: { telegramId: true, username: true, firstName: true } },
        items: true,
        payments: true,
        supplierAttempts: { orderBy: { attemptNumber: "desc" } },
        delivery: {
          select: { id: true, deliverySummary: true, deliveredAt: true, viewedByCustomerAt: true }
        }
      }
    }),
    prisma.duplicatePaymentReview.findMany({
      where: { resolvedAt: null },
      orderBy: { createdAt: "desc" },
      take: 50
    })
  ]);

  return NextResponse.json({ ok: true, orders, duplicateReviews });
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
    const body = reviewSchema.parse(await req.json());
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

    return NextResponse.json({ ok: true, order: updated });
  } catch (err) {
    return jsonError(400, "ORDER_REVIEW_ERROR", err instanceof Error ? err.message : "Failed");
  }
}
