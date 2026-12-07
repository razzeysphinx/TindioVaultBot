import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { reconcileRefund } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, enforceRateLimit, jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

const schema = z.object({ offset: z.number().int().min(0).max(1_000_000).default(0) }).strict();

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminSession(req, "refunds:process");
  if (auth.error) return auth.error;
  const limit = await enforceRateLimit(`refund_reconcile:${auth.session.sub}`, 10, 60_000);
  if (limit) return limit;
  const raw = await readBoundedJson(req, 4096, { allowEmpty: true });
  if (!raw.ok) return raw.error;
  const body = schema.safeParse(raw.data ?? {});
  if (!body.success) return jsonError(400, "INVALID_LEDGER_OFFSET", "Choose a valid ledger offset");
  try {
    const { id } = await context.params;
    const result = await reconcileRefund(getPrisma(), {
      refundRequestId: id,
      adminId: auth.session.sub,
      adminRole: auth.session.role,
      offset: body.data.offset
    });
    return NextResponse.json({ ok: true, result }, { headers: NO_STORE_HEADERS });
  } catch {
    return jsonError(
      409,
      "REFUND_RECONCILIATION_BLOCKED",
      "Refund could not be confirmed or recorded. Refresh and review the evidence status; do not issue another refund."
    );
  }
}
