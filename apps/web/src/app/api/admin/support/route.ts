import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { replyToSupportTicket } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "support:read");
  if (auth.error) return auth.error;

  const tickets = await getPrisma().supportTicket.findMany({
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      user: { select: { telegramId: true, username: true, firstName: true } },
      order: { select: { orderNumber: true, status: true } },
      messages: { orderBy: { createdAt: "asc" } }
    }
  });

  return NextResponse.json({ ok: true, tickets });
}

const replySchema = z.object({
  ticketId: z.string().min(1),
  body: z.string().min(2).max(2000),
  status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]).optional()
});

export async function POST(req: NextRequest) {
  const auth = await requireAdminSession(req, "support:write");
  if (auth.error) return auth.error;

  try {
    const data = replySchema.parse(await req.json());
    const msg = await replyToSupportTicket(getPrisma(), {
      ticketId: data.ticketId,
      senderType: "ADMIN",
      senderId: auth.session.sub,
      body: data.body,
      status: data.status ?? "IN_PROGRESS"
    });
    return NextResponse.json({ ok: true, message: msg });
  } catch (err) {
    return jsonError(400, "SUPPORT_REPLY_ERROR", err instanceof Error ? err.message : "Failed");
  }
}
