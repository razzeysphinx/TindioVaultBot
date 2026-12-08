import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requestOrderRefund } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, enforceRateLimit, jsonError, readBoundedJson, requireMiniAppUser } from "@/lib/server-auth";

const refundSchema = z.object({
  reason: z.string().min(5).max(500)
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;
  const limited=await enforceRateLimit(`refund:${auth.user.id}`,10,60_000);
  if(limited)return limited;

  try {
    const { id } = await context.params;
    const rawBody = await readBoundedJson(req, 16 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = refundSchema.parse(rawBody.data);
    const refund = await requestOrderRefund(getPrisma(), {
      orderId: id,
      userId: auth.user.id,
      reason: body.reason
    });
    return NextResponse.json(
      { ok: true, refund: { id: refund.id, status: refund.status, requestedXtr: refund.requestedXtr } },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return jsonError(400, "REFUND_ERROR", err instanceof Error ? err.message : "Refund failed");
  }
}
