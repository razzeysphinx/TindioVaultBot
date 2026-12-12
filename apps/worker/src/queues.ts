import { Queue } from "bullmq";
import { Redis } from "ioredis";
import {
  closeSharedQuotaRedis,
  createSupplierAdapter,
  getAdminChatIds,
  getEnv,
  processOrderFulfillment,
  type AdminAlertPayload
} from "@tindiovault/core";
import { getPrisma, type PrismaClient } from "@tindiovault/db";
import type { NotificationJobData } from "./notification-intents.js";

export const FULFILLMENT_QUEUE_NAME = "tindiovault-fulfillment";
export const AUTOMATION_QUEUE_NAME = "tindiovault-automation";
export const SUPPLIER_SYNC_QUEUE_NAME = "tindiovault-supplier-sync";
export const NOTIFICATION_QUEUE_NAME = "tindiovault-notifications";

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
    | "notification-intents"
    | "reconcile-pending-orders"
    | "stranded-order-recovery"
    | "daily-business-report";
}

let cachedRedis: Redis | null = null;
let cachedFulfillmentQueue: Queue<FulfillmentJobData> | null = null;
let cachedAutomationQueue: Queue<AutomationJobData> | null = null;
let cachedSupplierSyncQueue: Queue<AutomationJobData> | null = null;
let cachedNotificationQueue: Queue<NotificationJobData> | null = null;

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

export function getNotificationQueue(): Queue<NotificationJobData> {
  if (!cachedNotificationQueue) cachedNotificationQueue = new Queue<NotificationJobData>(NOTIFICATION_QUEUE_NAME, { connection: getRedisConnection() });
  return cachedNotificationQueue;
}

export async function sendTelegramAdminAlert(alert: AdminAlertPayload, db: PrismaClient = getPrisma()): Promise<void> {
  const env = getEnv();
  const chatIds = getAdminChatIds(env);
  if (chatIds.length === 0 || env.BOT_TOKEN.includes("REPLACE_WITH")) {
    return;
  }

  // Notification failures must never change a committed financial outcome.
  try { const { recordOperatorAlert } = await import("./notification-intents.js"); await recordOperatorAlert(alert, db); }
  catch { console.error("OPERATOR_NOTIFICATION_INTENT_FAILED"); }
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
  await cachedNotificationQueue?.close();
  if (cachedRedis) {
    await cachedRedis.quit();
  }
  cachedFulfillmentQueue = null;
  cachedAutomationQueue = null;
  cachedSupplierSyncQueue = null;
  cachedRedis = null;
  cachedNotificationQueue = null;
  closeSharedQuotaRedis();
}
