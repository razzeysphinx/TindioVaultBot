import { randomBytes } from "node:crypto";
import type { PrismaClient, TicketCategory, TicketSenderType, TicketStatus } from "@tindiovault/db";
import { recordAuditLog } from "./audit.service.js";

export async function createSupportTicket(
  prisma: PrismaClient,
  params: {
    userId: string;
    orderId?: string | null;
    category: TicketCategory;
    subject: string;
    message: string;
  }
) {
  return prisma.$transaction(async tx => {
  if (params.orderId) {
    const owned = await tx.order.findFirst({
      where: { id: params.orderId, userId: params.userId },
      select: { id: true }
    });
    if (!owned) throw new Error("Order not found");
  }
  const ticketNumber = `SUP-${randomBytes(3).toString("hex").toUpperCase()}`;

  const ticket = await tx.supportTicket.create({
    data: {
      ticketNumber,
      userId: params.userId,
      orderId: params.orderId ?? null,
      category: params.category,
      subject: params.subject.trim().slice(0, 140),
      status: "OPEN",
      messages: {
        create: {
          senderType: "CUSTOMER",
          senderId: params.userId,
          body: params.message.trim().slice(0, 2000)
        }
      }
    },
    include: { messages: true, order: { select: { orderNumber: true } } }
  });
  await recordAuditLog(tx, { actorType: "BOT", actorId: params.userId, action: "SUPPORT_TICKET_CREATED", targetType: "SupportTicket", targetId: ticket.id,
    details: { ticketNumber, category: params.category } });
  return ticket;
  });
}

export async function listUserSupportTickets(prisma: PrismaClient, userId: string) {
  return prisma.supportTicket.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    include: {
      messages: { orderBy: { createdAt: "asc" } },
      order: { select: { orderNumber: true, status: true } }
    }
  });
}

export async function replyToSupportTicket(
  prisma: PrismaClient,
  params: {
    ticketId: string;
    senderType: TicketSenderType;
    senderId: string;
    body: string;
    status?: TicketStatus;
  }
) {
  return prisma.$transaction(async (tx) => {
    const msg = await tx.ticketMessage.create({
      data: {
        ticketId: params.ticketId,
        senderType: params.senderType,
        senderId: params.senderId,
        body: params.body.trim().slice(0, 2000)
      }
    });

    await tx.supportTicket.update({
      where: { id: params.ticketId },
      data: {
        ...(params.status ? { status: params.status } : {}),
        updatedAt: new Date()
      }
    });

    if (params.senderType === "ADMIN") await recordAuditLog(tx, { actorType: "ADMIN", actorId: params.senderId,
      action: "SUPPORT_REPLY_CREATED", targetType: "TicketMessage", targetId: msg.id, details: { ticketId: params.ticketId } });
    return msg;
  });
}
