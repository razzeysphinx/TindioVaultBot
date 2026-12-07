import { getPrisma } from "@tindiovault/db";
import { withRedisLease } from "./locks.js";
import { getFulfillmentQueue, getRedisConnection } from "./queues.js";

export async function drainFulfillmentOutbox(): Promise<number> {
  const prisma = getPrisma();
  const queue = getFulfillmentQueue();
  const rows = await prisma.fulfillmentOutbox.findMany({
    where: { dispatchedAt: null },
    orderBy: { createdAt: "asc" },
    take: 50
  });

  let dispatched = 0;
  for (const row of rows) {
    const order = await prisma.order.findUnique({
      where: { id: row.orderId },
      select: {
        status: true,
        requiresManualReview: true,
        refundRequests: {
          where: { status: { in: ["PENDING", "PROCESSING", "APPROVED", "PROCESSED", "UNCERTAIN"] } },
          select: { id: true },
          take: 1
        }
      }
    });
    if (
      !order ||
      order.requiresManualReview ||
      order.refundRequests.length > 0 ||
      !["PAID_VERIFIED", "FULFILLMENT_QUEUED"].includes(order.status)
    ) {
      await prisma.fulfillmentOutbox.update({
        where: { orderId: row.orderId },
        data: { dispatchedAt: new Date() }
      });
      continue;
    }

    const jobId = `fulfill_${row.orderId}`;
    await queue.add(
      "fulfill-order",
      { type: "fulfill-order", orderId: row.orderId },
      {
        jobId,
        attempts: 1,
        removeOnComplete: 500,
        removeOnFail: 500
      }
    );
    await prisma.fulfillmentOutbox.update({
      where: { orderId: row.orderId },
      data: { dispatchedAt: new Date() }
    });
    dispatched += 1;
  }

  return dispatched;
}

/**
 * Recovers orders stuck in FULFILLMENT_QUEUED for >60s ONLY when no SupplierOrderAttempt exists.
 * Never removes or requeues orders with IN_FLIGHT or UNCERTAIN supplier attempts.
 */
export async function recoverStrandedPaidOrders(): Promise<number> {
  const redis = getRedisConnection();
  const lease = await withRedisLease(redis, "lock:tindiovault:stranded-recovery", 30_000, async () => {
    const prisma = getPrisma();
    const queue = getFulfillmentQueue();
    const staleCutoff = new Date(Date.now() - 60_000);

    const stranded = await prisma.order.findMany({
      where: {
        status: "FULFILLMENT_QUEUED",
        requiresManualReview: false,
        paidAt: { lt: staleCutoff },
        supplierAttempts: { none: {} },
        refundRequests: {
          none: { status: { in: ["PENDING", "PROCESSING", "APPROVED", "PROCESSED", "UNCERTAIN"] } }
        }
      },
      select: { id: true },
      take: 25
    });

    let recovered = 0;
    for (const order of stranded) {
      const jobId = `fulfill_${order.id}`;
      const existingJob = await queue.getJob(jobId);
      if (existingJob) {
        const state = await existingJob.getState();
        if (state === "active" || state === "waiting" || state === "delayed") {
          continue;
        }
        if (state === "failed") {
          await existingJob.remove();
        }
      }

      await prisma.fulfillmentOutbox.upsert({
        where: { orderId: order.id },
        update: { dispatchedAt: null },
        create: { orderId: order.id }
      });
      recovered += 1;
    }
    return recovered;
  });

  return lease.result ?? 0;
}
