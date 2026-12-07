import { NextResponse, type NextRequest } from "next/server";
import { getPrisma } from "@tindiovault/db";
import { requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "audit:read");
  if (auth.error) return auth.error;

  const logs = await getPrisma().auditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 150,
    select: { id: true, actorType: true, actorId: true, actorRole: true, action: true,
      targetType: true, targetId: true, createdAt: true }
  });

  return NextResponse.json({ ok: true, logs }, { headers: { "Cache-Control": "private, no-store" } });
}
