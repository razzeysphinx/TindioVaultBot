import { Worker, type Job } from "bullmq";
import {
  createSupplierAdapter,
  generateBusinessReport,
  getEnv,
  processOrderFulfillment,
  reconcileOrderWithSupplier,
  redactString,
  syncCatalogFromSupplier
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import {
  AUTOMATION_QUEUE_NAME,
  FULFILLMENT_QUEUE_NAME,
  closeQueueClients,
  getAutomationQueue,
  getRedisConnection,
  sendTelegramAdminAlert,
  type AutomationJobData,
  type FulfillmentJobData
} from "./queues.js";

export async function runReconciliationSweep(): Promise<{
  checked: number;
  reconciled: number;
}> {
  const prisma = getPrisma();
  const adapter = createSupplierAdapter();
  const staleThreshold = new Date(Date.now() - 60_000);

  const candidates = await prisma.order.findMany({
    where: {
      status: { in: ["UNCERTAIN", "SUPPLIER_PROCESSING"] },
      updatedAt: { lt: staleThreshold }
    },
    take: 25
  });

  let reconciled = 0;
  for (const order of candidates) {
    try {
      const res = await reconcileOrderWithSupplier(prisma, adapter, order.id);
      if (res.reconciled) {
        reconciled += 1;
        await sendTelegramAdminAlert({
          severity: res.newStatus === "FULFILLED" ? "INFO" : "WARNING",
          title: `Order Reconciled: ${res.orderNumber}`,
          message: `${res.previousStatus} -> ${res.newStatus}. ${res.message}`,
          orderId: order.id,
          orderNumber: order.orderNumber
        });
      }
    } catch (err) {
      console.error(
        `Reconcile error for ${order.orderNumber}:`,
        redactString(err instanceof Error ? err.message : String(err))
      );
    }
  }

  return { checked: candidates.length, reconciled };
}

export async function runCatalogSyncJob(): Promise<void> {
  const prisma = getPrisma();
  const adapter = createSupplierAdapter();
  const result = await syncCatalogFromSupplier(prisma, adapter, {
    actorType: "SYSTEM",
    actorId: "bullmq-catalog-sync"
  });

  if (result.lowSupplierBalanceAlert) {
    await sendTelegramAdminAlert({
      severity: "URGENT",
      title: "Low Supplier Balance Alert",
      message: `Supplier balance is $${result.supplierBalanceUsd?.toFixed(2) ?? "0.00"} USD.`
    });
  }

  if (result.lowStockProducts.length > 0) {
    const names = result.lowStockProducts
      .slice(0, 5)
      .map((p) => `${p.sku} (${p.stock} left)`)
      .join(", ");
    await sendTelegramAdminAlert({
      severity: "WARNING",
      title: "Low Stock Alert",
      message: `${result.lowStockProducts.length} active SKU(s) low on stock: ${names}`
    });
  }
}

export async function runDailyReportJob(): Promise<void> {
  const prisma = getPrisma();
  const report = await generateBusinessReport(prisma, {
    periodType: "DAILY",
    periodDays: 1
  });

  await sendTelegramAdminAlert({
    severity: "INFO",
    title: "TindioVault Daily Business Report",
    message: `Orders: ${report.ordersCount} | Fulfilled: ${report.fulfilledCount} | Failed: ${report.failedCount} | Gross: ${report.grossXtr} XTR | Realized Profit: $${Number(report.realizedProfitUsd).toFixed(2)}`
  });
}

export async function startWorkerProcess(): Promise<{ stop: () => Promise<void> }> {
  const env = getEnv();
  const prisma = getPrisma();
  const adapter = createSupplierAdapter();
  const connection = getRedisConnection();

  const fulfillmentWorker = new Worker<FulfillmentJobData>(
    FULFILLMENT_QUEUE_NAME,
    async (job: Job<FulfillmentJobData>) => {
      if (job.data.type === "fulfill-order") {
        await processOrderFulfillment(prisma, adapter, job.data.orderId, {
          onAdminAlert: sendTelegramAdminAlert
        });
      } else if (job.data.type === "reconcile-order") {
        await reconcileOrderWithSupplier(prisma, adapter, job.data.orderId);
      }
    },
    { connection, concurrency: 5 }
  );

  const automationWorker = new Worker<AutomationJobData>(
    AUTOMATION_QUEUE_NAME,
    async (job: Job<AutomationJobData>) => {
      if (job.data.type === "catalog-sync") {
        await runCatalogSyncJob();
      } else if (job.data.type === "reconcile-pending-orders") {
        await runReconciliationSweep();
      } else if (job.data.type === "daily-business-report") {
        await runDailyReportJob();
      }
    },
    { connection, concurrency: 2 }
  );

  const automationQueue = getAutomationQueue();
  await automationQueue.upsertJobScheduler(
    "scheduled-catalog-sync",
    { every: 15 * 60 * 1000 },
    { name: "catalog-sync", data: { type: "catalog-sync" } }
  );
  await automationQueue.upsertJobScheduler(
    "scheduled-order-reconcile",
    { every: 5 * 60 * 1000 },
    { name: "reconcile-pending-orders", data: { type: "reconcile-pending-orders" } }
  );
  await automationQueue.upsertJobScheduler(
    "scheduled-daily-report",
    { pattern: "0 0 * * *" },
    { name: "daily-business-report", data: { type: "daily-business-report" } }
  );

  console.log(
    `TindioVault worker started (adapter=${env.SUPPLIER_ADAPTER_MODE}, livePurchases=${env.ENABLE_LIVE_SUPPLIER_PURCHASES})`
  );

  return {
    async stop() {
      await fulfillmentWorker.close();
      await automationWorker.close();
      await closeQueueClients();
      await prisma.$disconnect();
    }
  };
}

const isEntry = process.argv[1]?.replace(/\\/g, "/").endsWith("/worker.ts") ||
  process.argv[1]?.replace(/\\/g, "/").endsWith("/worker.js");

if (isEntry) {
  startWorkerProcess()
    .then((handle) => {
      const shutdown = async () => {
        await handle.stop();
        process.exit(0);
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    })
    .catch((err) => {
      console.error("Worker startup error:", redactString(err instanceof Error ? err.message : String(err)));
      process.exit(1);
    });
}
