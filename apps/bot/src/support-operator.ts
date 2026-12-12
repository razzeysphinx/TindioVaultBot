import type { Bot, Context } from "grammy";
import type { PrismaClient } from "@tindiovault/db";
import { getAdminChatIds, getEnv, readP08OperationalHealth, recordAuditLog, redactString, replyToSupportTicket } from "@tindiovault/core";

export function registerSupportOperatorCommands(bot: Bot, db: PrismaClient) {
  async function allowed(ctx: Context) {
    if (ctx.chat?.type === "private" && getAdminChatIds(getEnv()).includes(String(ctx.from?.id ?? ""))) return true;
    await ctx.reply("Not authorized.");
    return false;
  }
  bot.command("status", async ctx => {
    if (!await allowed(ctx)) return;
    const health = await readP08OperationalHealth(db), env = getEnv();
    await ctx.reply(`Store checks: ${health.ok ? "healthy" : "attention required"}\nWorker: ${health.worker}\nCatalog: ${health.catalog}\nDelayed paid orders: ${health.stalePaidOrders}\nOrders needing review: ${health.manualReviewOrders}\nUncertain refunds: ${health.uncertainRefunds}\nDuplicate payments: ${health.duplicateReviews}\nPayment environment gate: ${env.ENABLE_LIVE_PAYMENTS ? "enabled (additional checks required)" : "disabled"}\nSupplier purchase environment gate: ${env.ENABLE_LIVE_SUPPLIER_PURCHASES ? "enabled (additional checks required)" : "disabled"}\nUse /reviews and /tickets.`, { protect_content: true });
  });
  bot.command("reviews", async ctx => {
    if (!await allowed(ctx)) return;
    const [orders, refunds, duplicates] = await Promise.all([
      db.order.findMany({ where: { OR: [{ requiresManualReview: true }, { status: { in: ["UNCERTAIN", "FAILED"] } }] }, orderBy: { updatedAt: "asc" }, take: 10, select: { orderNumber: true, status: true } }),
      db.refundRequest.findMany({ where: { status: { in: ["PENDING", "PROCESSING", "APPROVED", "UNCERTAIN", "FAILED"] } }, orderBy: { createdAt: "asc" }, take: 10, select: { status: true, order: { select: { orderNumber: true } } } }),
      db.duplicatePaymentReview.count({ where: { resolvedAt: null } })
    ]);
    await ctx.reply(`Order reviews (up to 10):\n${orders.map(row => `${row.orderNumber}: ${row.status}`).join("\n") || "None"}\n\nRefund reviews (up to 10):\n${refunds.map(row => `${row.order.orderNumber}: ${row.status}`).join("\n") || "None"}\n\nUnresolved duplicate payments: ${duplicates}\nRead-only view. Use the private admin review process for decisions; uncertain financial requests must not be repeated.`, { protect_content: true });
  });
  bot.command("tickets", async ctx => {
    if (!await allowed(ctx)) return;
    const rows = await db.supportTicket.findMany({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } }, orderBy: { updatedAt: "asc" }, take: 10,
      select: { ticketNumber: true, status: true, category: true, subject: true } });
    const text = rows.length ? rows.map(row => `${row.ticketNumber} · ${row.status} · ${row.category}\n${redactString(row.subject).slice(0, 140)}`).join("\n\n") : "No open support tickets.";
    await ctx.reply(`${text}\n\n/ticket SUP-XXXXXX\n/ticketreply SUP-XXXXXX Your response\n/ticketclose SUP-XXXXXX`, { protect_content: true });
  });
  bot.command("ticket", async ctx => {
    if (!await allowed(ctx)) return;
    const number = ctx.match.trim().toUpperCase();
    if (!/^SUP-[A-F0-9]{6}$/.test(number)) { await ctx.reply("Use /ticket SUP-XXXXXX"); return; }
    const row = await db.supportTicket.findUnique({ where: { ticketNumber: number }, select: { ticketNumber: true, status: true, subject: true,
      messages: { orderBy: { createdAt: "desc" }, take: 5, select: { senderType: true, body: true } } } });
    if (!row) { await ctx.reply("Ticket not found."); return; }
    await ctx.reply(`${row.ticketNumber} · ${row.status}\n${redactString(row.subject)}\n\n${row.messages.reverse().map(message => `${message.senderType}: ${redactString(message.body).slice(0, 600)}`).join("\n\n")}`, { protect_content: true });
  });
  for (const command of ["ticketreply", "ticketclose"] as const) {
    bot.command(command, async ctx => {
      if (!await allowed(ctx)) return;
      const [rawNumber, ...words] = ctx.match.trim().split(/\s+/), number = rawNumber?.toUpperCase() ?? "";
      const body = command === "ticketclose" ? "Support marked this ticket resolved." : words.join(" ");
      if (!/^SUP-[A-F0-9]{6}$/.test(number) || body.length < 2 || body.length > 2000) { await ctx.reply(`Use /${command} SUP-XXXXXX${command === "ticketreply" ? " Your response (2–2000 characters)" : ""}`); return; }
      const row = await db.supportTicket.findUnique({ where: { ticketNumber: number }, select: { id: true, user: { select: { telegramId: true } } } });
      if (!row) { await ctx.reply("Ticket not found."); return; }
      await replyToSupportTicket(db, { ticketId: row.id, senderType: "ADMIN", senderId: `telegram:${ctx.from!.id}`, body, status: command === "ticketclose" ? "RESOLVED" : "IN_PROGRESS" });
      await recordAuditLog(db, { actorType: "BOT", actorId: String(ctx.from!.id), actorRole: "ALLOWLISTED_OPERATOR", action: "SUPPORT_TICKET_REPLIED", targetType: "SupportTicket", targetId: row.id, details: { resolved: command === "ticketclose" } });
      // The core transaction recorded a durable intent; Worker retries only the
      // notification, never the ticket action or any financial operation.
      await ctx.reply(`Reply saved for ${number}. Customer notification queued.`, { protect_content: true });
    });
  }
}
