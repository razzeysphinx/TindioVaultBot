import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requestOrderRefund } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireMiniAppUser } from "@/lib/server-auth";

const refundSchema = z.object({
  reason: z.string().min(5).max(500)
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const body = refundSchema.parse(await req.json());
    const refund = await requestOrderRefund(getPrisma(), {
      orderId: id,
      userId: auth.user.id,
      reason: body.reason
    });
    return NextResponse.json({ ok: true, refund });
  } catch (err) {
    return jsonError(400, "REFUND_ERROR", err instanceof Error ? err.message : "Refund failed");
  }
}
