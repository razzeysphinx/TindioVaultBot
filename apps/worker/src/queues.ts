import { Queue } from "bullmq";
import { Redis } from "ioredis";
import {
  createSupplierAdapter,
  getAdminChatIds,
  getEnv,
  processOrderFulfillment,
  redactString,
  setSupplierRateLimitAcquirer,
  type AdminAlertPayload
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { acquireDistributedRateLimit } from "./locks.js";

export const FULFILLMENT_QUEUE_NAME = "tindiovault-fulfillment";
export const AUTOMATION_QUEUE_NAME = "tindiovault-automation";
export const SUPPLIER_SYNC_QUEUE_NAME = "tindiovault-supplier-sync";

export interface FulfillmentJobData {
  type: "fulfill-order" | "reconcile-order";
  orderId: string;
}

export interface AutomationJobData {
  type:
    | "catalog-sync"
    | "stock-lara-changes"
    | "fulfillment-outbox"
    | "delivery-notifications"
    | "reconcile-pending-orders"
    | "stranded-order-recovery"
    | "daily-business-report";
}

let cachedRedis: Redis | null = null;
let cachedFulfillmentQueue: Queue<FulfillmentJobData> | null = null;
let cachedAutomationQueue: Queue<AutomationJobData> | null = null;
let cachedSupplierSyncQueue: Queue<AutomationJobData> | null = null;

function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function getRedisConnection(): Redis {
  if (!cachedRedis) {
    const env = getEnv();
    cachedRedis = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false
    });
  }
  return cachedRedis;
}

export function enableDistributedSupplierRateLimit(): void {
  const env = getEnv();
  const redis = getRedisConnection();
  setSupplierRateLimitAcquirer(() =>
    acquireDistributedRateLimit(
      redis,
      "ratelimit:tindiovault:supplier",
      Math.min(env.SUPPLIER_RATE_LIMIT_RPS, 0.45)
    )
  );
}

export function getFulfillmentQueue(): Queue<FulfillmentJobData> {
  if (!cachedFulfillmentQueue) {
    cachedFulfillmentQueue = new Queue<FulfillmentJobData>(FULFILLMENT_QUEUE_NAME, {
      connection: getRedisConnection()
    });
  }
  return cachedFulfillmentQueue;
}

export function getAutomationQueue(): Queue<AutomationJobData> {
  if (!cachedAutomationQueue) {
    cachedAutomationQueue = new Queue<AutomationJobData>(AUTOMATION_QUEUE_NAME, {
      connection: getRedisConnection()
    });
  }
  return cachedAutomationQueue;
}

export function getSupplierSyncQueue(): Queue<AutomationJobData> {
  if (!cachedSupplierSyncQueue) {
    cachedSupplierSyncQueue = new Queue<AutomationJobData>(SUPPLIER_SYNC_QUEUE_NAME, {
      connection: getRedisConnection()
    });
  }
  return cachedSupplierSyncQueue;
}

export async function sendTelegramAdminAlert(alert: AdminAlertPayload): Promise<void> {
  const env = getEnv();
  const chatIds = getAdminChatIds(env);
  if (chatIds.length === 0 || env.BOT_TOKEN.includes("REPLACE_WITH")) {
    return;
  }

  const icon = alert.severity === "URGENT" ? "🚨" : alert.severity === "WARNING" ? "⚠️" : "ℹ️";
  const safeTitle = escapeTelegramHtml(redactString(alert.title));
  const safeMessage = escapeTelegramHtml(redactString(alert.message));
  const text = `${icon} <b>${safeTitle}</b>\n${safeMessage}`;

  for (const chatId of chatIds) {
    try {
      await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: "HTML"
        }),
        signal: AbortSignal.timeout(5000)
      });
    } catch (err) {
      console.error(
        "Admin alert send failed:",
        redactString(err instanceof Error ? err.message : String(err))
      );
    }
  }
}

/**
 * Dispatches fulfillment to BullMQ when QUEUE_MODE=bullmq, or executes inline
 * safely for non-production mock test environments without Redis.
 * Never configures BullMQ automatic retries for fulfillment purchase jobs.
 */
export async function dispatchOrderFulfillment(
  orderId: string,
  prismaClient = getPrisma()
): Promise<void> {
  const env = getEnv();
  if (env.QUEUE_MODE === "bullmq") {
    const queue = getFulfillmentQueue();
    await queue.add(
      "fulfill-order",
      { type: "fulfill-order", orderId },
      {
        jobId: `fulfill_${orderId}`,
        attempts: 1, // CRITICAL: never blindly retry supplier purchase jobs
        removeOnComplete: 500,
        removeOnFail: 500
      }
    );
    return;
  }

  const adapter = createSupplierAdapter();
  await processOrderFulfillment(prismaClient, adapter, orderId, {
    onAdminAlert: sendTelegramAdminAlert
  });
}

export async function closeQueueClients(): Promise<void> {
  await cachedFulfillmentQueue?.close();
  await cachedAutomationQueue?.close();
  await cachedSupplierSyncQueue?.close();
  if (cachedRedis) {
    await cachedRedis.quit();
  }
  cachedFulfillmentQueue = null;
  cachedAutomationQueue = null;
  cachedSupplierSyncQueue = null;
  cachedRedis = null;
  setSupplierRateLimitAcquirer(undefined);
}
