import { NextResponse, type NextRequest } from "next/server";
import { acceptUserTerms } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, requireMiniAppUser } from "@/lib/server-auth";

export async function POST(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;
  const user = await acceptUserTerms(getPrisma(), auth.user.id);
  return NextResponse.json({
    ok: true,
    acceptedTermsAt: user.acceptedTermsAt,
    acceptedTermsVersion: user.acceptedTermsVersion
  }, { headers: NO_STORE_HEADERS });
}
