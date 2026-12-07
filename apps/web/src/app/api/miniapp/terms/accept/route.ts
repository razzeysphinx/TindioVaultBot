import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { acceptCurrentTerms, TermsError } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, enforceRateLimit, jsonError, readBoundedJson, requireMiniAppUser } from "@/lib/server-auth";

export async function POST(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;
  const limited = await enforceRateLimit(`terms:${auth.user.id}`, 15, 60_000);
  if (limited) return limited;
  const body = await readBoundedJson(req, 4096);
  if (!body.ok) return body.error;
  const parsed = z.strictObject({ revisionId: z.string().min(1).max(64) }).safeParse(body.data);
  if (!parsed.success) {
    return jsonError(400, "TERMS_REVISION_REQUIRED", "Review the current terms before accepting.");
  }
  try {
    const receipt = await acceptCurrentTerms(getPrisma(), {
      userId: auth.user.id,
      revisionId: parsed.data.revisionId,
      source: "MINIAPP"
    });
    return NextResponse.json({ ok: true, ...receipt }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    if (err instanceof TermsError) {
      return jsonError(err.code === "USER_BLOCKED" ? 403 : 409, err.code, err.message);
    }
    return jsonError(500, "TERMS_ERROR", "Could not save acceptance. Refresh and try again.");
  }
}
