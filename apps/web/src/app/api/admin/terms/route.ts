import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentTerms, publishTerms, TermsError } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, enforceRateLimit, jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "settings:write");
  if (auth.error) return auth.error;
  const prisma = getPrisma();
  try {
    const [current, history] = await Promise.all([
      getCurrentTerms(prisma),
      prisma.termsRevision.findMany({
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
        take: 50,
        select: { id: true, version: true, text: true, publishedAt: true, recordedAt: true, publicationReason: true }
      })
    ]);
    return NextResponse.json(
      { ok: true, current: { id: current.id, version: current.version, text: current.text }, history },
      { headers: NO_STORE_HEADERS }
    );
  } catch {
    return jsonError(503, "TERMS_UNAVAILABLE", "Terms archive unavailable");
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminSession(req, "settings:write");
  if (auth.error) return auth.error;
  const limited = await enforceRateLimit(`terms-publish:${auth.session.sub}`, 5, 60_000);
  if (limited) return limited;
  const body = await readBoundedJson(req, 32 * 1024);
  if (!body.ok) return body.error;
  const parsed = z
    .strictObject({
      expectedRevisionId: z.string().min(1).max(64),
      text: z.string().trim().min(10).max(5000),
      reason: z.string().trim().min(10).max(400),
      confirmed: z.literal(true)
    })
    .safeParse(body.data);
  if (!parsed.success) {
    return jsonError(400, "INVALID_TERMS_PUBLICATION", "Review text, reason and confirmation before publishing.");
  }
  try {
    const next = await publishTerms(getPrisma(), {
      ...parsed.data,
      adminId: auth.session.sub,
      adminRole: auth.session.role
    });
    return NextResponse.json(
      { ok: true, current: { id: next.id, version: next.version, text: next.text } },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    if (err instanceof TermsError) return jsonError(409, err.code, err.message);
    return jsonError(
      500,
      "TERMS_PUBLICATION_ERROR",
      "Publication outcome not confirmed. Refresh history before taking another action."
    );
  }
}
