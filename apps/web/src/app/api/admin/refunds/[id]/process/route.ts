import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  ForbiddenError,
  getEnv,
  isLivePaymentsEnabled,
  processRefundRequest
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

const processSchema = z.object({
  approve: z.boolean(),
  adminNote: z.string().max(300).optional(),
  allowPartialMultiItemOverride: z.boolean().optional()
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminSession(req, "refunds:process");
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const rawBody = await readBoundedJson(req, 16 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = processSchema.parse(rawBody.data);
    const prisma = getPrisma();
    const env = getEnv();
    // Refunds must stay operational whenever ENABLE_LIVE_PAYMENTS is configured, even if new sales are paused
    const canRefundLiveStars =
      env.ENABLE_LIVE_PAYMENTS || (await isLivePaymentsEnabled(prisma));

    const updated = await processRefundRequest(prisma, {
      refundRequestId: id,
      adminId: auth.session.sub,
      adminRole: auth.session.role,
      approve: body.approve,
      adminNote: body.adminNote,
      allowPartialMultiItemOverride: body.allowPartialMultiItemOverride,
      livePaymentsEnabled: canRefundLiveStars,
      telegramRefundFn: async (telegramUserId, telegramPaymentChargeId) => {
        const uid = Number(telegramUserId);
        if (!Number.isSafeInteger(uid) || uid <= 0) {
          throw new Error("Invalid Telegram user id");
        }
        const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/refundStarPayment`, {
          method: "POST",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user_id: uid,
            telegram_payment_charge_id: telegramPaymentChargeId
          }),
          signal: AbortSignal.timeout(8000)
        });
        const json = (await res.json()) as { ok?: boolean; result?: boolean };
        if (!res.ok || json.ok !== true || json.result !== true) {
          throw new Error("Telegram did not confirm refund");
        }
      }
    });

    return NextResponse.json({
      ok: true,
      refund: {
        id: updated.id,
        status: updated.status,
        requestedXtr: updated.requestedXtr,
        processedAt: updated.processedAt
      }
    }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    if (err instanceof ForbiddenError) {
      return jsonError(403, "FORBIDDEN", err.message);
    }
    return jsonError(400, "REFUND_PROCESS_ERROR", err instanceof Error ? err.message : "Failed");
  }
}
