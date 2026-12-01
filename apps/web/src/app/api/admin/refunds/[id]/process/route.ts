import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  ForbiddenError,
  getEnv,
  isLivePaymentsEnabled,
  processRefundRequest
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireAdminSession } from "@/lib/server-auth";

const processSchema = z.object({
  approve: z.boolean(),
  adminNote: z.string().max(300).optional()
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminSession(req, "refunds:process");
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const body = processSchema.parse(await req.json());
    const prisma = getPrisma();
    const env = getEnv();
    const livePaymentsEnabled = await isLivePaymentsEnabled(prisma);

    const updated = await processRefundRequest(prisma, {
      refundRequestId: id,
      adminId: auth.session.sub,
      adminRole: auth.session.role,
      approve: body.approve,
      adminNote: body.adminNote,
      livePaymentsEnabled,
      telegramRefundFn: async (telegramUserId, telegramPaymentChargeId) => {
        const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/refundStarPayment`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user_id: Number(telegramUserId),
            telegram_payment_charge_id: telegramPaymentChargeId
          }),
          signal: AbortSignal.timeout(8000)
        });
        const json = (await res.json()) as { ok: boolean; description?: string };
        if (!res.ok || !json.ok) {
          throw new Error(json.description ?? "Telegram refundStarPayment API call failed");
        }
      }
    });

    return NextResponse.json({ ok: true, refund: updated });
  } catch (err) {
    if (err instanceof ForbiddenError) {
      return jsonError(403, "FORBIDDEN", err.message);
    }
    return jsonError(400, "REFUND_PROCESS_ERROR", err instanceof Error ? err.message : "Failed");
  }
}
