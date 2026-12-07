import { Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  StockLaraAdapter,
  createCheckoutOrder,
  resetEnvCache,
  upsertTelegramUser,
  verifyAndRecordSuccessfulPayment
} from "@tindiovault/core";
import { createPrismaClient, disconnectPrisma, seedDatabase } from "@tindiovault/db";
import {
  closeQueueClients,
  deliverPendingNotifications,
  dispatchOrderFulfillment,
  drainFulfillmentOutbox,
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

    it("enqueues fulfillment in BullMQ/Redis and processes it asynchronously into Postgres", async () => {
      const product = await prisma.product.findUniqueOrThrow({
        where: { sku: "TV-DEV-JETBRAINS-1M" }
      });
      const user = await upsertTelegramUser(prisma, {
        telegramId: "777001",
        username: "bullmq_tester"
      });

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

      // 1. Stranded recovery ignores UNCERTAIN or attempt-backed orders and recovers attempt-free stale orders
      const staleOrder = await createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: product.id, quantity: 1 }],
        source: "BOT"
      });
      const guardedOrder = await createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: product.id, quantity: 1 }],
        source: "BOT"
      });

      const oldDate = new Date(Date.now() - 180_000);
      await prisma.order.update({
        where: { id: staleOrder.id },
        data: { status: "FULFILLMENT_QUEUED", paidAt: oldDate }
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
        update: { cursor: BigInt(0) },
        create: { id: "stock-lara", cursor: BigInt(0) }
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
        data: { cursor: BigInt(0) }
      });
    });
  }
);
