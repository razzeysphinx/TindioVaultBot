import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Socket } from "node:net";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ADMIN_SESSION_COOKIE_NAME,
  MockStockLaraAdapter,
  consumeP08Redis,
  issueP08Session,
  resolveP08Session,
  revokeP08Session,
  p08RateKey,
  readP08OperationalHealth,
  StockLaraAdapter,
  abandonUnapprovedCheckout,
  acceptCurrentTerms,
  acquireSharedSupplierQuota,
  closeSharedQuotaRedis,
  createCheckoutOrder,
  createSupportTicket,
  createSupplierAdapter,
  getCurrentTermsState,
  getDecryptedDeliveryForCustomer,
  getPendingCheckout,
  incomingMatches,
  lockCurrentTerms,
  outgoingRefundMatches,
  processOrderFulfillment,
  processRefundRequest,
  publishTerms,
  reconcileDuplicateRefund,
  reconcileOrderWithSupplier,
  reconcileRefund,
  recoverCheckoutPayment,
  requestOrderRefund,
  reserveSupplierQuota,
  resetEnvCache,
  resetSharedSupplierAdapter,
  roundMoney,
  reserveOwnerPilotSale,
  ownerPilotHasGrant,
  upsertTelegramUser,
  validatePreCheckout,
  verifyAndRecordSuccessfulPayment,
  syncCatalogFromSupplier,
  type LedgerReader,
  type LedgerTransaction,
  type SupplierAdapter
} from "@tindiovault/core";
import { createPrismaClient, disconnectPrisma, seedDatabase, seedProductionBaseline, hashAdminPassword } from "@tindiovault/db";
import { acceptFixtureTerms } from "../helpers/accept-terms-db.js";
import {
  closeQueueClients,
  deliverPendingNotifications,
  dispatchOrderFulfillment,
  drainFulfillmentOutbox,
  drainNotificationIntents,
  getAutomationQueue,
  getNotificationQueue,
  type NotificationJobData,
  getRedisConnection,
  pollStockLaraChanges,
  recoverStrandedPaidOrders,
  runCatalogSyncJob,
  runDailyReportJob,
  startWorkerProcess
} from "@tindiovault/worker";

function isPortOpen(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new Socket();
    socket.setTimeout(500);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, host);
  });
}

const pgReady = await isPortOpen("127.0.0.1", 5432);
const redisReady = await isPortOpen("127.0.0.1", 6379);
if (process.env.TINDIOVAULT_REQUIRE_REDIS_TESTS === "true" && !(pgReady && redisReady)) {
  throw new Error("Required disposable PostgreSQL and Redis services are unavailable");
}

describe.skipIf(!(pgReady && redisReady))(
  "Live Docker PostgreSQL 16 + Redis 7 BullMQ worker integration",
  () => {
    const dbUrl = "postgresql://postgres:postgres@127.0.0.1:5432/tindiovault?schema=public";
    const prisma = createPrismaClient(dbUrl);
    let workerHandle: { stop: () => Promise<void> } | null = null;
    const originalFetch = globalThis.fetch;

    beforeAll(async () => {
      process.env.DATABASE_URL = dbUrl;
      process.env.REDIS_URL = "redis://127.0.0.1:6379";
      process.env.QUEUE_MODE = "bullmq";
      process.env.SUPPLIER_ADAPTER_MODE = "mock";
      process.env.ENABLE_LIVE_PAYMENTS = "false";
      process.env.ENABLE_LIVE_SUPPLIER_PURCHASES = "false";
      process.env.SUPPLIER_API_DOCS_VERIFIED = "false";
      process.env.SUPPLIER_LIVE_CONTRACT_CONFIRMED = "false";
      process.env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED = "false";
      process.env.ADMIN_TELEGRAM_CHAT_IDS = "";
      process.env.BOT_TOKEN = "0000000000:REPLACE_WITH_DEV_BOT_TOKEN";
      globalThis.fetch = (async () => {
        throw new Error("Unexpected external network request in worker integration test");
      }) as typeof fetch;
      resetEnvCache();
      await seedDatabase(prisma);
      workerHandle = await startWorkerProcess();
    });

    afterAll(async () => {
      try {
        if (workerHandle) {
          await workerHandle.stop();
          workerHandle = null;
        }
        await closeQueueClients();
        await prisma.$disconnect();
        await disconnectPrisma();
        process.env.QUEUE_MODE = "inline";
        resetEnvCache();
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("retries only a durable support notification through real Redis and suppresses duplicate dispatch", async () => {
      const previous = { ...process.env }, priorFetch = globalThis.fetch;
      let ticketId: string | undefined, intentId: string | undefined, jobId: string | undefined;
      try {
        Object.assign(process.env, { ADMIN_TELEGRAM_CHAT_IDS: "990008700", BOT_TOKEN: "7123456789:AAH_notification_fixture_token_12345" }); resetEnvCache();
        let sends = 0, ownEnqueues = 0;
        globalThis.fetch = (async (url, init) => {
          expect(new URL(String(url)).hostname).toBe("api.telegram.org");
          const payload = JSON.parse(String(init?.body));
          expect(String(payload.chat_id)).toBe("990008700"); expect(payload.protect_content).toBe(true);
          const own = String(payload.text).includes("Support ticket needs review");
          if (own) sends++;
          return new Response(JSON.stringify(own && sends === 1 ? { ok: false, error_code: 429 } : { ok: true, result: { message_id: 700 } }));
        }) as typeof fetch;
        const user = await upsertTelegramUser(prisma, { telegramId: "990008701", username: "redis_notice_fixture" });
        const ticket = await createSupportTicket(prisma, { userId: user.id, category: "GENERAL", subject: "Redis notification fixture", message: "Synthetic support, no financial action" }); ticketId = ticket.id;
        intentId = (await prisma.auditLog.findFirstOrThrow({ where: { action: "SUPPORT_TICKET_CREATED", targetId: ticket.id } })).id;
        const queue = getNotificationQueue();
        const enqueue = async (data: NotificationJobData, id: string) => {
          if (data.intentId === intentId) { jobId = id; ownEnqueues++; }
          await queue.add("telegram-notification", data, { jobId: id, attempts: 3, backoff: { type: "exponential", delay: 50 }, removeOnComplete: false });
        };
        await Promise.all([drainNotificationIntents(prisma, enqueue), drainNotificationIntents(prisma, enqueue)]);
        expect(jobId).toBeDefined();
        const job = (await queue.getJob(jobId!))!;
        const deadline = Date.now() + 8000;
        while (await job.getState() !== "completed" && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
        expect(await job.getState()).toBe("completed"); expect(sends).toBe(2);
        expect(await prisma.auditLog.count({ where: { action: "TELEGRAM_NOTIFICATION_SENT", targetId: intentId } })).toBe(1);
        const queuedBefore = ownEnqueues;
        await drainNotificationIntents(prisma, enqueue);
        expect(ownEnqueues).toBe(queuedBefore);
        expect(await prisma.paymentTransaction.count({ where: { order: { userId: user.id } } })).toBe(0);
        expect(await prisma.supplierOrderAttempt.count({ where: { order: { userId: user.id } } })).toBe(0);
      } finally {
        if (jobId) await (await getNotificationQueue().getJob(jobId))?.remove();
        if (intentId) await prisma.auditLog.deleteMany({ where: { OR: [{ id: intentId }, { id: `nack_${intentId}` }, { targetId: intentId }] } });
        if (ticketId) await prisma.supportTicket.delete({ where: { id: ticketId } });
        globalThis.fetch = priorFetch; process.env = previous; resetEnvCache();
      }
    });

    it("serializes supplier funding across independent customer payment approvals", async () => {
      const previous = { ...process.env }, fixtureName = `tindiovault_funding_${randomUUID().replaceAll("-", "")}`;
      const fixtureUrl = `postgresql://postgres:postgres@127.0.0.1:5432/${fixtureName}?schema=public`;
      await prisma.$executeRawUnsafe(`CREATE DATABASE "${fixtureName}"`);
      const fixture = createPrismaClient(fixtureUrl), second = createPrismaClient(fixtureUrl);
      try {
        execFileSync(process.execPath, ["packages/db/node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", "packages/db/prisma/schema.prisma"], {
          env: { ...process.env, DATABASE_URL: fixtureUrl, DIRECT_URL: fixtureUrl }, stdio: "pipe", timeout: 20_000, windowsHide: true
        });
        Object.assign(process.env, { NODE_ENV: "test", TINDIOVAULT_OWNER_PILOT: "false", DISABLE_PUBLIC_ADMIN: "true", SUPPLIER_ADAPTER_MODE: "http", SUPPLIER_CONNECTION_CODE: "",
          SUPPLIER_API_BASE_URL: "https://larastock.store/api/test-only", SUPPLIER_API_KEY: "synthetic-funding-key", SUPPLIER_CURRENCY: "USD", SUPPLIER_BALANCE_JSON_PATH: "balance",
          SUPPLIER_API_DOCS_VERIFIED: "true", SUPPLIER_LIVE_CONTRACT_CONFIRMED: "true", SUPPLIER_CATALOG_COMPLETE_CONFIRMED: "true", ENABLE_LIVE_PAYMENTS: "true", ENABLE_LIVE_SUPPLIER_PURCHASES: "true" });
        resetEnvCache(); await seedDatabase(fixture);
        const category = await fixture.category.findFirstOrThrow(), users = await Promise.all(["990006101", "990006102"].map(telegramId => fixture.user.create({ data: { telegramId, username: `fund_${telegramId}` } })));
        for (const user of users) await acceptFixtureTerms(fixture, user.id);
        const product = await fixture.product.create({ data: { sku: "PUBLIC-FUND-PG", title: "Synthetic funding", slug: "public-fund-pg", shortDescription: "Synthetic", description: "Synthetic", categoryId: category.id,
          supplierProductId: "public-fund-pg", supplierSource: "http", supplierCostDecimal: 0.75, supplierStock: 10, sellingPriceXtr: 78, deliveryMode: "INSTANT", resaleAuthorized: true, isActive: true } });
        await fixture.businessSetting.update({ where: { id: "default" }, data: { livePaymentsEnabled: true, liveSupplierPurchasesEnabled: true, supplierFxToUsd: 1 } });
        await fixture.supplierSyncLog.create({ data: { adapterMode: "http", status: "SUCCEEDED", supplierBalanceUsd: 1.25, startedAt: new Date(), finishedAt: new Date() } });
        await fixture.workerHeartbeat.create({ data: { id: "worker-primary", service: "worker", metadataJson: { adapterMode: "http" } } });
        const orders = await Promise.all(users.map(user => createCheckoutOrder(fixture, { userId: user.id, source: "MINIAPP", items: [{ productId: product.id, quantity: 1 }], expectedTotalXtr: 78 })));
        const inputs = orders.map((order, index) => ({ telegramId: users[index]!.telegramId, invoicePayload: order.invoicePayload, totalAmountXtr: 78, currency: "XTR", preCheckoutQueryId: `public-fund-query-${index}` }));
        const results = await Promise.all([validatePreCheckout(fixture, inputs[0]!), validatePreCheckout(second, inputs[1]!)]);
        expect(results.filter(result => result.ok)).toHaveLength(1);
        const winner = results.findIndex(result => result.ok);
        expect((await validatePreCheckout(second, inputs[winner]!)).ok).toBe(true);
        expect((await validatePreCheckout(fixture, inputs[1 - winner]!)).ok).toBe(false);
        expect(await fixture.order.count({ where: { preCheckoutApprovedAt: { not: null } } })).toBe(1);
        expect(await fixture.paymentTransaction.count()).toBe(0); expect(await fixture.supplierOrderAttempt.count()).toBe(0);
      } finally {
        process.env = previous; resetEnvCache(); await second.$disconnect(); await fixture.$disconnect();
        await prisma.$executeRawUnsafe(`DROP DATABASE "${fixtureName}"`);
      }
    });

    it("owner pilot admits one durable sale across independent PostgreSQL clients and configuration resets", async () => {
      const previous = { ...process.env };
      const fixtureName = `tindiovault_owner_pilot_${randomUUID().replaceAll("-", "")}`;
      if (!/^tindiovault_owner_pilot_[a-f0-9]{32}$/.test(fixtureName)) throw new Error("Invalid disposable fixture name");
      const fixtureUrl = `postgresql://postgres:postgres@127.0.0.1:5432/${fixtureName}?schema=public`;
      await prisma.$executeRawUnsafe(`CREATE DATABASE "${fixtureName}"`);
      const fixture = createPrismaClient(fixtureUrl);
      const first = createPrismaClient(fixtureUrl), second = createPrismaClient(fixtureUrl);
      const orders: string[] = [];
      try {
      execFileSync(process.execPath, ["packages/db/node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", "packages/db/prisma/schema.prisma"], {
        env: { ...process.env, DATABASE_URL: fixtureUrl, DIRECT_URL: fixtureUrl }, stdio: "pipe", timeout: 20_000, windowsHide: true
      });
      await seedDatabase(fixture);
      const owner = await fixture.user.create({ data: { telegramId: "990001", username: "pilot_owner" } });
      const category = await fixture.category.findFirstOrThrow();
      const product = await fixture.product.create({ data: {
        sku: "PILOT-PG-FIXTURE", title: "Synthetic pilot", slug: "pilot-pg-fixture", shortDescription: "Fixture", description: "Fixture",
        categoryId: category.id, supplierProductId: "ext_6b0980804dc57b73dee1f18b", supplierSource: "http", supplierCurrency: "USD",
        supplierCostDecimal: 0.75, supplierStock: 5, sellingPriceXtr: 78, deliveryMode: "INSTANT", resaleAuthorized: true, isActive: true
      } });
        if (workerHandle) { await workerHandle.stop(); workerHandle = null; }
        Object.assign(process.env, {
          TINDIOVAULT_OWNER_PILOT: "true", PILOT_OWNER_TELEGRAM_ID: "990001", PILOT_EXPIRES_AT: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          TINDIOVAULT_HOSTED_TEST: "false", TINDIOVAULT_MOCK_STAGING: "false", BOT_MODE: "webhook", QUEUE_MODE: "bullmq",
          SUPPLIER_ADAPTER_MODE: "http", SUPPLIER_API_BASE_URL: "https://larastock.store/api/test-only", SUPPLIER_API_KEY: "synthetic-test-key",
          SUPPLIER_CONNECTION_CODE: "", ALLOW_DEV_INITDATA_BYPASS: "false"
        }); resetEnvCache();
        for (let i = 0; i < 2; i++) {
          const order = await fixture.order.create({ data: {
            orderNumber: `PILOT-PG-${i}`, userId: owner.id, totalXtr: 78, xtrUsdPayoutRate: 0.013,
            estimatedGrossUsd: 1.014, estimatedSupplierCostUsd: 0.75, estimatedProfitUsd: 0.264,
            invoicePayload: `pilot-pg-invoice-${i}`, idempotencyKey: `pilot-pg-idem-${i}`,
            items: { create: { productId: product.id, productTitleSnapshot: product.title, skuSnapshot: product.sku,
              deliveryModeSnapshot: "INSTANT", quantity: 1, unitPriceXtr: 78, lineTotalXtr: 78, unitSupplierCostUsd: 0.75 } }
          } }); orders.push(order.id);
        }
        const results = await Promise.all([
          first.$transaction(tx => reserveOwnerPilotSale(tx, orders[0]!)),
          second.$transaction(tx => reserveOwnerPilotSale(tx, orders[1]!))
        ]);
        expect(results.filter(Boolean)).toHaveLength(1);
        const winner = orders[results.indexOf(true)]!, loser = orders[results.indexOf(false)]!;
        expect(await second.$transaction(tx => reserveOwnerPilotSale(tx, winner))).toBe(true);
        resetEnvCache();
        expect(await first.$transaction(tx => reserveOwnerPilotSale(tx, loser))).toBe(false);
        expect(await ownerPilotHasGrant(second, winner)).toBe(true);
        expect(await fixture.auditLog.count({ where: { action: "OWNER_PILOT_SALE_GRANTED" } })).toBe(1);
      } finally {
        process.env = previous; resetEnvCache();
        await first.$disconnect(); await second.$disconnect(); await fixture.$disconnect();
        await prisma.$executeRawUnsafe(`DROP DATABASE "${fixtureName}"`);
        if (!workerHandle) workerHandle = await startWorkerProcess();
      }
    });

    it("P08 rolling limit is atomic across two independent Redis connections", async () => {
      const first=getRedisConnection().duplicate();const second=getRedisConnection().duplicate();
      const key=p08RateKey(randomUUID(),"p08-disposable-fixture");
      try{const result=await Promise.all(Array.from({length:24},(_,i)=>consumeP08Redis(i%2?first:second,key,5,60_000)));expect(result.filter(x=>x===0)).toHaveLength(5);expect(result.filter(x=>x>0)).toHaveLength(19);}
      finally{await first.del(key);first.disconnect();second.disconnect();}
    });

    it("P08 PostgreSQL session epoch prevents replay after password/role/activation changes",async()=>{
      const admin=await prisma.adminUser.create({data:{email:`p08-${randomUUID()}@example.test`,name:"Disposable P08 fixture",role:"ANALYST",passwordHash:hashAdminPassword("fixture-only-password")}});
      try{
        const token=await prisma.$transaction(tx=>issueP08Session(tx,admin.id,admin.sessionEpoch));
        expect((await resolveP08Session(prisma,token))?.role).toBe("ANALYST");
        await prisma.adminUser.update({where:{id:admin.id},data:{isActive:false}});
        await prisma.adminUser.update({where:{id:admin.id},data:{isActive:true}});
        expect(await resolveP08Session(prisma,token)).toBeNull();
        const active=await prisma.adminUser.findUniqueOrThrow({where:{id:admin.id}});
        const token2=await prisma.$transaction(tx=>issueP08Session(tx,admin.id,active.sessionEpoch));
        await prisma.adminUser.update({where:{id:admin.id},data:{passwordHash:hashAdminPassword("new-fixture-only-password")}});
        expect(await resolveP08Session(prisma,token2)).toBeNull();
        const changed=await prisma.adminUser.findUniqueOrThrow({where:{id:admin.id}});
        const token3=await prisma.$transaction(tx=>issueP08Session(tx,admin.id,changed.sessionEpoch));
        await revokeP08Session(prisma,token3);expect(await resolveP08Session(prisma,token3)).toBeNull();
      }finally{await prisma.adminUser.delete({where:{id:admin.id}});}
    });
    it("P08 serializes concurrent SUPER_ADMIN demotions in PostgreSQL", async () => {
      const owner = await prisma.adminUser.findFirstOrThrow({ where: { role: "SUPER_ADMIN", isActive: true } });
      const second = await prisma.adminUser.create({ data: {
        email: `p08-second-owner-${randomUUID()}@example.test`, name: "Disposable second owner",
        role: "SUPER_ADMIN", passwordHash: hashAdminPassword("fixture-only-password")
      } });
      try {
        const [ownerToken, secondToken] = await Promise.all([
          prisma.$transaction(tx => issueP08Session(tx, owner.id, owner.sessionEpoch)),
          prisma.$transaction(tx => issueP08Session(tx, second.id, second.sessionEpoch))
        ]);
        const { PATCH } = await import("../../apps/web/src/app/api/admin/users/route.js");
        const request = (token: string, userId: string) => new NextRequest("http://localhost:3000/api/admin/users", {
          method: "PATCH",
          headers: { cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}`, Origin: "http://localhost:3000", "Content-Type": "application/json" },
          body: JSON.stringify({ userId, role: "ANALYST" })
        });
        const results = await Promise.all([
          PATCH(request(ownerToken, second.id)), PATCH(request(secondToken, owner.id))
        ]);
        expect(results.filter(result => result.status === 200)).toHaveLength(1);
        expect(await prisma.adminUser.count({ where: { role: "SUPER_ADMIN", isActive: true } })).toBe(1);
        const loser = results.find(result => result.status !== 200);
        expect([403, 409]).toContain(loser?.status);
      } finally {
        await prisma.adminUser.update({ where: { id: owner.id }, data: { role: "SUPER_ADMIN", isActive: true } });
        await prisma.adminUser.delete({ where: { id: second.id } });
      }
    });

    it("P08 disconnected Redis fails closed",async()=>{
      const client=getRedisConnection().duplicate({lazyConnect:true,enableOfflineQueue:false,maxRetriesPerRequest:0,retryStrategy:()=>null});
      await client.connect();client.disconnect();
      await expect(consumeP08Redis(client,p08RateKey(randomUUID(),"p08-fixture"),5,60_000)).rejects.toThrow();
    });

    it("P08 private health detects stale and recovered worker heartbeat", async () => {
      await prisma.workerHeartbeat.update({ where: { id: "worker-primary" }, data: { lastSeenAt: new Date(Date.now() - 180_000) } });
      expect((await readP08OperationalHealth(prisma)).worker).toBe("stale");
      await prisma.workerHeartbeat.update({ where: { id: "worker-primary" }, data: { lastSeenAt: new Date() } });
      expect((await readP08OperationalHealth(prisma)).worker).toBe("healthy");
    });

    it("enqueues fulfillment in BullMQ/Redis and processes it asynchronously into Postgres", async () => {
      const product = await prisma.product.findUniqueOrThrow({
        where: { sku: "TV-DEV-JETBRAINS-1M" }
      });
      const user = await upsertTelegramUser(prisma, {
        telegramId: "777001",
        username: "bullmq_tester"
      });
      await acceptFixtureTerms(prisma, user.id, "MINIAPP");

      const order = await createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: product.id, quantity: 1 }],
        source: "MINIAPP"
      });

      await verifyAndRecordSuccessfulPayment(prisma, {
        telegramId: "777001",
        invoicePayload: order.invoicePayload,
        totalAmountXtr: order.totalXtr,
        currency: "XTR",
        telegramPaymentChargeId: `tg_bullmq_${Date.now()}`,
        dispatchFulfillment: (orderId) => dispatchOrderFulfillment(orderId, prisma)
      });

      // Poll Postgres until BullMQ worker finishes processing the queued job
      let finalStatus = "FULFILLMENT_QUEUED";
      for (let i = 0; i < 40; i++) {
        const refreshed = await prisma.order.findUniqueOrThrow({
          where: { id: order.id },
          include: { delivery: true }
        });
        finalStatus = refreshed.status;
        if (finalStatus === "FULFILLED" && refreshed.delivery) {
          break;
        }
        await new Promise((r) => setTimeout(r, 150));
      }

      const verifiedOrder = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          delivery: true,
          payments: { where: { status: "VERIFIED" } },
          supplierAttempts: true
        }
      });
      expect(finalStatus).toBe("FULFILLED");
      expect(verifiedOrder.status).toBe("FULFILLED");
      expect(verifiedOrder.delivery).not.toBeNull();
      expect(verifiedOrder.payments).toHaveLength(1);
      expect(verifiedOrder.supplierAttempts).toHaveLength(1);

      await runCatalogSyncJob();
      await runDailyReportJob();
      const latestReport = await prisma.businessReport.findFirst({
        orderBy: { createdAt: "desc" }
      });
      expect(latestReport).not.toBeNull();

      if (workerHandle) {
        await workerHandle.stop();
        workerHandle = null;
      }
    });

    it("drains outbox, recovers only attempt-free stranded orders, delivers protect_content notifications, and advances /changes cursor safely", async () => {
      if (workerHandle) {
        await workerHandle.stop();
        workerHandle = null;
      }
      const product = await prisma.product.findUniqueOrThrow({
        where: { sku: "TV-DEV-JETBRAINS-1M" }
      });
      const user = await upsertTelegramUser(prisma, {
        telegramId: "777002",
        username: "worker_hardening"
      });
      await acceptFixtureTerms(prisma, user.id, "BOT");

      // 1. Stranded recovery ignores UNCERTAIN or attempt-backed orders and recovers attempt-free stale orders
      const staleOrder = await createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: product.id, quantity: 1 }],
        source: "BOT"
      });
      const oldDate = new Date(Date.now() - 180_000);
      await prisma.order.update({
        where: { id: staleOrder.id },
        data: { status: "FULFILLMENT_QUEUED", paidAt: oldDate }
      });

      const guardedOrder = await createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: product.id, quantity: 1 }],
        source: "BOT"
      });
      await prisma.order.update({
        where: { id: guardedOrder.id },
        data: { status: "FULFILLMENT_QUEUED", paidAt: oldDate }
      });
      await prisma.supplierOrderAttempt.create({
        data: {
          orderId: guardedOrder.id,
          attemptNumber: 1,
          idempotencyKey: `attempt_${guardedOrder.id}`,
          status: "UNCERTAIN"
        }
      });

      const recovered = await recoverStrandedPaidOrders();
      expect(recovered).toBeGreaterThanOrEqual(1);
      const staleOutbox = await prisma.fulfillmentOutbox.findUnique({
        where: { orderId: staleOrder.id }
      });
      const guardedOutbox = await prisma.fulfillmentOutbox.findUnique({
        where: { orderId: guardedOrder.id }
      });
      expect(staleOutbox).not.toBeNull();
      expect(guardedOutbox).toBeNull();

      // Drain outbox cleanly dispatches staleOrder into BullMQ
      await prisma.paymentTransaction.create({
        data: {
          orderId: staleOrder.id,
          provider: "TELEGRAM_STARS",
          currency: "XTR",
          amountXtr: staleOrder.totalXtr,
          status: "VERIFIED",
          telegramPaymentChargeId: `tg_outbox_${Date.now()}`,
          idempotencyKey: `pay_outbox_${staleOrder.id}`,
          verifiedAt: new Date()
        }
      });
      const drained = await drainFulfillmentOutbox();
      expect(drained).toBeGreaterThanOrEqual(1);

      // 2. Delivery notifications send private protect_content alerts & back off without leaking bot tokens on 403
      const prevBotToken = process.env.BOT_TOKEN;
      const prevFetch = globalThis.fetch;
      const sentPayloads: Array<Record<string, unknown>> = [];
      const unexpectedCalls: Array<{ validOrigin: boolean; validMethod: boolean; validPath: boolean; tokenLeaked: boolean }> = [];
      let simulateForbidden = false;
      try {
        const testBotToken = "7123456789:AAH_test_worker_notify_token_1234";
        process.env.BOT_TOKEN = testBotToken;
        resetEnvCache();

        const fulfilledOrder = await createCheckoutOrder(prisma, {
          userId: user.id,
          items: [{ productId: product.id, quantity: 1 }],
          source: "MINIAPP"
        });
        await prisma.order.update({
          where: { id: fulfilledOrder.id },
          data: { status: "FULFILLED", paidAt: new Date(), fulfilledAt: new Date() }
        });
        await prisma.orderDelivery.create({
          data: {
            orderId: fulfilledOrder.id,
            encryptedPayload: "enc",
            encryptionIv: "iv",
            encryptionAuthTag: "tag",
            keyVersion: 1,
            deliverySummary: "Ready"
          }
        });
        await prisma.deliveryNotification.upsert({
          where: { orderId: fulfilledOrder.id },
          update: { sentAt: null, nextAttemptAt: new Date(Date.now() - 1000) },
          create: {
            orderId: fulfilledOrder.id,
            telegramId: user.telegramId,
            nextAttemptAt: new Date(Date.now() - 1000)
          }
        });

        globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
          const parsed = new URL(String(url));
          const method = (init?.method ?? "GET").toUpperCase();
          const rawBody = String(init?.body ?? "{}");
          const validOrigin = parsed.origin === "https://api.telegram.org";
          const validPath = parsed.pathname === `/bot${testBotToken}/sendMessage`;
          const validMethod = method === "POST";
          const tokenLeaked = rawBody.includes(testBotToken);
          if (!validOrigin || !validPath || !validMethod || tokenLeaked) {
            unexpectedCalls.push({ validOrigin, validMethod, validPath, tokenLeaked });
            return new Response(JSON.stringify({ ok: false, error_code: 400 }), { status: 400 });
          }
          const parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
          sentPayloads.push(parsedBody);
          if (simulateForbidden) {
            return new Response(JSON.stringify({ ok: false, error_code: 403 }), { status: 403 });
          }
          return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
            status: 200
          });
        }) as typeof fetch;

        const sentCount = await deliverPendingNotifications();
        expect(unexpectedCalls).toEqual([]);
        expect(sentCount).toBeGreaterThanOrEqual(1);
        expect(sentPayloads.some((p) => p.protect_content === true && p.chat_id === user.telegramId)).toBe(
          true
        );

        const doneNotif = await prisma.deliveryNotification.findUniqueOrThrow({
          where: { orderId: fulfilledOrder.id }
        });
        expect(doneNotif.sentAt).not.toBeNull();

        simulateForbidden = true;
        await prisma.deliveryNotification.update({
          where: { orderId: fulfilledOrder.id },
          data: { sentAt: null, nextAttemptAt: new Date(Date.now() - 1000), attempts: 0 }
        });
        await deliverPendingNotifications();
        expect(unexpectedCalls).toEqual([]);
        const backedOff = await prisma.deliveryNotification.findUniqueOrThrow({
          where: { orderId: fulfilledOrder.id }
        });
        expect(backedOff.sentAt).toBeNull();
        expect(backedOff.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 1000);
      } finally {
        globalThis.fetch = prevFetch;
        if (prevBotToken === undefined) {
          delete process.env.BOT_TOKEN;
        } else {
          process.env.BOT_TOKEN = prevBotToken;
        }
        resetEnvCache();
      }

      // 3. pollStockLaraChanges advances cursor on success and leaves cursor unchanged on error
      await prisma.supplierSyncCursor.upsert({
        where: { id: "stock-lara" },
        update: { cursor: BigInt(0), lastPolledAt: new Date() },
        create: { id: "stock-lara", cursor: BigInt(0), lastPolledAt: new Date() }
      });

      let failChanges = false;
      const changeAdapter = new StockLaraAdapter({
        credentials: {
          baseUrl: "https://larastock.store/api/test-cursor",
          apiKey: "sk_test_cursor_key_123456"
        },
        docsVerified: true,
        livePurchasesEnabled: false,
        contractConfirmed: false,
        currency: "USD",
        balanceJsonPath: "balance",
        timeoutMs: 2000,
        rateLimitRps: 50,
        fetcher: async () => {
          if (failChanges) {
            return new Response(JSON.stringify({ error: "Upstream unavailable" }), { status: 500 });
          }
          return new Response(JSON.stringify({ events: [], cursor: 12 }), { status: 200 });
        }
      });

      await pollStockLaraChanges(changeAdapter);
      const advancedCursor = await prisma.supplierSyncCursor.findUniqueOrThrow({
        where: { id: "stock-lara" }
      });
      expect(Number(advancedCursor.cursor)).toBe(12);

      failChanges = true;
      await expect(pollStockLaraChanges(changeAdapter)).rejects.toThrow(/HTTP 500/);
      const unchangedCursor = await prisma.supplierSyncCursor.findUniqueOrThrow({
        where: { id: "stock-lara" }
      });
      expect(Number(unchangedCursor.cursor)).toBe(12);

      // Clean up test orders created inside this scenario
      const testOrders = await prisma.order.findMany({
        where: { userId: user.id },
        select: { id: true }
      });
      const testOrderIds = testOrders.map((o) => o.id);
      if (testOrderIds.length) {
        await prisma.deliveryNotification.deleteMany({ where: { orderId: { in: testOrderIds } } });
        await prisma.orderDelivery.deleteMany({ where: { orderId: { in: testOrderIds } } });
        await prisma.supplierOrderAttempt.deleteMany({ where: { orderId: { in: testOrderIds } } });
        await prisma.fulfillmentOutbox.deleteMany({ where: { orderId: { in: testOrderIds } } });
        await prisma.paymentTransaction.deleteMany({ where: { orderId: { in: testOrderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: testOrderIds } } });
      }
      await prisma.supplierSyncCursor.update({
        where: { id: "stock-lara" },
        data: { cursor: BigInt(0), lastPolledAt: null }
      });
    });

    async function cleanupP02Users(telegramIds: string[]) {
      const users = await prisma.user.findMany({
        where: { telegramId: { in: telegramIds } },
        select: { id: true }
      });
      const userIds = users.map((u) => u.id);
      if (!userIds.length) return;
      const orders = await prisma.order.findMany({
        where: { userId: { in: userIds } },
        select: { id: true }
      });
      const orderIds = orders.map((o) => o.id);
      if (orderIds.length) {
        await prisma.refundRequest.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.duplicatePaymentReview.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.deliveryNotification.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.fulfillmentOutbox.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await prisma.termsAcceptance.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.cartItem.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }

    it("serializes checkout across clients and channels, preserves alias keys and blocks second approval", async () => {
      await cleanupP02Users(["777090"]);
      const second = createPrismaClient(dbUrl);
      try {
        const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
        const user = await upsertTelegramUser(prisma, { telegramId: "777090", username: "p02_race" });
        await acceptFixtureTerms(prisma, user.id, "MINIAPP");
        const items = [{ productId: product.id, quantity: 1 }];
        const [a, b] = await Promise.all([
          createCheckoutOrder(prisma, {
            userId: user.id,
            items,
            source: "MINIAPP",
            idempotencyKey: "p02-a-unique",
            expectedTotalXtr: product.sellingPriceXtr
          }),
          createCheckoutOrder(second, {
            userId: user.id,
            items,
            source: "BOT",
            idempotencyKey: "p02-b-unique"
          })
        ]);
        expect(a.id).toBe(b.id);
        expect(a.invoicePayload).toBe(b.invoicePayload);
        expect(await prisma.order.count({ where: { userId: user.id } })).toBe(1);
        expect(await prisma.checkoutRequestAlias.count({ where: { orderId: a.id } })).toBe(1);

        const check = {
          telegramId: user.telegramId,
          invoicePayload: a.invoicePayload,
          totalAmountXtr: a.totalXtr,
          currency: "XTR"
        };
        const answers = await Promise.all([
          validatePreCheckout(prisma, { ...check, preCheckoutQueryId: "p02-query-a" }),
          validatePreCheckout(second, { ...check, preCheckoutQueryId: "p02-query-b" })
        ]);
        expect(answers.filter((x) => x.ok)).toHaveLength(1);
        const claimed = await prisma.order.findUniqueOrThrow({ where: { id: a.id } });
        expect(claimed.preCheckoutApprovedAt).not.toBeNull();
        expect(
          (await validatePreCheckout(second, { ...check, preCheckoutQueryId: claimed.preCheckoutQueryId! })).ok
        ).toBe(true);

        expect(await abandonUnapprovedCheckout(second, user.id, a.id)).toBe("LOCKED");
        await expect(
          createCheckoutOrder(second, {
            userId: user.id,
            items,
            source: "MINIAPP",
            idempotencyKey: "p02-new-key"
          })
        ).rejects.toMatchObject({ code: "PAYMENT_PENDING" });

        await prisma.order.update({ where: { id: a.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
        expect((await getPendingCheckout(second, user.id))?.paymentPending).toBe(true);

        let dispatched = 0;
        const late = await verifyAndRecordSuccessfulPayment(second, {
          ...check,
          telegramPaymentChargeId: "p02-late-charge",
          dispatchFulfillment: async () => {
            dispatched += 1;
          }
        });
        expect(late.enqueueOutbox).toBe(false);
        expect(dispatched).toBe(0);
        const held = await prisma.order.findUniqueOrThrow({ where: { id: a.id } });
        expect(held.status).toBe("PAID_VERIFIED");
        expect(held.requiresManualReview).toBe(true);
        expect(await prisma.paymentTransaction.count({ where: { orderId: a.id, status: "VERIFIED" } })).toBe(1);
        expect(await prisma.fulfillmentOutbox.count({ where: { orderId: a.id } })).toBe(0);

        const adapter = new MockStockLaraAdapter();
        expect((await processOrderFulfillment(prisma, adapter, a.id)).status).toBe("SKIPPED");
        expect(adapter.getRecordedOrderCount()).toBe(0);

        const replay = await createCheckoutOrder(second, {
          userId: user.id,
          items,
          source: "BOT",
          idempotencyKey: "p02-b-unique"
        });
        expect(replay.id).toBe(a.id);
        expect(replay.status).toBe("PAID_VERIFIED");
        expect(await prisma.order.count({ where: { userId: user.id } })).toBe(1);
      } finally {
        await second.$disconnect();
        await cleanupP02Users(["777090"]);
      }
    });

    it("serializes abandonment versus approval and records late payment without fulfillment", async () => {
      await cleanupP02Users(["777091"]);
      const second = createPrismaClient(dbUrl);
      try {
        const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
        const user = await upsertTelegramUser(prisma, { telegramId: "777091", username: "p02_cancel" });
        await acceptFixtureTerms(prisma, user.id, "MINIAPP");
        const items = [{ productId: product.id, quantity: 1 }];
        const order = await createCheckoutOrder(prisma, {
          userId: user.id,
          items,
          source: "MINIAPP",
          idempotencyKey: "p02-cancel-race"
        });
        const check = {
          telegramId: user.telegramId,
          invoicePayload: order.invoicePayload,
          totalAmountXtr: order.totalXtr,
          currency: "XTR"
        };
        const [abandon, approval] = await Promise.all([
          abandonUnapprovedCheckout(prisma, user.id, order.id),
          validatePreCheckout(second, { ...check, preCheckoutQueryId: "p02-cancel-query" })
        ]);
        expect(Number(abandon === "ABANDONED") + Number(approval.ok)).toBe(1);
        if (abandon === "ABANDONED") {
          expect((await validatePreCheckout(second, { ...check, preCheckoutQueryId: "p02-reopen-old" })).ok).toBe(
            false
          );
          const fresh = await createCheckoutOrder(prisma, {
            userId: user.id,
            items,
            source: "BOT",
            idempotencyKey: "p02-after-cancel"
          });
          expect(fresh.id).not.toBe(order.id);
          const paid = await verifyAndRecordSuccessfulPayment(second, {
            ...check,
            telegramPaymentChargeId: "p02-after-abandon-charge"
          });
          expect(paid.enqueueOutbox).toBe(false);
          expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).requiresManualReview).toBe(true);
          expect((await getPendingCheckout(prisma, user.id))?.id).toBe(fresh.id);
        } else {
          expect(abandon).toBe("LOCKED");
          expect((await getPendingCheckout(prisma, user.id))?.paymentPending).toBe(true);
        }
      } finally {
        await second.$disconnect();
        await cleanupP02Users(["777091"]);
      }
    });

    it("enforces deterministic abandon/approve orderings, expiry semantics, parallel same-charge delivery, stock lock, and key isolation", async () => {
      await cleanupP02Users(["777092", "777093", "777094", "777095", "777096", "777097", "777098", "777099"]);
      const second = createPrismaClient(dbUrl);
      const finiteSku = "TV-P02-FINITE-TEST";
      let finiteProductId: string | null = null;
      try {
        const p1 = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
        const p2 = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-SEC-PROTON-3M" } });

        // 1. Abandon first -> approve rejected, fresh order permitted
        const u1 = await upsertTelegramUser(prisma, { telegramId: "777092", username: "p02_det_abandon" });
        await acceptFixtureTerms(prisma, u1.id, "MINIAPP");
        const o1 = await createCheckoutOrder(prisma, {
          userId: u1.id,
          items: [{ productId: p1.id, quantity: 1 }],
          source: "MINIAPP",
          idempotencyKey: "p02-det-1"
        });
        expect(await abandonUnapprovedCheckout(prisma, u1.id, o1.id)).toBe("ABANDONED");
        expect(
          (
            await validatePreCheckout(second, {
              telegramId: u1.telegramId,
              invoicePayload: o1.invoicePayload,
              totalAmountXtr: o1.totalXtr,
              currency: "XTR",
              preCheckoutQueryId: "p02-det-q1"
            })
          ).ok
        ).toBe(false);
        const o1Fresh = await createCheckoutOrder(second, {
          userId: u1.id,
          items: [{ productId: p1.id, quantity: 1 }],
          source: "BOT",
          idempotencyKey: "p02-det-1-fresh"
        });
        expect(o1Fresh.id).not.toBe(o1.id);

        // 2. Approve first -> abandon LOCKED, second query rejected, query collision across orders rejected
        const u2 = await upsertTelegramUser(prisma, { telegramId: "777093", username: "p02_det_approve" });
        await acceptFixtureTerms(prisma, u2.id, "MINIAPP");
        const o2 = await createCheckoutOrder(prisma, {
          userId: u2.id,
          items: [{ productId: p1.id, quantity: 1 }],
          source: "MINIAPP",
          idempotencyKey: "p02-det-2"
        });
        expect(
          (
            await validatePreCheckout(prisma, {
              telegramId: u2.telegramId,
              invoicePayload: o2.invoicePayload,
              totalAmountXtr: o2.totalXtr,
              currency: "XTR",
              preCheckoutQueryId: "p02-shared-query"
            })
          ).ok
        ).toBe(true);
        expect(await abandonUnapprovedCheckout(second, u2.id, o2.id)).toBe("LOCKED");
        expect(
          (
            await validatePreCheckout(second, {
              telegramId: u2.telegramId,
              invoicePayload: o2.invoicePayload,
              totalAmountXtr: o2.totalXtr,
              currency: "XTR",
              preCheckoutQueryId: "p02-shared-query-other"
            })
          ).ok
        ).toBe(false);

        // 3. Reusing already claimed queryId on a DIFFERENT order fails closed
        expect(
          (
            await validatePreCheckout(second, {
              telegramId: u1.telegramId,
              invoicePayload: o1Fresh.invoicePayload,
              totalAmountXtr: o1Fresh.totalXtr,
              currency: "XTR",
              preCheckoutQueryId: "p02-shared-query"
            })
          ).ok
        ).toBe(false);

        // 4. Expired unapproved clears & lets new checkout proceed; expired approved stays pending
        const u3 = await upsertTelegramUser(prisma, { telegramId: "777094", username: "p02_exp_unapproved" });
        await acceptFixtureTerms(prisma, u3.id, "MINIAPP");
        const o3 = await createCheckoutOrder(prisma, {
          userId: u3.id,
          items: [{ productId: p1.id, quantity: 1 }],
          source: "MINIAPP",
          idempotencyKey: "p02-exp-1"
        });
        await prisma.order.update({ where: { id: o3.id }, data: { expiresAt: new Date(Date.now() - 2000) } });
        expect(await getPendingCheckout(prisma, u3.id)).toBeNull();
        expect(
          (
            await validatePreCheckout(prisma, {
              telegramId: u3.telegramId,
              invoicePayload: o3.invoicePayload,
              totalAmountXtr: o3.totalXtr,
              currency: "XTR",
              preCheckoutQueryId: "p02-exp-q1"
            })
          ).ok
        ).toBe(false);
        const o3Next = await createCheckoutOrder(second, {
          userId: u3.id,
          items: [{ productId: p1.id, quantity: 1 }],
          source: "MINIAPP",
          idempotencyKey: "p02-exp-2"
        });
        expect(o3Next.id).not.toBe(o3.id);
        expect((await prisma.order.findUniqueOrThrow({ where: { id: o3.id } })).status).toBe("EXPIRED");

        // 5. Parallel same-charge payment with two clients + distinct charge -> 1 payment & 1 duplicate review
        const u4 = await upsertTelegramUser(prisma, { telegramId: "777095", username: "p02_pay_parallel" });
        await acceptFixtureTerms(prisma, u4.id, "MINIAPP");
        const o4 = await createCheckoutOrder(prisma, {
          userId: u4.id,
          items: [{ productId: p1.id, quantity: 1 }],
          source: "MINIAPP",
          idempotencyKey: "p02-pay-race"
        });
        await prisma.cartItem.createMany({
          data: [
            { userId: u4.id, productId: p1.id, quantity: 1 },
            { userId: u4.id, productId: p2.id, quantity: 2 }
          ]
        });
        let parallelDispatches = 0;
        const [payA, payB] = await Promise.all([
          verifyAndRecordSuccessfulPayment(prisma, {
            telegramId: u4.telegramId,
            invoicePayload: o4.invoicePayload,
            totalAmountXtr: o4.totalXtr,
            currency: "XTR",
            telegramPaymentChargeId: "p02-parallel-same-charge",
            dispatchFulfillment: async () => {
              parallelDispatches += 1;
            }
          }),
          verifyAndRecordSuccessfulPayment(second, {
            telegramId: u4.telegramId,
            invoicePayload: o4.invoicePayload,
            totalAmountXtr: o4.totalXtr,
            currency: "XTR",
            telegramPaymentChargeId: "p02-parallel-same-charge",
            dispatchFulfillment: async () => {
              parallelDispatches += 1;
            }
          })
        ]);
        expect([payA.alreadyProcessed, payB.alreadyProcessed].filter((v) => !v)).toHaveLength(1);
        expect(payA.duplicateChargeFlagged).toBe(false);
        expect(payB.duplicateChargeFlagged).toBe(false);
        expect(parallelDispatches).toBe(1);
        expect(await prisma.paymentTransaction.count({ where: { orderId: o4.id } })).toBe(1);
        expect(await prisma.fulfillmentOutbox.count({ where: { orderId: o4.id } })).toBe(1);
        // Conservative cart cleanup removed only p1 qty=1 and preserved unrelated p2 qty=2
        expect(await prisma.cartItem.findUnique({ where: { userId_productId: { userId: u4.id, productId: p1.id } } })).toBeNull();
        expect(await prisma.cartItem.findUnique({ where: { userId_productId: { userId: u4.id, productId: p2.id } } })).not.toBeNull();

        const distinctDup = await verifyAndRecordSuccessfulPayment(second, {
          telegramId: u4.telegramId,
          invoicePayload: o4.invoicePayload,
          totalAmountXtr: o4.totalXtr,
          currency: "XTR",
          telegramPaymentChargeId: "p02-distinct-charge-dup",
          dispatchFulfillment: async () => {
            parallelDispatches += 1;
          }
        });
        expect(distinctDup.duplicateChargeFlagged).toBe(true);
        expect(parallelDispatches).toBe(1);
        expect(await prisma.duplicatePaymentReview.count({ where: { orderId: o4.id } })).toBe(1);

        // 6. Key conflicts, active basket mismatch, and cross-customer key isolation
        const u5 = await upsertTelegramUser(prisma, { telegramId: "777096", username: "p02_key_iso_a" });
        const u6 = await upsertTelegramUser(prisma, { telegramId: "777097", username: "p02_key_iso_b" });
        await acceptFixtureTerms(prisma, u5.id, "MINIAPP");
        await acceptFixtureTerms(prisma, u6.id, "MINIAPP");
        const o5 = await createCheckoutOrder(prisma, {
          userId: u5.id,
          items: [{ productId: p1.id, quantity: 1 }],
          source: "MINIAPP",
          idempotencyKey: "p02-shared-idem"
        });
        await expect(
          createCheckoutOrder(second, {
            userId: u5.id,
            items: [{ productId: p2.id, quantity: 1 }],
            source: "MINIAPP",
            idempotencyKey: "p02-shared-idem"
          })
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
        await expect(
          createCheckoutOrder(second, {
            userId: u5.id,
            items: [{ productId: p2.id, quantity: 1 }],
            source: "MINIAPP",
            idempotencyKey: "p02-other-key"
          })
        ).rejects.toMatchObject({ code: "PENDING_CHECKOUT_EXISTS" });
        const o6 = await createCheckoutOrder(second, {
          userId: u6.id,
          items: [{ productId: p1.id, quantity: 1 }],
          source: "MINIAPP",
          idempotencyKey: "p02-shared-idem"
        });
        expect(o6.id).not.toBe(o5.id);

        // 7. Finite stock last unit serialized across two customers with parallel PG clients
        const createdProd = await prisma.product.create({
          data: {
            sku: finiteSku,
            supplierProductId: `MOCK-${finiteSku}`,
            supplierSource: "mock",
            categoryId: p1.categoryId,
            title: "P02 Finite Stock Fixture",
            slug: "p02-finite-stock-fixture",
            shortDescription: "Single unit concurrency fixture",
            description: "Single unit concurrency fixture",
            supplierCostDecimal: p1.supplierCostDecimal,
            supplierCurrency: "USD",
            supplierStock: 1,
            supplierStockUnlimited: false,
            deliveryMode: "INSTANT",
            sellingPriceXtr: p1.sellingPriceXtr,
            resaleAuthorized: true,
            isActive: true
          }
        });
        finiteProductId = createdProd.id;
        const u7 = await upsertTelegramUser(prisma, { telegramId: "777098", username: "p02_stock_a" });
        const u8 = await upsertTelegramUser(prisma, { telegramId: "777099", username: "p02_stock_b" });
        await acceptFixtureTerms(prisma, u7.id, "MINIAPP");
        await acceptFixtureTerms(prisma, u8.id, "MINIAPP");
        const stockRace = await Promise.allSettled([
          createCheckoutOrder(prisma, {
            userId: u7.id,
            items: [{ productId: createdProd.id, quantity: 1 }],
            source: "MINIAPP",
            idempotencyKey: "p02-stock-race-1"
          }),
          createCheckoutOrder(second, {
            userId: u8.id,
            items: [{ productId: createdProd.id, quantity: 1 }],
            source: "MINIAPP",
            idempotencyKey: "p02-stock-race-2"
          })
        ]);
        expect(stockRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        const rejectedRace = stockRace.find((r) => r.status === "rejected") as PromiseRejectedResult;
        expect(rejectedRace.reason).toMatchObject({ code: "OUT_OF_STOCK" });
        expect(await prisma.orderItem.count({ where: { productId: createdProd.id } })).toBe(1);
      } finally {
        if (finiteProductId) {
          const itemOrders = await prisma.orderItem.findMany({
            where: { productId: finiteProductId },
            select: { orderId: true }
          });
          if (itemOrders.length) {
            await prisma.order.deleteMany({ where: { id: { in: itemOrders.map((i) => i.orderId) } } });
          }
          await prisma.product.deleteMany({ where: { id: finiteProductId } });
        }
        await second.$disconnect();
        await cleanupP02Users(["777092", "777093", "777094", "777095", "777096", "777097", "777098", "777099"]);
      }
    });

    const p03Actor = { adminId: "p03-fixture-operator", adminRole: "OPS_MANAGER" as const };
    async function p03RefundFixture(telegramId: string) {
      const user = await upsertTelegramUser(prisma, { telegramId, username: `p03_${telegramId}` });
      await acceptFixtureTerms(prisma, user.id, "MINIAPP");
      const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
      const order = await createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: product.id, quantity: 1 }],
        source: "MINIAPP"
      });
      const charge = `fixture-p03-${order.id}`;
      await verifyAndRecordSuccessfulPayment(prisma, {
        telegramId,
        invoicePayload: order.invoicePayload,
        totalAmountXtr: order.totalXtr,
        currency: "XTR",
        telegramPaymentChargeId: charge,
        recoveredFromLedger: true
      });
      expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).requiresManualReview).toBe(true);
      const refund = await requestOrderRefund(prisma, {
        orderId: order.id,
        userId: user.id,
        reason: "P03 simulated recovery"
      });
      const incoming: LedgerTransaction = {
        id: charge,
        amount: order.totalXtr,
        date: Math.floor(Date.now() / 1000),
        source: {
          type: "user",
          transaction_type: "invoice_payment",
          user: { id: Number(telegramId) },
          invoice_payload: order.invoicePayload
        }
      };
      const outgoing: LedgerTransaction = {
        id: charge,
        amount: order.totalXtr,
        date: incoming.date,
        receiver: incoming.source
      };
      return { user, order, refund, charge, incoming, outgoing };
    }

    it("P03 serializes concurrent refund actions and finalizes exactly once", async () => {
      await cleanupP02Users(["777101"]);
      const second = createPrismaClient(dbUrl);
      try {
        const f = await p03RefundFixture("777101");
        let calls = 0;
        let unblock!: () => void;
        const barrier = new Promise<void>((resolve) => {
          unblock = resolve;
        });
        let entered!: () => void;
        const started = new Promise<void>((resolve) => {
          entered = resolve;
        });
        const params = {
          ...p03Actor,
          refundRequestId: f.refund.id,
          approve: true,
          livePaymentsEnabled: true,
          telegramRefundFn: async () => {
            calls++;
            entered();
            await barrier;
          }
        };
        const first = processRefundRequest(prisma, params);
        try {
          await Promise.race([
            started,
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Refund barrier timeout")), 10_000))
          ]);
          const competing = await Promise.allSettled([
            processRefundRequest(second, params),
            processRefundRequest(second, { ...params, approve: false })
          ]);
          expect(competing.every((r) => r.status === "rejected")).toBe(true);
          expect(calls).toBe(1);
          expect((await prisma.refundRequest.findUniqueOrThrow({ where: { id: f.refund.id } })).status).toBe(
            "PROCESSING"
          );
        } finally {
          unblock();
          await first;
        }
        const final = await prisma.refundRequest.findUniqueOrThrow({ where: { id: f.refund.id } });
        expect(final.status).toBe("PROCESSED");
        expect(final.externalEvidenceSource).toBe("TELEGRAM_ACK");
        expect(final.attemptCount).toBe(1);
        expect((await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } })).status).toBe("REFUNDED");
        expect(
          (await prisma.paymentTransaction.findUniqueOrThrow({ where: { telegramPaymentChargeId: f.charge } })).status
        ).toBe("REFUNDED");
        await reconcileRefund(second, { ...p03Actor, refundRequestId: f.refund.id, offset: 0 }, async () => {
          throw new Error("Already processed must not read ledger");
        });
        expect(calls).toBe(1);
        expect(await prisma.auditLog.count({ where: { targetId: f.refund.id, action: "REFUND_PROCESSED" } })).toBe(1);
      } finally {
        await second.$disconnect();
        await cleanupP02Users(["777101"]);
      }
    });

    it("P03 recovers provider success when receipt persistence fails, with no second refund", async () => {
      await cleanupP02Users(["777102"]);
      const f = await p03RefundFixture("777102");
      let calls = 0;
      try {
        await prisma.$executeRawUnsafe(
          `CREATE OR REPLACE FUNCTION p03_fail_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."externalConfirmedAt" IS NOT NULL AND OLD."externalConfirmedAt" IS NULL THEN RAISE EXCEPTION 'fixture receipt write failure'; END IF; RETURN NEW; END; $$`
        );
        await prisma.$executeRawUnsafe(
          `CREATE TRIGGER p03_fail_receipt_trigger BEFORE UPDATE ON "RefundRequest" FOR EACH ROW EXECUTE FUNCTION p03_fail_receipt()`
        );
        const params = {
          ...p03Actor,
          refundRequestId: f.refund.id,
          approve: true,
          livePaymentsEnabled: true,
          telegramRefundFn: async () => {
            calls++;
          }
        };
        try {
          await expect(processRefundRequest(prisma, params)).rejects.toThrow();
        } finally {
          await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS p03_fail_receipt_trigger ON "RefundRequest"`);
          await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS p03_fail_receipt()`);
        }
        const unresolved = await prisma.refundRequest.findUniqueOrThrow({ where: { id: f.refund.id } });
        expect(unresolved.status).toBe("PROCESSING");
        expect(unresolved.externalConfirmedAt).toBeNull();
        expect(calls).toBe(1);
        await expect(processRefundRequest(prisma, params)).rejects.toThrow(/cannot be re-run automatically/);
        const empty: LedgerReader = async () => ({
          transactions: [
            f.incoming,
            { ...f.outgoing, amount: f.outgoing.amount + 1 },
            { ...f.outgoing, receiver: { ...f.outgoing.receiver!, user: { id: 777999 } } }
          ],
          nextOffset: 100
        });
        expect(await reconcileRefund(prisma, { ...p03Actor, refundRequestId: f.refund.id, offset: 0 }, empty)).toEqual({
          outcome: "NOT_CONFIRMED",
          nextOffset: 100
        });
        expect((await prisma.refundRequest.findUniqueOrThrow({ where: { id: f.refund.id } })).status).toBe(
          "PROCESSING"
        );
        const reader: LedgerReader = async () => ({ transactions: [f.outgoing], nextOffset: null });
        expect(
          (await reconcileRefund(prisma, { ...p03Actor, refundRequestId: f.refund.id, offset: 100 }, reader)).outcome
        ).toBe("CONFIRMED");
        const done = await prisma.refundRequest.findUniqueOrThrow({ where: { id: f.refund.id } });
        expect(done.status).toBe("PROCESSED");
        expect(done.externalEvidenceSource).toBe("TELEGRAM_LEDGER");
        expect(done.attemptCount).toBe(1);
        expect(calls).toBe(1);
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS p03_fail_receipt_trigger ON "RefundRequest"`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS p03_fail_receipt()`);
        await cleanupP02Users(["777102"]);
      }
    });

    it("P03 persists receipt before accounting, then recovers locally with network disabled", async () => {
      await cleanupP02Users(["777103"]);
      const f = await p03RefundFixture("777103");
      let calls = 0;
      try {
        await prisma.$executeRawUnsafe(
          `CREATE OR REPLACE FUNCTION p03_fail_accounting() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'REFUNDED' AND OLD.status <> 'REFUNDED' THEN RAISE EXCEPTION 'fixture accounting failure'; END IF; RETURN NEW; END; $$`
        );
        await prisma.$executeRawUnsafe(
          `CREATE TRIGGER p03_fail_accounting_trigger BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION p03_fail_accounting()`
        );
        const params = {
          ...p03Actor,
          refundRequestId: f.refund.id,
          approve: true,
          livePaymentsEnabled: true,
          telegramRefundFn: async () => {
            calls++;
          }
        };
        try {
          await expect(processRefundRequest(prisma, params)).rejects.toThrow();
        } finally {
          await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS p03_fail_accounting_trigger ON "Order"`);
          await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS p03_fail_accounting()`);
        }
        const recorded = await prisma.refundRequest.findUniqueOrThrow({ where: { id: f.refund.id } });
        expect(recorded.status).toBe("PROCESSING");
        expect(recorded.externalConfirmedAt).not.toBeNull();
        expect(recorded.externalEvidenceSource).toBe("TELEGRAM_ACK");
        expect(
          (await prisma.paymentTransaction.findUniqueOrThrow({ where: { telegramPaymentChargeId: f.charge } })).status
        ).toBe("VERIFIED");
        await reconcileRefund(prisma, { ...p03Actor, refundRequestId: f.refund.id, offset: 0 }, async () => {
          throw new Error("Local-only finalize must not read ledger");
        });
        expect((await prisma.refundRequest.findUniqueOrThrow({ where: { id: f.refund.id } })).status).toBe("PROCESSED");
        expect(calls).toBe(1);
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS p03_fail_accounting_trigger ON "Order"`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS p03_fail_accounting()`);
        await cleanupP02Users(["777103"]);
      }
    });

    it("P03 matches positive ledger evidence, retains unknown holds, and resolves only genuine duplicate refunds", async () => {
      await cleanupP02Users(["777104"]);
      try {
        const user = await upsertTelegramUser(prisma, { telegramId: "777104", username: "p03_recovery" });
        await acceptFixtureTerms(prisma, user.id, "BOT");
        const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
        const order = await createCheckoutOrder(prisma, {
          userId: user.id,
          items: [{ productId: product.id, quantity: 1 }],
          source: "BOT"
        });
        expect(
          (
            await validatePreCheckout(prisma, {
              telegramId: user.telegramId,
              invoicePayload: order.invoicePayload,
              totalAmountXtr: order.totalXtr,
              currency: "XTR",
              preCheckoutQueryId: `p03-query-${order.id}`
            })
          ).ok
        ).toBe(true);
        const args = { ...p03Actor, orderId: order.id, offset: 0 };
        expect(
          (await recoverCheckoutPayment(prisma, args, async () => ({ transactions: [], nextOffset: null }))).outcome
        ).toBe("NOT_CONFIRMED");
        expect((await getPendingCheckout(prisma, user.id))?.paymentPending).toBe(true);
        const incoming: LedgerTransaction = {
          id: `p03-primary-${order.id}`,
          amount: order.totalXtr,
          date: Math.floor(Date.now() / 1000),
          source: {
            type: "user",
            transaction_type: "invoice_payment",
            user: { id: 777104 },
            invoice_payload: order.invoicePayload
          }
        };
        const target = {
          telegramId: "777104",
          invoicePayload: order.invoicePayload,
          amountXtr: order.totalXtr,
          earliest: order.createdAt,
          chargeId: incoming.id
        };
        expect(incomingMatches(incoming, target)).toBe(true);
        expect(incomingMatches({ ...incoming, nanostar_amount: 1 }, target)).toBe(false);
        expect(
          incomingMatches({ ...incoming, source: { ...incoming.source!, invoice_payload: "wrong" } }, target)
        ).toBe(false);
        expect(outgoingRefundMatches(incoming, target)).toBe(false);
        expect(
          (await recoverCheckoutPayment(prisma, args, async () => ({ transactions: [incoming], nextOffset: null })))
            .outcome
        ).toBe("RECORDED_FOR_REVIEW");
        const held = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
        expect(held.status).toBe("PAID_VERIFIED");
        expect(held.requiresManualReview).toBe(true);
        expect(await prisma.fulfillmentOutbox.count({ where: { orderId: order.id } })).toBe(0);
        const dup = { ...incoming, id: `p03-duplicate-${order.id}` };
        await verifyAndRecordSuccessfulPayment(prisma, {
          telegramId: user.telegramId,
          invoicePayload: order.invoicePayload,
          totalAmountXtr: order.totalXtr,
          currency: "XTR",
          telegramPaymentChargeId: dup.id
        });
        const dp = { ...p03Actor, chargeId: dup.id, incomingOffset: 0, outgoingOffset: 100 };
        const refund: LedgerTransaction = { id: dup.id, amount: dup.amount, date: dup.date, receiver: dup.source };
        expect(
          (
            await reconcileDuplicateRefund(prisma, dp, async (offset) => ({
              transactions: offset === 0 ? [dup] : [],
              nextOffset: null
            }))
          ).outcome
        ).toBe("NOT_CONFIRMED");
        expect(
          (
            await reconcileDuplicateRefund(prisma, dp, async (offset) => ({
              transactions: offset === 0 ? [dup] : [refund],
              nextOffset: null
            }))
          ).outcome
        ).toBe("CONFIRMED");
        expect((await prisma.duplicatePaymentReview.findUniqueOrThrow({ where: { telegramChargeId: dup.id } })).resolvedAt).not.toBeNull();
        expect(
          (await prisma.paymentTransaction.findUniqueOrThrow({ where: { telegramPaymentChargeId: incoming.id } })).status
        ).toBe("VERIFIED");
        expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PAID_VERIFIED");
      } finally {
        await cleanupP02Users(["777104"]);
      }
    });

    it("P03 enforces concurrency/races across refund creation, worker guards, stale supplier FAILED CAS, duplicate collisions, and post-refund delivery access", async () => {
      await cleanupP02Users(["777105", "777106", "777107"]);
      const second = createPrismaClient(dbUrl);
      try {
        const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
        const adapter = new MockStockLaraAdapter();

        // 1. Concurrent refund requests + concurrent checkout recovery
        const u5 = await upsertTelegramUser(prisma, { telegramId: "777105", username: "p03_race_create" });
        await acceptFixtureTerms(prisma, u5.id, "MINIAPP");
        const o5 = await createCheckoutOrder(prisma, {
          userId: u5.id,
          items: [{ productId: product.id, quantity: 1 }],
          source: "MINIAPP"
        });
        const tx5: LedgerTransaction = {
          id: `fixture-p03-race-${o5.id}`,
          amount: o5.totalXtr,
          date: Math.floor(Date.now() / 1000),
          source: {
            type: "user",
            transaction_type: "invoice_payment",
            user: { id: 777105 },
            invoice_payload: o5.invoicePayload
          }
        };
        const recoveries = await Promise.allSettled([
          recoverCheckoutPayment(prisma, { ...p03Actor, orderId: o5.id, offset: 0 }, async () => ({
            transactions: [tx5],
            nextOffset: null
          })),
          recoverCheckoutPayment(second, { ...p03Actor, orderId: o5.id, offset: 0 }, async () => ({
            transactions: [tx5],
            nextOffset: null
          }))
        ]);
        const fulfilledRecoveries = recoveries.filter(
          (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof recoverCheckoutPayment>>> =>
            r.status === "fulfilled"
        );
        expect(fulfilledRecoveries.length).toBeGreaterThanOrEqual(1);
        expect(fulfilledRecoveries.every((r) => r.value.outcome === "RECORDED_FOR_REVIEW")).toBe(true);
        expect(fulfilledRecoveries.reduce((sum, r) => sum + r.value.recorded, 0)).toBe(1);
        for (const rej of recoveries.filter((r): r is PromiseRejectedResult => r.status === "rejected")) {
          expect(String(rej.reason)).toMatch(/Order is no longer an unresolved unpaid checkout/);
        }
        expect(await prisma.paymentTransaction.count({ where: { orderId: o5.id } })).toBe(1);
        expect(await prisma.fulfillmentOutbox.count({ where: { orderId: o5.id } })).toBe(0);

        // Held order is never fulfilled or recovered by worker outbox/stranded recovery
        expect((await processOrderFulfillment(prisma, adapter, o5.id)).status).toBe("SKIPPED");
        expect(adapter.getRecordedOrderCount()).toBe(0);

        // Concurrent requestOrderRefund calls produce exactly 1 RefundRequest
        const refRace = await Promise.allSettled([
          requestOrderRefund(prisma, { orderId: o5.id, userId: u5.id, reason: "Concurrent refund 1" }),
          requestOrderRefund(second, { orderId: o5.id, userId: u5.id, reason: "Concurrent refund 2" })
        ]);
        expect(refRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(await prisma.refundRequest.count({ where: { orderId: o5.id } })).toBe(1);
        const createdRef = (refRace.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<
          Awaited<ReturnType<typeof requestOrderRefund>>
        >).value;
        expect(createdRef.preRefundOrderStatus).toBe("PAID_VERIFIED");

        // Rejecting restores PAID_VERIFIED with requiresManualReview=true
        const rejectedRef = await processRefundRequest(prisma, {
          ...p03Actor,
          refundRequestId: createdRef.id,
          approve: false,
          adminNote: "Rejected recovery refund"
        });
        expect(rejectedRef.status).toBe("REJECTED");
        const restoredO5 = await prisma.order.findUniqueOrThrow({ where: { id: o5.id } });
        expect(restoredO5.status).toBe("PAID_VERIFIED");
        expect(restoredO5.requiresManualReview).toBe(true);

        // 2. Fulfilled order -> stale FAILED supplier reconcile cannot overwrite; delivery locked once REFUND_REQUESTED/REFUNDED; exact profit math
        const u6 = await upsertTelegramUser(prisma, { telegramId: "777106", username: "p03_delivery_lock" });
        await acceptFixtureTerms(prisma, u6.id, "MINIAPP");
        const o6 = await createCheckoutOrder(prisma, {
          userId: u6.id,
          items: [{ productId: product.id, quantity: 1 }],
          source: "MINIAPP"
        });
        await verifyAndRecordSuccessfulPayment(prisma, {
          telegramId: u6.telegramId,
          invoicePayload: o6.invoicePayload,
          totalAmountXtr: o6.totalXtr,
          currency: "XTR",
          telegramPaymentChargeId: `DEV-SIM-P03-${o6.orderNumber}`,
          dispatchFulfillment: async (ordId) => {
            await processOrderFulfillment(prisma, adapter, ordId);
          }
        });
        expect((await getDecryptedDeliveryForCustomer(prisma, { orderId: o6.id, userId: u6.id }))).not.toBeNull();

        adapter.setFaultMode("reconcile_failed");
        const staleReconcile = await reconcileOrderWithSupplier(prisma, adapter, o6.id);
        expect(staleReconcile.reconciled).toBe(false);
        expect((await prisma.order.findUniqueOrThrow({ where: { id: o6.id } })).status).toBe("FULFILLED");
        adapter.setFaultMode("normal");

        const ref6 = await requestOrderRefund(prisma, {
          orderId: o6.id,
          userId: u6.id,
          reason: "Post-fulfillment refund"
        });
        expect((await prisma.order.findUniqueOrThrow({ where: { id: o6.id } })).status).toBe("REFUND_REQUESTED");
        expect(await getDecryptedDeliveryForCustomer(prisma, { orderId: o6.id, userId: u6.id })).toBeNull();

        await processRefundRequest(prisma, {
          ...p03Actor,
          refundRequestId: ref6.id,
          approve: true
        });
        expect(await getDecryptedDeliveryForCustomer(prisma, { orderId: o6.id, userId: u6.id })).toBeNull();
        expect(await prisma.orderDelivery.count({ where: { orderId: o6.id } })).toBe(1);
        const o6Done = await prisma.order.findUniqueOrThrow({ where: { id: o6.id } });
        const expectedRefundUsd = roundMoney(o6Done.totalXtr * Number(o6Done.xtrUsdPayoutRate), 4);
        const expectedProfitUsd = roundMoney(
          Number(o6Done.realizedRevenueUsd) - expectedRefundUsd - Number(o6Done.realizedSupplierCostUsd ?? 0),
          4
        );
        expect(Number(o6Done.realizedRefundUsd)).toBe(expectedRefundUsd);
        expect(Number(o6Done.realizedProfitUsd)).toBe(expectedProfitUsd);
        expect(await prisma.auditLog.count({ where: { targetId: ref6.id, action: "REFUND_PROCESSED" } })).toBe(1);

        // 3. Stranded/outbox guard + pre-existing PENDING with attemptCount > 0 + duplicate charge collision
        const u7 = await upsertTelegramUser(prisma, { telegramId: "777107", username: "p03_guards" });
        await acceptFixtureTerms(prisma, u7.id, "BOT");
        const o7 = await createCheckoutOrder(prisma, {
          userId: u7.id,
          items: [{ productId: product.id, quantity: 1 }],
          source: "BOT"
        });
        const primaryCharge7 = `fixture-p03-primary-${o7.id}`;
        await verifyAndRecordSuccessfulPayment(prisma, {
          telegramId: u7.telegramId,
          invoicePayload: o7.invoicePayload,
          totalAmountXtr: o7.totalXtr,
          currency: "XTR",
          telegramPaymentChargeId: primaryCharge7,
          recoveredFromLedger: true
        });
        await prisma.fulfillmentOutbox.upsert({
          where: { orderId: o7.id },
          update: { dispatchedAt: null },
          create: { orderId: o7.id }
        });
        await drainFulfillmentOutbox();
        const o7Ref = await requestOrderRefund(prisma, {
          orderId: o7.id,
          userId: u7.id,
          reason: "Worker + attemptCount guard"
        });
        expect((await processOrderFulfillment(prisma, adapter, o7.id)).status).toBe("SKIPPED");
        await prisma.order.update({ where: { id: o7.id }, data: { status: "FULFILLMENT_QUEUED", paidAt: new Date(Date.now() - 180_000) } });
        await recoverStrandedPaidOrders();
        expect((await processOrderFulfillment(prisma, adapter, o7.id)).status).toBe("SKIPPED");
        await prisma.order.update({ where: { id: o7.id }, data: { status: "REFUND_REQUESTED" } });

        // Pre-existing PENDING row with attemptCount > 0 refuses new external claim
        await prisma.refundRequest.update({ where: { id: o7Ref.id }, data: { attemptCount: 1 } });
        let externalCalls7 = 0;
        await expect(
          processRefundRequest(prisma, {
            ...p03Actor,
            refundRequestId: o7Ref.id,
            approve: true,
            livePaymentsEnabled: true,
            telegramRefundFn: async () => {
              externalCalls7++;
            }
          })
        ).rejects.toThrow(/cannot be re-run automatically/);
        expect(externalCalls7).toBe(0);

        // Historical DuplicatePaymentReview colliding with primary PaymentTransaction fails without reading ledger
        await prisma.duplicatePaymentReview.create({
          data: {
            telegramChargeId: primaryCharge7,
            orderId: o7.id,
            telegramId: u7.telegramId,
            amountXtr: o7.totalXtr
          }
        });
        await expect(
          reconcileDuplicateRefund(
            prisma,
            { ...p03Actor, chargeId: primaryCharge7, incomingOffset: 0, outgoingOffset: 0 },
            async () => {
              throw new Error("Collision must reject without ledger call");
            }
          )
        ).rejects.toThrow(/Charge collision or mismatched duplicate review/);
      } finally {
        await second.$disconnect();
        await cleanupP02Users(["777105", "777106", "777107"]);
      }
    });

    it("binds acceptance to displayed revision, serializes publishing and keeps approved invoices historical", async () => {
      await cleanupP02Users(["777104001", "777104002"]);
      const second = createPrismaClient(dbUrl);
      const user = await upsertTelegramUser(prisma, { telegramId: "777104001", username: "p04_terms_fixture" });
      const other = await upsertTelegramUser(prisma, { telegramId: "777104002", username: "p04_other_fixture" });
      const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
      const input = { userId: user.id, items: [{ productId: product.id, quantity: 1 }], source: "MINIAPP" as const };
      const initial = (await getCurrentTermsState(prisma, user.id)).revision;
      const operator = { adminId: "p04-fixture-owner", adminRole: "SUPER_ADMIN" as const };
      try {
        await expect(createCheckoutOrder(prisma, input)).rejects.toMatchObject({ code: "TERMS_NOT_ACCEPTED" });
        // Legacy cached columns are not proof.
        await prisma.user.update({
          where: { id: user.id },
          data: { acceptedTermsAt: new Date(), acceptedTermsVersion: initial.version }
        });
        await expect(createCheckoutOrder(prisma, input)).rejects.toMatchObject({ code: "TERMS_NOT_ACCEPTED" });
        const receipt = await acceptCurrentTerms(prisma, { userId: user.id, revisionId: initial.id, source: "MINIAPP" });
        const repeat = await acceptCurrentTerms(second, { userId: user.id, revisionId: initial.id, source: "BOT" });
        expect(repeat.acceptedTermsAt).toEqual(receipt.acceptedTermsAt);
        const order = await createCheckoutOrder(prisma, { ...input, idempotencyKey: "p04-terms-old-key" });
        expect(order.termsAcceptanceId).toBeTruthy();
        await acceptCurrentTerms(prisma, { userId: other.id, revisionId: initial.id, source: "BOT" });
        const approved = await createCheckoutOrder(prisma, { ...input, userId: other.id, source: "BOT" });
        const pre = {
          telegramId: other.telegramId,
          invoicePayload: approved.invoicePayload,
          totalAmountXtr: approved.totalXtr,
          currency: "XTR",
          preCheckoutQueryId: "p04-approved-query"
        };
        expect((await validatePreCheckout(prisma, pre)).ok).toBe(true);
        const changes = await Promise.allSettled([
          publishTerms(prisma, {
            ...operator,
            expectedRevisionId: initial.id,
            text: `${initial.text}\nFixture revision A`,
            reason: "P04 fixture publication"
          }),
          publishTerms(second, {
            ...operator,
            expectedRevisionId: initial.id,
            text: `${initial.text}\nFixture revision B`,
            reason: "P04 fixture publication"
          })
        ]);
        expect(changes.filter((c) => c.status === "fulfilled")).toHaveLength(1);
        const current = (await getCurrentTermsState(prisma, user.id)).revision;
        expect(current.id).not.toBe(initial.id);
        expect((await prisma.termsRevision.findUniqueOrThrow({ where: { id: initial.id } })).text).toBe(initial.text);
        await expect(
          acceptCurrentTerms(prisma, { userId: user.id, revisionId: initial.id, source: "BOT" })
        ).rejects.toMatchObject({ code: "TERMS_CHANGED" });
        expect(
          (
            await validatePreCheckout(prisma, {
              telegramId: user.telegramId,
              invoicePayload: order.invoicePayload,
              totalAmountXtr: order.totalXtr,
              currency: "XTR",
              preCheckoutQueryId: "p04-stale-query"
            })
          ).ok
        ).toBe(false);
        await acceptCurrentTerms(prisma, { userId: user.id, revisionId: current.id, source: "MINIAPP" });
        await expect(
          createCheckoutOrder(prisma, { ...input, idempotencyKey: "p04-terms-old-key" })
        ).rejects.toMatchObject({ code: "INVOICE_TERMS_OUTDATED" });
        expect(await abandonUnapprovedCheckout(prisma, user.id, order.id)).toBe("ABANDONED");
        const fresh = await createCheckoutOrder(prisma, { ...input, idempotencyKey: "p04-terms-new-key" });
        expect(fresh.acceptedTermsVersion).toBe(current.version);
        expect(fresh.termsAcceptanceId).not.toBe(order.termsAcceptanceId);
        expect((await validatePreCheckout(prisma, pre)).ok).toBe(true);
        expect(await abandonUnapprovedCheckout(prisma, other.id, approved.id)).toBe("LOCKED");
        // No provider calls. Real-like fixture settlement after publication remains historical.
        const payment = await verifyAndRecordSuccessfulPayment(prisma, { ...pre, telegramPaymentChargeId: "p04-approved-charge" });
        expect(payment.alreadyProcessed).toBe(false);
        expect((await prisma.order.findUniqueOrThrow({ where: { id: approved.id } })).acceptedTermsVersion).toBe(
          initial.version
        );
        await seedProductionBaseline(prisma);
        expect((await getCurrentTermsState(prisma, user.id)).revision.id).toBe(current.id);
      } finally {
        const current = (await getCurrentTermsState(prisma, user.id)).revision;
        if (current.text !== initial.text) {
          await publishTerms(prisma, {
            ...operator,
            expectedRevisionId: current.id,
            text: initial.text,
            reason: "Restore fixture wording as new revision"
          });
        }
        await second.$disconnect();
        await cleanupP02Users(["777104001", "777104002"]);
      }
    });

    it("serializes concurrent cross-channel acceptance and deterministic publish/accept/order barriers without deadlocks", async () => {
      await cleanupP02Users(["777104003", "777104004"]);
      const second = createPrismaClient(dbUrl);
      const uA = await upsertTelegramUser(prisma, { telegramId: "777104003", username: "p04_barrier_a" });
      const uB = await upsertTelegramUser(prisma, { telegramId: "777104004", username: "p04_barrier_b" });
      const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
      const baseline = (await getCurrentTermsState(prisma, uA.id)).revision;
      const operator = { adminId: "p04-barrier-owner", adminRole: "SUPER_ADMIN" as const };
      try {
        // 1. Concurrent acceptance retains one receipt and the first winning source/timestamp
        const [accMini, accBot] = await Promise.all([
          acceptCurrentTerms(prisma, { userId: uA.id, revisionId: baseline.id, source: "MINIAPP" }),
          acceptCurrentTerms(second, { userId: uA.id, revisionId: baseline.id, source: "BOT" })
        ]);
        expect(accMini.acceptedTermsAt).toEqual(accBot.acceptedTermsAt);
        expect(await prisma.termsAcceptance.count({ where: { userId: uA.id, revisionId: baseline.id } })).toBe(1);

        // 2. Deterministic publish-first barrier holding FOR UPDATE on BusinessSetting blocks acceptCurrentTerms & createCheckoutOrder until commit, then rejects cleanly
        let unlockPublish!: () => void;
        const publishHold = new Promise<void>((res) => {
          unlockPublish = res;
        });
        let enteredLock!: () => void;
        const lockReady = new Promise<void>((res) => {
          enteredLock = res;
        });

        const txPublish = prisma.$transaction(async (tx) => {
          const cur = await lockCurrentTerms(tx, true);
          enteredLock();
          await publishHold;
          const nextId = `v-barrier-${Date.now()}`;
          const created = await tx.termsRevision.create({
            data: {
              id: nextId,
              version: nextId,
              text: `${cur.text}\nBarrier updated wording`,
              publishedAt: new Date(),
              publishedByAdminId: operator.adminId,
              publicationReason: "Deterministic barrier lock test"
            }
          });
          await tx.businessSetting.update({
            where: { id: "default" },
            data: { termsVersion: created.version, termsText: created.text }
          });
          return created;
        });
        const publishObserved = txPublish.then(
          (value) => ({ status: "fulfilled", value }) as const,
          (reason) => ({ status: "rejected", reason }) as const
        );

        let barrierTimer: ReturnType<typeof setTimeout> | undefined;
        let waitingResults:
          | Promise<
              readonly [
                PromiseSettledResult<Awaited<ReturnType<typeof acceptCurrentTerms>>>,
                PromiseSettledResult<Awaited<ReturnType<typeof createCheckoutOrder>>>
              ]
            >
          | undefined;
        try {
          await Promise.race([
            lockReady,
            publishObserved.then((res) => {
              if (res.status === "rejected") throw res.reason;
              throw new Error("Publication exited before acquiring lock");
            }),
            new Promise<never>((_, rej) => {
              barrierTimer = setTimeout(() => rej(new Error("Publish lock timeout")), 10_000);
            })
          ]);
          const waitingAccept = acceptCurrentTerms(second, {
            userId: uB.id,
            revisionId: baseline.id,
            source: "BOT"
          });
          const waitingOrder = createCheckoutOrder(second, {
            userId: uA.id,
            items: [{ productId: product.id, quantity: 1 }],
            source: "BOT"
          });
          // Attach handlers to BOTH promises before releasing the publication lock.
          waitingResults = Promise.allSettled([waitingAccept, waitingOrder] as const);
        } catch (err) {
          if (barrierTimer !== undefined) {
            clearTimeout(barrierTimer);
            barrierTimer = undefined;
          }
          unlockPublish();
          await Promise.allSettled([publishObserved, ...(waitingResults ? [waitingResults] : [])]);
          throw err;
        } finally {
          if (barrierTimer !== undefined) clearTimeout(barrierTimer);
          unlockPublish();
        }

        const [publishedResult, [acceptResult, orderResult]] = await Promise.all([
          publishObserved,
          waitingResults
        ]);
        if (publishedResult.status === "rejected") throw publishedResult.reason;
        const publishedBarrierRev = publishedResult.value;
        expect(acceptResult.status).toBe("rejected");
        if (acceptResult.status !== "rejected") throw new Error("Stale terms acceptance unexpectedly succeeded");
        expect(acceptResult.reason).toMatchObject({ code: "TERMS_CHANGED" });
        // Publication holds the settings row exclusively before checkout begins.
        // uA has accepted only the baseline, never the newly published revision.
        expect(orderResult.status).toBe("rejected");
        if (orderResult.status !== "rejected") throw new Error("Checkout unexpectedly accepted stale terms");
        expect(orderResult.reason).toMatchObject({ code: "TERMS_NOT_ACCEPTED" });

        // 3. No deadlocks and exact business outcomes when publishTerms, acceptCurrentTerms, and createCheckoutOrder execute concurrently across connections
        const [publication, acceptance, checkout] = await Promise.allSettled([
          publishTerms(prisma, {
            ...operator,
            expectedRevisionId: publishedBarrierRev.id,
            text: `${baseline.text}\nConcurrent deadlock stress test`,
            reason: "Deadlock avoidance verification"
          }),
          acceptCurrentTerms(second, {
            userId: uB.id,
            revisionId: publishedBarrierRev.id,
            source: "MINIAPP"
          }),
          createCheckoutOrder(second, {
            userId: uA.id,
            items: [{ productId: product.id, quantity: 1 }],
            source: "MINIAPP"
          })
        ] as const);
        if (publication.status === "rejected") throw publication.reason;
        expect(publication.value.id).not.toBe(publishedBarrierRev.id);
        if (acceptance.status === "rejected") {
          expect(acceptance.reason).toMatchObject({ code: "TERMS_CHANGED" });
        } else {
          expect(acceptance.value.revisionId).toBe(publishedBarrierRev.id);
        }
        expect(checkout.status).toBe("rejected");
        if (checkout.status !== "rejected") throw new Error("Unaccepted checkout unexpectedly succeeded");
        expect(checkout.reason).toMatchObject({ code: "TERMS_NOT_ACCEPTED" });
        expect((await getCurrentTermsState(prisma, uA.id)).revision.id).toBe(publication.value.id);
      } finally {
        const cur = (await getCurrentTermsState(prisma, uA.id)).revision;
        if (cur.text !== baseline.text) {
          await publishTerms(prisma, {
            ...operator,
            expectedRevisionId: cur.id,
            text: baseline.text,
            reason: "Restore baseline wording as new revision"
          });
        }
        await second.$disconnect();
        await cleanupP02Users(["777104003", "777104004"]);
      }
    });

    it("P05 fences overlapping catalog syncs against stale overwrites and preserves cursor safety across /changes polling", async () => {
      const second = createPrismaClient(dbUrl);
      const sku = "P05_CONCURRENT_SYNC_SKU";
      let releaseWriterA!: () => void;
      const holdWriterA = new Promise<void>((res) => {
        releaseWriterA = res;
      });
      let writerAFetched!: () => void;
      const writerAReady = new Promise<void>((res) => {
        writerAFetched = res;
      });

      const baseProduct = {
        supplierProductId: sku,
        skuHint: "SL-P05-CONC",
        title: "P05 Concurrent Sync SKU",
        categorySlug: "stock-lara",
        categoryName: "Digital Products",
        shortDescription: "Sync fence check",
        description: "Sync fence check",
        supplierCurrency: "USD" as const,
        stock: 5,
        stockUnlimited: false,
        deliveryMode: "INSTANT" as const
      };
      const baseMethods: Omit<SupplierAdapter, "mode" | "listProducts"> = {
        supportsIdempotentCreate: () => false,
        authenticate: async () => ({ ok: true, message: "ok" }),
        getProductStock: async () => ({ supplierProductId: sku, stock: 5, stockUnlimited: false, available: true }),
        getBalance: async () => ({ availableBalanceUsd: 100, currency: "USD", updatedAt: new Date() }),
        createOrder: async () => ({ outcome: "DEFINITIVE_FAILURE", errorCode: "DISABLED", errorMessage: "disabled" }),
        getOrderStatus: async () => ({ found: false, status: "NOT_FOUND" }),
        verifyWebhookSignature: () => false,
        getHealth: () => ({
          mode: "mock",
          configured: true,
          docsVerified: false,
          livePurchasesEnabled: false,
          circuitState: "CLOSED",
          consecutiveFailures: 0
        })
      };

      const staleWriterAdapter: SupplierAdapter = {
        ...baseMethods,
        mode: "mock",
        listProducts: async () => {
          writerAFetched();
          await holdWriterA;
          return [{ ...baseProduct, supplierCostDecimal: 5 }];
        }
      };
      const freshWriterAdapter: SupplierAdapter = {
        ...baseMethods,
        mode: "mock",
        listProducts: async () => [{ ...baseProduct, supplierCostDecimal: 9 }]
      };

      try {
        const writerAPromise = syncCatalogFromSupplier(prisma, staleWriterAdapter, {
          actorType: "SYSTEM",
          actorId: "p05-stale-writer"
        });
        const writerAObserved = writerAPromise.then(
          (v) => ({ status: "fulfilled", value: v }) as const,
          (r) => ({ status: "rejected", reason: r }) as const
        );
        await Promise.race([
          writerAReady,
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Writer A timeout")), 10_000))
        ]);

        // Writer B starts later, acquires higher epoch, and commits $9 cost cleanly
        await syncCatalogFromSupplier(second, freshWriterAdapter, {
          actorType: "SYSTEM",
          actorId: "p05-fresh-writer"
        });

        releaseWriterA();
        const staleOutcome = await writerAObserved;
        expect(staleOutcome.status).toBe("rejected");
        if (staleOutcome.status === "rejected") {
          expect(String(staleOutcome.reason)).toContain("preempted");
        }
        const saved = await prisma.product.findUniqueOrThrow({ where: { supplierProductId: sku } });
        expect(Number(saved.supplierCostDecimal)).toBe(9);

        // Verify pollStockLaraChanges edge invariants: empty events skips sync, regression & failed sync never advance cursor
        await prisma.supplierSyncCursor.upsert({
          where: { id: "stock-lara" },
          update: { cursor: BigInt(10), lastPolledAt: new Date() },
          create: { id: "stock-lara", cursor: BigInt(10), lastPolledAt: new Date() }
        });

        let productsCalls = 0;
        let pollScenario: "empty" | "regress" | "sync_fail" | "queue_fail" | "retention_gap" | "saturated" | "initial" = "empty";
        let changeReads = 0;
        let purchasePosts = 0;
        const edgeAdapter = new StockLaraAdapter({
          credentials: { baseUrl: "https://larastock.store/api/p05-cursor", apiKey: "sk_test_cursor_p05_12345" },
          docsVerified: true,
          livePurchasesEnabled: false,
          contractConfirmed: false,
          currency: "USD",
          balanceJsonPath: "balance",
          timeoutMs: 2000,
          rateLimitRps: 50,
          fetcher: async (input, init) => {
            const url = String(input);
            if (init?.method === "POST") purchasePosts++;
            if (url.includes("/changes?")) {
              expect(url).toContain("limit=500");
              changeReads++;
              if (pollScenario === "empty") return new Response(JSON.stringify({ events: [], cursor: 14 }), { status: 200 });
              if (pollScenario === "regress") return new Response(JSON.stringify({ events: [], cursor: 5 }), { status: 200 });
              if (pollScenario === "retention_gap" || pollScenario === "initial") return new Response(JSON.stringify({ events: [], cursor: 26 }), { status: 200 });
              if (pollScenario === "saturated") return new Response(JSON.stringify({
                events: Array.from({ length: 500 }, (_, i) => ({ event_id: `evt_${i}`, event_type: "stock.updated", timestamp: 27 })),
                count: 500, cursor: 27, server_time: 28
              }), { status: 200 });
              if (pollScenario === "queue_fail") {
                return new Response(
                  JSON.stringify({ events: [{ event_type: "order.completed", product_id: "x" }], cursor: 25 }),
                  { status: 200 }
                );
              }
              return new Response(
                JSON.stringify({ events: [{ event_type: "stock.updated", product_id: "x" }], cursor: 20 }),
                { status: 200 }
              );
            }
            if (url.endsWith("/products")) {
              productsCalls++;
              if (["queue_fail", "retention_gap", "saturated", "initial"].includes(pollScenario)) {
                return new Response(
                  JSON.stringify({
                    success: true,
                    products: [
                      {
                        id: "P05_QUEUE_FAIL_HTTP_SKU",
                        name_en: "P05 Queue Fail SKU",
                        your_price: 9,
                        stock: 5,
                        is_manual: false
                      }
                    ]
                  }),
                  { status: 200 }
                );
              }
              return new Response(JSON.stringify({ error: "Upstream error" }), { status: 500 });
            }
            return new Response(JSON.stringify({ balance: 100 }), { status: 200 });
          }
        });

        await pollStockLaraChanges(edgeAdapter);
        expect(productsCalls).toBe(0);
        expect(Number((await prisma.supplierSyncCursor.findUniqueOrThrow({ where: { id: "stock-lara" } })).cursor)).toBe(14);

        pollScenario = "regress";
        await expect(pollStockLaraChanges(edgeAdapter)).rejects.toThrow(/Unexpected supplier change response/);
        expect(Number((await prisma.supplierSyncCursor.findUniqueOrThrow({ where: { id: "stock-lara" } })).cursor)).toBe(14);

        pollScenario = "sync_fail";
        await expect(pollStockLaraChanges(edgeAdapter)).rejects.toThrow(/HTTP 500/);
        expect(Number((await prisma.supplierSyncCursor.findUniqueOrThrow({ where: { id: "stock-lara" } })).cursor)).toBe(14);

        pollScenario = "queue_fail";
        const prevEnv = { ...process.env };
        process.env.SUPPLIER_CURRENCY = "USD";
        process.env.SUPPLIER_API_DOCS_VERIFIED = "true";
        process.env.SUPPLIER_BALANCE_JSON_PATH = "balance";
        process.env.SUPPLIER_CONNECTION_CODE = `conn_${Buffer.from(
          JSON.stringify({ k: "sk_test_cursor_p05_12345", u: "https://larastock.store/api/p05-cursor" })
        ).toString("base64")}`;
        resetEnvCache();

        const queue = getAutomationQueue();
        const origAdd = queue.add.bind(queue);
        queue.add = (async () => {
          throw new Error("Queue offline");
        }) as typeof queue.add;
        try {
          await expect(pollStockLaraChanges(edgeAdapter)).rejects.toThrow(/Queue offline/);
          expect(Number((await prisma.supplierSyncCursor.findUniqueOrThrow({ where: { id: "stock-lara" } })).cursor)).toBe(14);
          let reconcileCalls = 0;
          queue.add = (async () => {
            reconcileCalls++;
            return {} as Awaited<ReturnType<typeof queue.add>>;
          }) as typeof queue.add;
          await prisma.supplierSyncCursor.update({
            where: { id: "stock-lara" },
            data: { lastPolledAt: new Date(Date.now() - 25 * 60 * 60 * 1000) }
          });
          pollScenario = "retention_gap";
          const beforeRecoveryProducts = productsCalls;
          await pollStockLaraChanges(edgeAdapter);
          expect(productsCalls).toBeGreaterThan(beforeRecoveryProducts);
          expect(reconcileCalls).toBe(1);
          expect(Number((await prisma.supplierSyncCursor.findUniqueOrThrow({ where: { id: "stock-lara" } })).cursor)).toBe(26);
          const recoveryAudits = await prisma.auditLog.count({ where: { action: "SUPPLIER_EVENT_HISTORY_REVIEW_REQUIRED", targetId: "stock-lara" } });
          expect(recoveryAudits).toBeGreaterThan(0);

          pollScenario = "saturated";
          await expect(pollStockLaraChanges(edgeAdapter)).rejects.toThrow(/page saturated/);
          expect(Number((await prisma.supplierSyncCursor.findUniqueOrThrow({ where: { id: "stock-lara" } })).cursor)).toBe(26);
          expect(reconcileCalls).toBe(2);
          expect(await prisma.auditLog.count({ where: { action: "SUPPLIER_EVENT_HISTORY_REVIEW_REQUIRED", targetId: "stock-lara" } })).toBe(recoveryAudits + 1);

          await prisma.supplierSyncCursor.update({
            where: { id: "stock-lara" }, data: { cursor: BigInt(0), lastPolledAt: null }
          });
          pollScenario = "initial";
          await pollStockLaraChanges(edgeAdapter);
          expect(Number((await prisma.supplierSyncCursor.findUniqueOrThrow({ where: { id: "stock-lara" } })).cursor)).toBe(26);
          expect(reconcileCalls).toBe(3);
          expect(changeReads).toBeGreaterThanOrEqual(7);
          expect(purchasePosts).toBe(0);

          await prisma.supplierSyncCursor.update({
            where: { id: "stock-lara" },
            data: { cursor: BigInt(14), lastPolledAt: new Date(Date.now() - 25 * 60 * 60 * 1000) }
          });
          queue.add = (async () => { throw new Error("Queue offline"); }) as typeof queue.add;
          pollScenario = "retention_gap";
          await expect(pollStockLaraChanges(edgeAdapter)).rejects.toThrow(/Queue offline/);
          expect(Number((await prisma.supplierSyncCursor.findUniqueOrThrow({ where: { id: "stock-lara" } })).cursor)).toBe(14);
        } finally {
          queue.add = origAdd;
          process.env = prevEnv;
          resetEnvCache();
        }
      } finally {
        releaseWriterA();
        await prisma.product.deleteMany({
          where: { supplierProductId: { in: [sku, "P05_QUEUE_FAIL_HTTP_SKU"] } }
        });
        await prisma.supplierSyncCursor.updateMany({
          where: { id: "stock-lara" },
          data: { cursor: BigInt(0), lastPolledAt: null }
        });
        await second.$disconnect();
      }
    });

    it("P06 uses an atomic rolling quota across independent Redis clients", async () => {
      const first = getRedisConnection();
      const second = first.duplicate();
      const key = `fixture-quota-${randomUUID()}`;
      const keysToClean = [key, `${key}-other`, `${key}-lower`].map(
        (k) => `tindiovault:supplier:rolling:v1:${createHash("sha256").update(k).digest("hex")}`
      );
      try {
        const results = await Promise.all(
          Array.from({ length: 60 }, (_, i) =>
            reserveSupplierQuota(i % 2 ? first : second, key, 0.45)
          )
        );
        expect(results.filter((v) => v === 0)).toHaveLength(27);
        expect(results.filter((v) => v > 0)).toHaveLength(33);
        expect(await reserveSupplierQuota(second, `${key}-other`, 0.45)).toBe(0);
        const smaller = await Promise.all(
          Array.from({ length: 8 }, () => reserveSupplierQuota(first, `${key}-lower`, 0.1))
        );
        expect(smaller.filter((v) => v === 0)).toHaveLength(6);
      } finally {
        await first.del(...keysToClean);
        await second.quit();
      }
    });

    it("P06 enforces deterministic 61s rolling window expiry across independent clients without raw key leakage", async () => {
      const first = getRedisConnection();
      const second = first.duplicate();
      const rawKey = `sk_secret_p06_window_${randomUUID()}`;
      const hashedKey = `tindiovault:supplier:rolling:v1:${createHash("sha256").update(rawKey).digest("hex")}`;
      try {
        const timeParts = (await first.time()) as [string, string];
        const redisNowMs = Number(timeParts[0]) * 1000 + Math.floor(Number(timeParts[1]) / 1000);
        const pipeline = first.pipeline();
        const seedIds = Array.from({ length: 27 }, (_, i) => `seed-59s-${i}-${randomUUID()}`);
        for (const id of seedIds) {
          pipeline.zadd(hashedKey, redisNowMs - 59_000, id);
        }
        pipeline.pexpire(hashedKey, 66_000);
        await pipeline.exec();

        const blockedWait = await reserveSupplierQuota(second, rawKey, 0.45);
        expect(blockedWait).toBeGreaterThan(0);
        expect(blockedWait).toBeLessThanOrEqual(61_000);

        const allKeys = await first.keys("tindiovault:supplier:rolling:*");
        expect(allKeys).toContain(hashedKey);
        expect(allKeys.join("\n")).not.toContain(rawKey);

        const expiredPipeline = first.pipeline();
        for (const id of seedIds) {
          expiredPipeline.zadd(hashedKey, redisNowMs - 62_000, id);
        }
        await expiredPipeline.exec();

        const reAdmitted = await Promise.all(
          Array.from({ length: 28 }, (_, i) =>
            reserveSupplierQuota(i % 2 ? first : second, rawKey, 0.45)
          )
        );
        expect(reAdmitted.filter((v) => v === 0)).toHaveLength(27);
        expect(reAdmitted.filter((v) => v > 0)).toHaveLength(1);
      } finally {
        await first.del(hashedKey);
        await second.quit();
      }
    });

    it("P06 shares the rolling factory quota across simulated processes and isolates distinct API keys", async () => {
      const first = getRedisConnection();
      const keyA = `sk_p06_proc_a_${randomUUID()}`;
      const keyB = `sk_p06_proc_b_${randomUUID()}`;
      const bucketA = `tindiovault:supplier:rolling:v1:${createHash("sha256").update(keyA).digest("hex")}`;
      const bucketB = `tindiovault:supplier:rolling:v1:${createHash("sha256").update(keyB).digest("hex")}`;
      const prevEnv = { ...process.env };
      let fetchCalls = 0;

      try {
        const timeParts = (await first.time()) as [string, string];
        const redisNowMs = Number(timeParts[0]) * 1000 + Math.floor(Number(timeParts[1]) / 1000);
        const pipeline = first.pipeline();
        for (let i = 0; i < 26; i++) {
          pipeline.zadd(bucketA, redisNowMs - 10_000, `prefill-${i}-${randomUUID()}`);
        }
        pipeline.pexpire(bucketA, 66_000);
        await pipeline.exec();

        globalThis.fetch = (async () => {
          fetchCalls += 1;
          return new Response(JSON.stringify({ balance: 42.5 }), { status: 200 });
        }) as typeof fetch;

        process.env.SUPPLIER_ADAPTER_MODE = "http";
        process.env.SUPPLIER_API_DOCS_VERIFIED = "true";
        process.env.SUPPLIER_CURRENCY = "USD";
        process.env.SUPPLIER_BALANCE_JSON_PATH = "balance";
        process.env.SUPPLIER_RATE_LIMIT_RPS = "0.45";
        process.env.SUPPLIER_CONNECTION_CODE = `conn_${Buffer.from(
          JSON.stringify({ k: keyA, u: "https://larastock.store/api/p06-process-a" })
        ).toString("base64")}`;
        resetEnvCache();
        resetSharedSupplierAdapter();

        // Replica/process 1 consumes the 27th slot cleanly
        const webAdapter = createSupplierAdapter();
        const bal = await webAdapter.getBalance();
        expect(bal.availableBalanceUsd).toBe(42.5);
        expect(fetchCalls).toBe(1);

        // Replica/process 2 (fresh factory singleton, same API key & Redis) blocks before sending upstream fetch
        resetSharedSupplierAdapter();
        const workerAdapter = createSupplierAdapter();
        await expect(workerAdapter.getBalance()).rejects.toThrow(/Shared supplier quota (busy|unavailable)/);
        expect(fetchCalls).toBe(1);

        // Separate supplier API key uses an independent quota bucket cleanly
        process.env.SUPPLIER_CONNECTION_CODE = `conn_${Buffer.from(
          JSON.stringify({ k: keyB, u: "https://larastock.store/api/p06-process-b" })
        ).toString("base64")}`;
        resetEnvCache();
        resetSharedSupplierAdapter();
        const otherKeyAdapter = createSupplierAdapter();
        const balB = await otherKeyAdapter.getBalance();
        expect(balB.availableBalanceUsd).toBe(42.5);
        expect(fetchCalls).toBe(2);

        // Explicit exported helper still adheres to quota when unused slot remains
        await expect(acquireSharedSupplierQuota("redis://127.0.0.1:6379", keyB, 0.45)).resolves.toBeUndefined();

        // Disconnected real ioredis client fails closed on reserveSupplierQuota
        const disconnected = first.duplicate();
        disconnected.disconnect();
        await expect(reserveSupplierQuota(disconnected, keyB, 0.45)).rejects.toThrow();
      } finally {
        closeSharedQuotaRedis();
        resetSharedSupplierAdapter();
        process.env = prevEnv;
        resetEnvCache();
        globalThis.fetch = (async () => {
          throw new Error("Unexpected external network request in worker integration test");
        }) as typeof fetch;
        await first.del(bucketA, bucketB);
      }
    });
  }
);
