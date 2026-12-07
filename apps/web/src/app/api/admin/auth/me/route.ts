import { NextResponse, type NextRequest } from "next/server";
import { getRolePermissions } from "@tindiovault/core";
import { NO_STORE_HEADERS, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "dashboard:read");
  if (auth.error) return auth.error;

  return NextResponse.json({
    ok: true,
    admin: {
      id: auth.session.sub,
      email: auth.session.email,
      name: auth.session.name,
      role: auth.session.role,
      permissions: getRolePermissions(auth.session.role)
    }
  }, { headers: NO_STORE_HEADERS });
}
