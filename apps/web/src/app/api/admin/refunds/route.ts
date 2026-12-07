import { NextResponse, type NextRequest } from "next/server";
import { getPrisma } from "@tindiovault/db";
import { requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "refunds:read");
  if (auth.error) return auth.error;

  const refunds = await getPrisma().refundRequest.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true, status: true, requestedXtr: true, reason: true, externalRefundError: true, createdAt: true,
      user: { select: { telegramId: true, username: true, firstName: true } },
      order: { select: { orderNumber: true, status: true, totalXtr: true } }
    }
  });

  return NextResponse.json({ ok: true, refunds }, { headers: { "Cache-Control": "private, no-store" } });
}
