import { Worker, type Job } from "bullmq";
import {
  createSupplierAdapter,
  generateBusinessReport,
  getEnv,
  pingSharedQuotaRedis,
  readP08OperationalHealth,
  processOrderFulfillment,
  reconcileOrderWithSupplier,
  redactString,
  syncCatalogFromSupplier
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { withRedisLease } from "./locks.js";
import { deliverPendingNotifications } from "./notifications.js";
import { drainFulfillmentOutbox, recoverStrandedPaidOrders } from "./outbox.js";
import {
  AUTOMATION_QUEUE_NAME,
  FULFILLMENT_QUEUE_NAME,
  SUPPLIER_SYNC_QUEUE_NAME,
  closeQueueClients,
  getAutomationQueue,
  getRedisConnection,
  getSupplierSyncQueue,
  sendTelegramAdminAlert,
  type AutomationJobData,
  type FulfillmentJobData
} from "./queues.js";
import { pollStockLaraChanges } from "./stock-lara-sync.js";

export async function runReconciliationSweep(): Promise<{
  checked: number;
  reconciled: number;
}> {
  const redis = getRedisConnection();
  const lease = await withRedisLease(redis, "lock:tindiovault:reconcile-sweep", 45_000, async () => {
    const prisma = getPrisma();
    const adapter = createSupplierAdapter();
    const staleThreshold = new Date(Date.now() - 25_000);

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
  });

  return lease.result ?? { checked: 0, reconciled: 0 };
}

export async function runCatalogSyncJob(): Promise<void> {
  const redis = getRedisConnection();
  await withRedisLease(redis, "lock:tindiovault:stock-lara-sync", 60_000, async () => {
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
  });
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

async function touchWorkerHeartbeat(): Promise<void> {
  const env = getEnv();
  await getPrisma().workerHeartbeat.upsert({
    where: { id: "worker-primary" },
    update: {
      lastSeenAt: new Date(),
      metadataJson: {
        adapterMode: env.SUPPLIER_ADAPTER_MODE,
        queueMode: env.QUEUE_MODE
      }
    },
    create: {
      id: "worker-primary",
      service: "tindiovault-worker",
      lastSeenAt: new Date(),
      metadataJson: {
        adapterMode: env.SUPPLIER_ADAPTER_MODE,
        queueMode: env.QUEUE_MODE
      }
    }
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

  // Fast internal operational tasks (isolated from supplier sync polling latency)
  const automationWorker = new Worker<AutomationJobData>(
    AUTOMATION_QUEUE_NAME,
    async (job: Job<AutomationJobData>) => {
      if (job.data.type === "fulfillment-outbox") {
        await drainFulfillmentOutbox();
      } else if (job.data.type === "delivery-notifications") {
        await deliverPendingNotifications();
      } else if (job.data.type === "reconcile-pending-orders") {
        await runReconciliationSweep();
      } else if (job.data.type === "stranded-order-recovery") {
        await recoverStrandedPaidOrders();
      } else if (job.data.type === "daily-business-report") {
        await runDailyReportJob();
      }
    },
    { connection, concurrency: 3 }
  );

  // Dedicated serialized supplier sync worker so slow supplier reads never starve payments
  const supplierSyncWorker = new Worker<AutomationJobData>(
    SUPPLIER_SYNC_QUEUE_NAME,
    async (job: Job<AutomationJobData>) => {
      if (job.data.type === "catalog-sync") {
        await runCatalogSyncJob();
      } else if (job.data.type === "stock-lara-changes") {
        await pollStockLaraChanges();
      }
    },
    { connection, concurrency: 1 }
  );

  for(const [name,instance] of [["fulfillment",fulfillmentWorker],["automation",automationWorker],["supplier-sync",supplierSyncWorker]] as const){
    instance.on("error",()=>console.error(`P08_QUEUE_ERROR queue=${name}`));
    instance.on("failed",()=>console.error(`P08_JOB_FAILED queue=${name}`));
  }
  const automationQueue = getAutomationQueue();
  const supplierSyncQueue = getSupplierSyncQueue();

  await Promise.all([
    supplierSyncQueue.upsertJobScheduler(
      "stock-lara-changes-v1",
      { every: 30_000 },
      { name: "stock-lara-changes", data: { type: "stock-lara-changes" } }
    ),
    supplierSyncQueue.upsertJobScheduler(
      "catalog-sync-v1",
      { every: 300_000 },
      { name: "catalog-sync", data: { type: "catalog-sync" } }
    ),
    automationQueue.upsertJobScheduler(
      "fulfillment-outbox-v1",
      { every: 10_000 },
      { name: "fulfillment-outbox", data: { type: "fulfillment-outbox" } }
    ),
    automationQueue.upsertJobScheduler(
      "delivery-notifications-v1",
      { every: 15_000 },
      { name: "delivery-notifications", data: { type: "delivery-notifications" } }
    ),
    automationQueue.upsertJobScheduler(
      "reconcile-pending-orders-v1",
      { every: 30_000 },
      { name: "reconcile-pending-orders", data: { type: "reconcile-pending-orders" } }
    ),
    automationQueue.upsertJobScheduler(
      "stranded-order-recovery-v1",
      { every: 60_000 },
      { name: "stranded-order-recovery", data: { type: "stranded-order-recovery" } }
    ),
    automationQueue.upsertJobScheduler(
      "daily-business-report-v1",
      { pattern: "0 0 * * *" },
      { name: "daily-business-report", data: { type: "daily-business-report" } }
    )
  ]);

  await Promise.all([fulfillmentWorker.waitUntilReady(),automationWorker.waitUntilReady(),supplierSyncWorker.waitUntilReady()]);
  let heartbeatBusy=false, monitorBusy=false;
  async function heartbeat(){
    if(heartbeatBusy)return;heartbeatBusy=true;
    try{if(![fulfillmentWorker,automationWorker,supplierSyncWorker].every(w=>w.isRunning()))throw Error("Worker inactive");await pingSharedQuotaRedis(env.REDIS_URL);await touchWorkerHeartbeat();}
    catch{console.error("P08_HEARTBEAT_FAILED");}finally{heartbeatBusy=false;}
  }
  await heartbeat();
  const heartbeatInterval=setInterval(()=>void heartbeat(),20_000);
  let lastAlert=0,wasUnhealthy=false;
  const monitorInterval=setInterval(()=>{
    if(monitorBusy)return;monitorBusy=true;
    void (async()=>{
      try{const health=await readP08OperationalHealth(prisma);
        if(!health.ok && Date.now()-lastAlert>=300_000){console.warn("P08_OPERATIONAL_ATTENTION",JSON.stringify(health));lastAlert=Date.now();}
        if(health.ok&&wasUnhealthy)console.log("P08_OPERATIONAL_RECOVERED");
        wasUnhealthy=!health.ok;
      }catch{if(Date.now()-lastAlert>=300_000){console.error("P08_OPERATIONAL_CHECK_FAILED");lastAlert=Date.now();}wasUnhealthy=true;}
      finally{monitorBusy=false;}
    })();
  },60_000);
  console.log(
    `TindioVault worker started (adapter=${env.SUPPLIER_ADAPTER_MODE}, livePurchases=${env.ENABLE_LIVE_SUPPLIER_PURCHASES})`
  );

  return {
    async stop() {
      clearInterval(heartbeatInterval);
      clearInterval(monitorInterval);
      await fulfillmentWorker.close();
      await automationWorker.close();
      await supplierSyncWorker.close();
      await closeQueueClients();
      await prisma.$disconnect();
    }
  };
}

const isEntry =
  process.argv[1]?.replace(/\\/g, "/").endsWith("/worker.ts") ||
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
      console.error(
        "Worker startup error:",
        redactString(err instanceof Error ? err.message : String(err))
      );
      process.exit(1);
    });
}
