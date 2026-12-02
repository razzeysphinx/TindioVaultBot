import { getEnv } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { withRedisLease } from "./locks.js";
import { getRedisConnection, sendTelegramAdminAlert } from "./queues.js";

export async function deliverPendingNotifications(): Promise<number> {
  const env = getEnv();
  const prisma = getPrisma();
  const redis = getRedisConnection();

  const lease = await withRedisLease(redis, "lock:tindiovault:delivery-notify", 25_000, async () => {
    const rows = await prisma.deliveryNotification.findMany({
      where: {
        sentAt: null,
        nextAttemptAt: { lte: new Date() }
      },
      orderBy: { createdAt: "asc" },
      take: 30
    });

    let deliveredCount = 0;
    for (const row of rows) {
      const order = await prisma.order.findUnique({
        where: { id: row.orderId },
        include: { user: true, delivery: true }
      });

      if (
        !order ||
        order.status !== "FULFILLED" ||
        !order.delivery ||
        order.user.telegramId !== row.telegramId
      ) {
        await prisma.deliveryNotification.update({
          where: { orderId: row.orderId },
          data: { nextAttemptAt: new Date(Date.now() + 3600_000) }
        });
        continue;
      }

      if (env.BOT_TOKEN.includes("REPLACE_WITH")) {
        continue;
      }

      let sent = false;
      let permanentBlocked = false;
      try {
        const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: row.telegramId,
            text: `Your TindioVault order ${order.orderNumber} is ready. Open your order to reveal your product.`,
            protect_content: true,
            reply_markup: {
              inline_keyboard: [[{ text: "Reveal product", callback_data: `deliver:${order.id}` }]]
            }
          })
        });
        const result = (await r.json()) as { ok?: boolean; error_code?: number };
        sent = r.ok && result.ok === true;
        if (r.status === 403 || result.error_code === 403) {
          permanentBlocked = true;
        }
      } catch {
        // Never log bot URL, token, or response body
      }

      const nextAttempts = row.attempts + 1;
      await prisma.deliveryNotification.update({
        where: { orderId: row.orderId },
        data: sent
          ? { sentAt: new Date(), attempts: { increment: 1 } }
          : {
              attempts: { increment: 1 },
              nextAttemptAt: new Date(
                Date.now() +
                  (permanentBlocked
                    ? 24 * 3600_000
                    : Math.min(3600_000, 15_000 * 2 ** Math.min(row.attempts, 8)))
              )
            }
      });

      if (sent) {
        deliveredCount += 1;
      } else if (permanentBlocked || nextAttempts === 5) {
        await sendTelegramAdminAlert({
          severity: "WARNING",
          title: `Customer Notification Blocked/Retrying: ${order.orderNumber}`,
          message: permanentBlocked
            ? "Telegram returned 403 (bot blocked by customer). Customer can still retrieve delivery from Mini App Order History."
            : `Delivery notification failed ${nextAttempts} times; backing off.`,
          orderId: order.id,
          orderNumber: order.orderNumber
        });
      }
    }
    return deliveredCount;
  });

  return lease.result ?? 0;
}
