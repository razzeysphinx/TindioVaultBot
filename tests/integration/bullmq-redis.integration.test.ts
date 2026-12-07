import { Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MockStockLaraAdapter,
  StockLaraAdapter,
  abandonUnapprovedCheckout,
  createCheckoutOrder,
  getPendingCheckout,
  processOrderFulfillment,
  resetEnvCache,
  upsertTelegramUser,
  validatePreCheckout,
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
        await prisma.duplicatePaymentReview.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.deliveryNotification.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.fulfillmentOutbox.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await prisma.cartItem.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }

    it("serializes checkout across clients and channels, preserves alias keys and blocks second approval", async () => {
      await cleanupP02Users(["777090"]);
      const second = createPrismaClient(dbUrl);
      try {
        const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
        const user = await upsertTelegramUser(prisma, { telegramId: "777090", username: "p02_race" });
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
  }
);
