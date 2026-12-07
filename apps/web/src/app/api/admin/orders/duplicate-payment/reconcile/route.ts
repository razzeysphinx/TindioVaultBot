import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { reconcileDuplicateRefund } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, enforceRateLimit, jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

const offset = z.number().int().min(0).max(1_000_000).default(0);
const schema = z
  .object({
    chargeId: z.string().min(1).max(512),
    incomingOffset: offset,
    outgoingOffset: offset
  })
  .strict();

export async function POST(req: NextRequest) {
  const auth = await requireAdminSession(req, "refunds:process");
  if (auth.error) return auth.error;
  const limit = await enforceRateLimit(`duplicate_reconcile:${auth.session.sub}`, 6, 60_000);
  if (limit) return limit;
  const raw = await readBoundedJson(req, 4096);
  if (!raw.ok) return raw.error;
  const body = schema.safeParse(raw.data);
  if (!body.success) {
    return jsonError(400, "INVALID_RECONCILIATION_TARGET", "Choose a valid duplicate charge and page offsets");
  }
  try {
    const result = await reconcileDuplicateRefund(getPrisma(), {
      ...body.data,
      adminId: auth.session.sub,
      adminRole: auth.session.role
    });
    return NextResponse.json({ ok: true, result }, { headers: NO_STORE_HEADERS });
  } catch {
    return jsonError(
      409,
      "DUPLICATE_RECONCILIATION_BLOCKED",
      "Duplicate refund not confirmed; do not refund the primary order or repeat an uncertain refund"
    );
  }
}
