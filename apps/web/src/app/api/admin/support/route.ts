import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { replyToSupportTicket } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "support:read");
  if (auth.error) return auth.error;

  const tickets = await getPrisma().supportTicket.findMany({
    orderBy: { updatedAt: "desc" },
    take: 100,
    select: {
      id: true, ticketNumber: true, category: true, subject: true, status: true,
      user: { select: { telegramId: true, username: true, firstName: true } },
      order: { select: { orderNumber: true, status: true } },
      messages: { orderBy: { createdAt: "asc" }, select: { id: true, senderType: true, body: true, createdAt: true } }
    }
  });

  return NextResponse.json({ ok: true, tickets }, { headers: { "Cache-Control": "private, no-store" } });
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
    const rawBody = await readBoundedJson(req, 32 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const data = replySchema.parse(rawBody.data);
    const msg = await replyToSupportTicket(getPrisma(), {
      ticketId: data.ticketId,
      senderType: "ADMIN",
      senderId: auth.session.sub,
      body: data.body,
      status: data.status ?? "IN_PROGRESS"
    });
    return NextResponse.json({ ok: true, message: { id: msg.id, senderType: msg.senderType, body: msg.body, createdAt: msg.createdAt } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return jsonError(400, "SUPPORT_REPLY_ERROR", err instanceof Error ? err.message : "Failed");
  }
}
