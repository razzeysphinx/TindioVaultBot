import { NextResponse, type NextRequest } from "next/server";
import { getPrisma } from "@tindiovault/db";
import { requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "transactions:read");
  if (auth.error) return auth.error;

  const transactions = await getPrisma().paymentTransaction.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      order: {
        select: {
          orderNumber: true,
          status: true,
          user: { select: { telegramId: true, username: true } }
        }
      }
    }
  });

  return NextResponse.json({ ok: true, transactions });
}
