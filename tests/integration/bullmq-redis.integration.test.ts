import { Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createCheckoutOrder,
  resetEnvCache,
  upsertTelegramUser,
  verifyAndRecordSuccessfulPayment
} from "@tindiovault/core";
import { createPrismaClient, disconnectPrisma, seedDatabase } from "@tindiovault/db";
import {
  closeQueueClients,
  dispatchOrderFulfillment,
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

describe.skipIf(!(pgReady && redisReady))(
  "Live Docker PostgreSQL 16 + Redis 7 BullMQ worker integration",
  () => {
    const dbUrl = "postgresql://postgres:postgres@127.0.0.1:5432/tindiovault?schema=public";
    const prisma = createPrismaClient(dbUrl);
    let workerHandle: { stop: () => Promise<void> } | null = null;

    beforeAll(async () => {
      process.env.DATABASE_URL = dbUrl;
      process.env.REDIS_URL = "redis://127.0.0.1:6379";
      process.env.QUEUE_MODE = "bullmq";
      process.env.SUPPLIER_ADAPTER_MODE = "mock";
      resetEnvCache();
      await seedDatabase(prisma);
      workerHandle = await startWorkerProcess();
    });

    afterAll(async () => {
      await workerHandle?.stop();
      await closeQueueClients();
      await prisma.$disconnect();
      await disconnectPrisma();
      process.env.QUEUE_MODE = "inline";
      resetEnvCache();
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

      expect(finalStatus).toBe("FULFILLED");

      await runCatalogSyncJob();
      await runDailyReportJob();
      const latestReport = await prisma.businessReport.findFirst({
        orderBy: { createdAt: "desc" }
      });
      expect(latestReport).not.toBeNull();
    });
  }
);
