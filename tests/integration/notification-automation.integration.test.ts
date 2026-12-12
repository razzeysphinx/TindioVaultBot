import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPrismaClient, seedDatabase, startEmbeddedPostgres } from "@tindiovault/db";
import { createSupportTicket, replyToSupportTicket, resetEnvCache, readP08OperationalHealth } from "@tindiovault/core";
import { deliverQueuedNotification, drainNotificationIntents, sendTelegramAdminAlert } from "@tindiovault/worker";

describe("durable nonfinancial notifications", () => {
  const prior = { ...process.env };
  const priorFetch = globalThis.fetch;
  let pg: Awaited<ReturnType<typeof startEmbeddedPostgres>>, db: ReturnType<typeof createPrismaClient>, userId: string;
  beforeAll(async () => {
    globalThis.fetch = (async () => { throw Error("External network disabled in notification fixtures"); }) as typeof fetch;
    pg = await startEmbeddedPostgres(); await pg.applyMigrations(); db = createPrismaClient(pg.databaseUrl);
    Object.assign(process.env, { NODE_ENV: "test", QUEUE_MODE: "inline", SUPPLIER_ADAPTER_MODE: "mock", ENABLE_LIVE_PAYMENTS: "false", ENABLE_LIVE_SUPPLIER_PURCHASES: "false",
      ENABLE_TELEGRAM_LEDGER_READS: "false", ADMIN_TELEGRAM_CHAT_IDS: "990008001", BOT_TOKEN: "7123456789:AAH_notification_fixture_token_12345" });
    resetEnvCache(); await seedDatabase(db);
    userId = (await db.user.create({ data: { telegramId: "990008002", username: "notification_fixture" } })).id;
  });
  beforeEach(async () => { await db.supportTicket.deleteMany(); await db.auditLog.deleteMany(); await db.supplierSyncLog.deleteMany(); });
  afterAll(async () => { await db?.$disconnect(); await pg?.stop(); process.env = prior; globalThis.fetch = priorFetch; resetEnvCache(); });
  async function ticket() { return createSupportTicket(db, { userId, category: "GENERAL", subject: "Synthetic ticket", message: "Customer text must not enter the notification audit" }); }
  type Data = Parameters<typeof deliverQueuedNotification>[0];
  async function drain() {
    const jobs: Array<{ data: Data; id: string }> = [];
    await drainNotificationIntents(db, async (data, id) => { jobs.push({ data, id }); });
    return jobs;
  }
  it("persists ticket/reply intents atomically without copying message bodies into audit logs", async () => {
    const t = await ticket();
    await replyToSupportTicket(db, { ticketId: t.id, senderType: "ADMIN", senderId: "fixture-operator", body: "Synthetic private response" });
    const intents = await db.auditLog.findMany();
    expect(intents.map(x => x.action).sort()).toEqual(["SUPPORT_REPLY_CREATED", "SUPPORT_TICKET_CREATED"]);
    expect(JSON.stringify(intents)).not.toContain("Synthetic private response");
    expect((await drain()).map(x => x.data.kind).sort()).toEqual(["support-reply", "support-ticket"]);
    expect(await drain()).toEqual([]);
  });
  it("retains a durable intent when enqueue fails and retries it with the same job identity", async () => {
    await ticket();
    let failedId = "";
    await expect(drainNotificationIntents(db, async (_data, id) => { failedId = id; throw Error("Redis temporarily unavailable"); })).rejects.toThrow();
    const jobs = await drain(); expect(jobs).toHaveLength(1); expect(jobs[0]!.id).toBe(failedId);
  });
  it("requires Telegram acknowledgement, retries notification delivery, and suppresses acknowledged duplicates", async () => {
    await ticket(); const jobs = await drain(), job = jobs[0]!.data;
    let calls = 0; const payloads: Record<string, unknown>[] = [];
    const send = async (_url: string | URL | Request, init?: RequestInit) => {
      calls++; payloads.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(calls === 1 ? { ok: false, error_code: 429 } : { ok: true, result: { message_id: 42 } }), { status: 200 });
    };
    await expect(deliverQueuedNotification(job, db, send as typeof fetch)).rejects.toThrow("NOTIFICATION_DELIVERY_FAILED");
    await deliverQueuedNotification(job, db, send as typeof fetch); await deliverQueuedNotification(job, db, send as typeof fetch);
    expect(calls).toBe(2); expect(payloads.every(p => p.protect_content === true)).toBe(true);
    expect(await db.auditLog.count({ where: { action: "TELEGRAM_NOTIFICATION_SENT" } })).toBe(1);
  });
  it("notifies only the ticket owner for a support reply and never exposes delivery or payment data", async () => {
    const t = await ticket(); await replyToSupportTicket(db, { ticketId: t.id, senderType: "ADMIN", senderId: "operator", body: "Your support response is ready" });
    const job = (await drain()).find(x => x.data.kind === "support-reply")!.data;
    let payload: Record<string, unknown> = {};
    await deliverQueuedNotification(job, db, (async (_url, init) => { payload = JSON.parse(String(init?.body)); return new Response(JSON.stringify({ ok: true, result: { message_id: 43 } })); }) as typeof fetch);
    expect(String(payload.chat_id)).toBe("990008002"); expect(payload.protect_content).toBe(true);
    expect(String(payload.text)).toContain("Your support response is ready");
    expect(JSON.stringify(payload)).not.toMatch(/telegram_payment_charge_id|decrypted|encryption/i);
    expect(await db.paymentTransaction.count()).toBe(0); expect(await db.supplierOrderAttempt.count()).toBe(0);
  });
  it("deduplicates operational alerts and redacts exact configured secrets before persistence", async () => {
    process.env.SUPPLIER_API_KEY = "fixture-notification-private-key"; resetEnvCache();
    const alert = { severity: "WARNING" as const, title: "Operational fixture", message: "Never retain fixture-notification-private-key" };
    await sendTelegramAdminAlert(alert, db); await sendTelegramAdminAlert(alert, db);
    const rows = await db.auditLog.findMany({ where: { action: "OPERATOR_ALERT_PENDING" } });
    expect(rows).toHaveLength(1); expect(JSON.stringify(rows)).not.toContain("fixture-notification-private-key");
    const jobs = await drain(); expect(jobs).toHaveLength(1);
    delete process.env.SUPPLIER_API_KEY; resetEnvCache();
  });
  it("does not deliver an operator job to an identifier outside the current private allowlist", async () => {
    await ticket(); const job = (await drain())[0]!.data;
    let calls = 0;
    await deliverQueuedNotification({ ...job, recipient: "990008099" }, db, (async () => { calls++; throw Error("Must not send"); }) as typeof fetch);
    expect(calls).toBe(0);
  });
  it("rejects a support reply directed at somebody other than its database owner", async () => {
    const t = await ticket(); await replyToSupportTicket(db, { ticketId: t.id, senderType: "ADMIN", senderId: "operator", body: "Private reply fixture" });
    const job = (await drain()).find(x => x.data.kind === "support-reply")!.data;
    await expect(deliverQueuedNotification({ ...job, recipient: "990008099" }, db, (async () => { throw Error("Must not send"); }) as typeof fetch)).rejects.toThrow("NOTIFICATION_SCOPE_INVALID");
    expect(await db.auditLog.count({ where: { action: "TELEGRAM_NOTIFICATION_SENT" } })).toBe(0);
  });
  it.each(["http-error", "malformed-json", "network-error"])("scrubs %s transport failures and leaves the intent available for retry", async mode => {
    await ticket(); const job = (await drain())[0]!.data;
    const transport = (async () => {
      if (mode === "network-error") throw Error("https://api.telegram.org/bot7123456789:AAH_notification_fixture_token_12345/sendMessage");
      if (mode === "malformed-json") return new Response("upstream private diagnostic");
      return new Response(JSON.stringify({ ok: false, description: "upstream private diagnostic" }), { status: 503 });
    }) as typeof fetch;
    await expect(deliverQueuedNotification(job, db, transport)).rejects.toThrow(/^NOTIFICATION_DELIVERY_FAILED$/);
    expect(await db.auditLog.count({ where: { action: "TELEGRAM_NOTIFICATION_SENT" } })).toBe(0);
  });
  it("reports the latest failed sync immediately rather than hiding it behind an older success", async () => {
    await db.supplierSyncLog.create({ data: { adapterMode: "mock", status: "SUCCEEDED", startedAt: new Date(Date.now() - 1000), finishedAt: new Date() } });
    await db.supplierSyncLog.create({ data: { adapterMode: "mock", status: "FAILED", finishedAt: new Date() } });
    const health = await readP08OperationalHealth(db); expect(health.catalog).toBe("failed"); expect(health.ok).toBe(false);
  });
});
