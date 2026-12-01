import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createSupportTicket, listUserSupportTickets } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { enforceRateLimit, jsonError, requireMiniAppUser } from "@/lib/server-auth";

const createTicketSchema = z.object({
  orderId: z.string().optional().nullable(),
  category: z.enum(["GENERAL", "PAYMENT", "DELIVERY", "REFUND"]).default("GENERAL"),
  subject: z.string().min(3).max(140),
  message: z.string().min(5).max(2000)
});

export async function GET(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const tickets = await listUserSupportTickets(getPrisma(), auth.user.id);
  return NextResponse.json({ ok: true, tickets });
}

export async function POST(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const limited = await enforceRateLimit(`support:${auth.user.id}`, 10, 60_000);
  if (limited) return limited;

  try {
    const body = createTicketSchema.parse(await req.json());
    const ticket = await createSupportTicket(getPrisma(), {
      userId: auth.user.id,
      orderId: body.orderId ?? null,
      category: body.category,
      subject: body.subject,
      message: body.message
    });
    return NextResponse.json({ ok: true, ticket });
  } catch (err) {
    return jsonError(400, "SUPPORT_ERROR", err instanceof Error ? err.message : "Ticket invalid");
  }
}
