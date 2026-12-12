import type { Bot, Context } from "grammy";
import type { PrismaClient } from "@tindiovault/db";
import { getAdminChatIds, getEnv, recordAuditLog, redactString, replyToSupportTicket } from "@tindiovault/core";

export function registerSupportOperatorCommands(bot: Bot, db: PrismaClient) {
  async function allowed(ctx: Context) {
    if (ctx.chat?.type === "private" && getAdminChatIds(getEnv()).includes(String(ctx.from?.id ?? ""))) return true;
    await ctx.reply("Not authorized.");
    return false;
  }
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
      // The durable reply remains visible in the Mini App if Telegram delivery fails.
      try { await bot.api.sendMessage(row.user.telegramId, `Support update · ${number}\n\n${redactString(body)}`, { protect_content: true }); }
      catch { await ctx.reply("Reply saved; Telegram notification failed. The customer can read it in Support.", { protect_content: true }); return; }
      await ctx.reply(`Reply saved for ${number}.`, { protect_content: true });
    });
  }
}
