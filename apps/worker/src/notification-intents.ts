import { createHash } from "node:crypto";
import { getPrisma, type Prisma, type PrismaClient } from "@tindiovault/db";
import { getAdminChatIds, getEnv, redactString, resolveStockLaraCredentials, type AdminAlertPayload } from "@tindiovault/core";
import { getNotificationQueue } from "./queues.js";

export interface NotificationJobData {
  intentId: string;
  recipient: string;
  kind: "operator-alert" | "support-ticket" | "support-reply";
}
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
function safeText(value: string): string {
  const env = getEnv();
  let result = redactString(value);
  const secrets = [env.BOT_TOKEN, env.SUPPLIER_CONNECTION_CODE, env.SUPPLIER_API_BASE_URL, env.SUPPLIER_API_KEY, env.SUPPLIER_API_SECRET, env.DATABASE_URL, env.REDIS_URL, env.DELIVERY_ENCRYPTION_KEY, env.ADMIN_SESSION_SECRET];
  if (env.SUPPLIER_ADAPTER_MODE === "http") {
    const credentials = resolveStockLaraCredentials({ connectionCode: env.SUPPLIER_CONNECTION_CODE, baseUrl: env.SUPPLIER_API_BASE_URL, apiKey: env.SUPPLIER_API_KEY });
    secrets.push(credentials.apiKey, credentials.baseUrl);
  }
  for (const secret of secrets.filter(secret => secret.length >= 8)) result = result.replaceAll(secret, "[REDACTED]");
  return result;
}

export async function recordOperatorAlert(alert: AdminAlertPayload, db = getPrisma()): Promise<void> {
  const env = getEnv();
  if (!getAdminChatIds(env).length || env.BOT_TOKEN.includes("REPLACE_WITH")) return;
  const interval = alert.severity === "INFO" ? 3600_000 : 900_000;
  const id = `operator_alert_${hash(JSON.stringify([alert.severity, alert.title, alert.orderId ?? "", Math.floor(Date.now() / interval)]))}`;
  await db.auditLog.upsert({ where: { id }, update: {}, create: { id, actorType: "SYSTEM", actorId: "notification-outbox", action: "OPERATOR_ALERT_PENDING", targetType: "OperatorAlert", targetId: id,
    detailsRedacted: { severity: alert.severity, title: safeText(alert.title).slice(0, 160), message: safeText(alert.message).slice(0, 1800) } } });
}

type Intent = { id: string; action: string; targetId: string; detailsRedacted: Prisma.JsonValue | null };
type Enqueue = (data: NotificationJobData, id: string) => Promise<void>;
const defaultEnqueue: Enqueue = async (data, jobId) => {
  await getNotificationQueue().add("telegram-notification", data, { jobId, attempts: 6, backoff: { type: "exponential", delay: 15_000 }, removeOnComplete: { age: 8 * 86400 }, removeOnFail: false });
};

export async function drainNotificationIntents(db: PrismaClient = getPrisma(), enqueue: Enqueue = defaultEnqueue): Promise<number> {
  const rows = await db.$queryRaw<Intent[]>`SELECT a."id", a."action", a."targetId", a."detailsRedacted" FROM "AuditLog" a
    WHERE a."action" IN ('OPERATOR_ALERT_PENDING','SUPPORT_TICKET_CREATED','SUPPORT_REPLY_CREATED')
    AND NOT EXISTS (SELECT 1 FROM "AuditLog" b WHERE b."id" = 'nack_' || a."id")
    ORDER BY a."createdAt", a."id" LIMIT 50`;
  let count = 0;
  for (const row of rows) {
    let kind: NotificationJobData["kind"], recipients: string[];
    if (row.action === "SUPPORT_REPLY_CREATED") {
      kind = "support-reply";
      const message = await db.ticketMessage.findUnique({ where: { id: row.targetId }, select: { senderType: true, ticket: { select: { user: { select: { telegramId: true } } } } } });
      recipients = message?.senderType === "ADMIN" ? [message.ticket.user.telegramId] : [];
    } else { kind = row.action === "SUPPORT_TICKET_CREATED" ? "support-ticket" : "operator-alert"; recipients = getAdminChatIds(getEnv()); }
    if (!recipients.length) continue;
    for (const recipient of new Set(recipients)) {
      await enqueue({ intentId: row.id, recipient, kind }, `notification_${hash(row.id + ":" + recipient)}`); count++;
    }
    // Native INSERT ON CONFLICT makes concurrent drain acknowledgements atomic.
    // An empty-update Prisma upsert may instead race its read/create steps.
    await db.auditLog.createMany({ skipDuplicates: true, data: [{ id: `nack_${row.id}`, actorType: "SYSTEM", actorId: "notification-outbox",
      action: "NOTIFICATION_INTENT_QUEUED", targetType: "NotificationIntent", targetId: row.id, detailsRedacted: { kind } }] });
  }
  return count;
}

export async function deliverQueuedNotification(data: NotificationJobData, db: PrismaClient = getPrisma(), fetcher: typeof fetch = fetch): Promise<void> {
  const receipt = `nsent_${hash(data.intentId + ":" + data.recipient)}`;
  if (await db.auditLog.findUnique({ where: { id: receipt }, select: { id: true } })) return;
  const intent = await db.auditLog.findUniqueOrThrow({ where: { id: data.intentId } });
  let text: string;
  if (data.kind === "support-reply") {
    if (intent.action !== "SUPPORT_REPLY_CREATED") throw Error("NOTIFICATION_SCOPE_INVALID");
    const message = await db.ticketMessage.findUniqueOrThrow({ where: { id: intent.targetId }, include: { ticket: { include: { user: true } } } });
    if (message.senderType !== "ADMIN" || message.ticket.user.telegramId !== data.recipient) throw Error("NOTIFICATION_SCOPE_INVALID");
    text = `Support update · ${message.ticket.ticketNumber}\n\n${safeText(message.body).slice(0, 2000)}`;
  } else {
    if (!getAdminChatIds(getEnv()).includes(data.recipient)) return;
    if (data.kind === "support-ticket") {
      if (intent.action !== "SUPPORT_TICKET_CREATED") throw Error("NOTIFICATION_SCOPE_INVALID");
      const ticket = await db.supportTicket.findUniqueOrThrow({ where: { id: intent.targetId } });
      text = `Support ticket needs review · ${ticket.ticketNumber}\nTopic: ${ticket.category}\nUse /ticket ${ticket.ticketNumber} to read it privately.`;
    } else {
      if (intent.action !== "OPERATOR_ALERT_PENDING") throw Error("NOTIFICATION_SCOPE_INVALID");
      const details = intent.detailsRedacted as Record<string, unknown> | null;
      if (typeof details?.title !== "string" || typeof details?.message !== "string") throw Error("NOTIFICATION_SCOPE_INVALID");
      text = `${details.severity === "URGENT" ? "🚨" : details.severity === "WARNING" ? "⚠️" : "ℹ️"} ${safeText(details.title)}\n${safeText(details.message)}`;
    }
  }
  const token = getEnv().BOT_TOKEN;
  if (token.includes("REPLACE_WITH")) throw Error("NOTIFICATION_TRANSPORT_UNCONFIGURED");
  let messageId: number;
  try {
    const response = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: data.recipient, text, protect_content: true }) });
    const result = await response.json() as { ok?: boolean; result?: { message_id?: number } };
    if (!response.ok || result.ok !== true || !Number.isSafeInteger(result.result?.message_id) || Number(result.result?.message_id) < 1) throw Error("Invalid acknowledgement");
    messageId = result.result!.message_id!;
  } catch { throw Error("NOTIFICATION_DELIVERY_FAILED"); }
  await db.auditLog.upsert({ where: { id: receipt }, update: {}, create: { id: receipt, actorType: "SYSTEM", actorId: "notification-worker", action: "TELEGRAM_NOTIFICATION_SENT",
    targetType: "NotificationIntent", targetId: intent.id, detailsRedacted: { kind: data.kind, telegramMessageId: messageId } } });
}
