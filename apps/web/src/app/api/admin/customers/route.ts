import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "customers:read");
  if (auth.error) return auth.error;

  const search = req.nextUrl.searchParams.get("search")?.trim();
  const customers = await getPrisma().user.findMany({
    where: search
      ? {
          OR: [
            { telegramId: { contains: search } },
            { username: { contains: search, mode: "insensitive" } },
            { firstName: { contains: search, mode: "insensitive" } }
          ]
        }
      : undefined,
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      orders: {
        where: { status: { notIn: ["AWAITING_PAYMENT", "EXPIRED"] } },
        select: { totalXtr: true, status: true }
      }
    }
  });

  return NextResponse.json({
    ok: true,
    customers: customers.map((c) => ({
      id: c.id,
      telegramId: c.telegramId,
      username: c.username,
      firstName: c.firstName,
      lastName: c.lastName,
      acceptedTermsAt: c.acceptedTermsAt,
      isBlocked: c.isBlocked,
      blockReason: c.blockReason,
      createdAt: c.createdAt,
      ordersCount: c.orders.length,
      totalSpentXtr: c.orders.reduce((s, o) => s + o.totalXtr, 0)
    }))
  }, { headers: NO_STORE_HEADERS });
}

const blockSchema = z.object({
  userId: z.string().min(1),
  isBlocked: z.boolean(),
  blockReason: z.string().max(240).optional().nullable()
});

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminSession(req, "customers:moderate");
  if (auth.error) return auth.error;

  try {
    const rawBody = await readBoundedJson(req, 16 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = blockSchema.parse(rawBody.data);
    const prisma = getPrisma();
    const updated = await prisma.user.update({
      where: { id: body.userId },
      data: {
        isBlocked: body.isBlocked,
        blockReason: body.isBlocked ? (body.blockReason ?? "Suspended by admin") : null
      },
      select: { id: true, telegramId: true, isBlocked: true, blockReason: true }
    });

    await recordAuditLog(prisma, {
      actorType: "ADMIN",
      actorId: auth.session.sub,
      actorRole: auth.session.role,
      action: body.isBlocked ? "CUSTOMER_BLOCKED" : "CUSTOMER_UNBLOCKED",
      targetType: "User",
      targetId: updated.id,
      details: { telegramId: updated.telegramId, blockReason: updated.blockReason }
    });

    return NextResponse.json({ ok: true, customer: updated }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(400, "CUSTOMER_ERROR", err instanceof Error ? err.message : "Update failed");
  }
}
