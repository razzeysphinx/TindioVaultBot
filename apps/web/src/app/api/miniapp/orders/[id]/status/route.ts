import { NextResponse, type NextRequest } from "next/server";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireMiniAppUser } from "@/lib/server-auth";

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;
  const { id } = await context.params;
  const order = await getPrisma().order.findFirst({
    where: { id, userId: auth.user.id },
    select: { id: true, orderNumber: true, status: true, paidAt: true, expiresAt: true, totalXtr: true }
  });
  if (!order) return jsonError(404, "NOT_FOUND", "Order not found");
  return NextResponse.json({ ok: true, order }, { headers: { "Cache-Control": "private, no-store" } });
}
