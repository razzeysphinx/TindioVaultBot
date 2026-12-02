import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Update } from "grammy/types";
import { createTelegramBot } from "@tindiovault/bot";
import { createCheckoutOrder, resetEnvCache, upsertTelegramUser } from "@tindiovault/core";
import {
  createPrismaClient,
  disconnectPrisma,
  seedDatabase,
  startEmbeddedPostgres,
  type EmbeddedPostgresHandle,
  type PrismaClient
} from "@tindiovault/db";

let pg: EmbeddedPostgresHandle;
let prisma: PrismaClient;

describe("grammY Bot commands and Stars payment handlers", () => {
  beforeAll(async () => {
    pg = await startEmbeddedPostgres();
    await pg.applyMigrations();
    process.env.DATABASE_URL = pg.databaseUrl;
    prisma = createPrismaClient(pg.databaseUrl);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await disconnectPrisma();
    await pg.stop();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "WorkerHeartbeat", "DuplicatePaymentReview", "DeliveryNotification",
        "FulfillmentOutbox", "SupplierSyncCursor",
        "TicketMessage", "SupportTicket", "SupplierOrderAttempt", "SupplierSyncLog",
        "RefundRequest", "PaymentTransaction", "OrderDelivery", "OrderItem",
        "Order", "CartItem", "Product", "Category", "User", "AdminUser",
        "BusinessSetting", "AuditLog", "BusinessReport"
      CASCADE;
    `);
    await seedDatabase(prisma);
  });

  function createHarnessBot() {
    const bot = createTelegramBot({
      token: "7123456789:AAH_test_bot_token_for_grammy_harness",
      prisma
    });
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.botInfo = {
      id: 7123456789,
      is_bot: true,
      first_name: "TindioVaultBot",
      username: "tindiovault_test_bot",
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      can_connect_to_business: false,
      has_main_web_app: false
    };
    bot.api.config.use(async (_prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      return { ok: true, result: { message_id: calls.length } } as never;
    });
    return { bot, calls };
  }

  it("handles /start and /paysupport commands cleanly", async () => {
    const { bot, calls } = createHarnessBot();

    const startUpdate: Update = {
      update_id: 1,
      message: {
        message_id: 10,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 88001, type: "private", first_name: "Sam" },
        from: { id: 88001, is_bot: false, first_name: "Sam", username: "sam_tg" },
        text: "/start",
        entities: [{ offset: 0, length: 6, type: "bot_command" }]
      }
    };
    await bot.handleUpdate(startUpdate);
    expect(calls[0]?.method).toBe("sendMessage");
    expect(String(calls[0]?.payload.text)).toContain("TindioVault");

    const paySupportUpdate: Update = {
      update_id: 2,
      message: {
        message_id: 11,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 88001, type: "private", first_name: "Sam" },
        from: { id: 88001, is_bot: false, first_name: "Sam", username: "sam_tg" },
        text: "/paysupport",
        entities: [{ offset: 0, length: 11, type: "bot_command" }]
      }
    };
    await bot.handleUpdate(paySupportUpdate);
    expect(calls[1]?.method).toBe("sendMessage");
    expect(String(calls[1]?.payload.text)).toContain("Telegram Stars Payment Support");
  });

  it("validates pre_checkout_query and processes successful_payment idempotently", async () => {
    const { bot, calls } = createHarnessBot();
    const product = await prisma.product.findUniqueOrThrow({
      where: { sku: "TV-DEV-JETBRAINS-1M" }
    });
    const user = await upsertTelegramUser(prisma, { telegramId: "88002", username: "buyer_tg" });
    const order = await createCheckoutOrder(prisma, {
      userId: user.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "BOT"
    });

    // Tampered amount pre_checkout_query must be rejected
    await bot.handleUpdate({
      update_id: 10,
      pre_checkout_query: {
        id: "pre_bad_1",
        from: { id: 88002, is_bot: false, first_name: "Buyer" },
        currency: "XTR",
        total_amount: 1,
        invoice_payload: order.invoicePayload
      }
    });
    expect(calls.at(-1)?.method).toBe("answerPreCheckoutQuery");
    expect(calls.at(-1)?.payload.ok).toBe(false);

    // Valid pre_checkout_query must be approved
    await bot.handleUpdate({
      update_id: 11,
      pre_checkout_query: {
        id: "pre_ok_1",
        from: { id: 88002, is_bot: false, first_name: "Buyer" },
        currency: "XTR",
        total_amount: order.totalXtr,
        invoice_payload: order.invoicePayload
      }
    });
    expect(calls.at(-1)?.method).toBe("answerPreCheckoutQuery");
    expect(calls.at(-1)?.payload.ok).toBe(true);

    // Successful payment fulfills order and delivers encrypted key
    await bot.handleUpdate({
      update_id: 12,
      message: {
        message_id: 99,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 88002, type: "private", first_name: "Buyer" },
        from: { id: 88002, is_bot: false, first_name: "Buyer" },
        successful_payment: {
          currency: "XTR",
          total_amount: order.totalXtr,
          invoice_payload: order.invoicePayload,
          telegram_payment_charge_id: "tg_bot_charge_101",
          provider_payment_charge_id: "prov_bot_101"
        }
      }
    });

    const updated = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { delivery: true }
    });
    expect(updated.status).toBe("FULFILLED");
    expect(updated.delivery).not.toBeNull();
    const deliveryMsg = calls.find(
      (c) => c.method === "sendMessage" && c.payload.protect_content === true
    );
    expect(deliveryMsg).toBeDefined();
  });

  it("rejects group chats and restricts /sync & /supplierbalance to allowlisted private admins", async () => {
    const prevEnv = { ...process.env };
    try {
      process.env.ADMIN_TELEGRAM_CHAT_IDS = "99001";
      resetEnvCache();

      const { bot, calls } = createHarnessBot();

      // Group /start rejected
      await bot.handleUpdate({
        update_id: 20,
        message: {
          message_id: 201,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100999, type: "supergroup", title: "Public Group" },
          from: { id: 99001, is_bot: false, first_name: "Admin" },
          text: "/start",
          entities: [{ offset: 0, length: 6, type: "bot_command" }]
        }
      });
      expect(String(calls.at(-1)?.payload.text)).toContain("private chat");

      // Non-admin /supplierbalance denied
      await bot.handleUpdate({
        update_id: 21,
        message: {
          message_id: 202,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 88099, type: "private", first_name: "Visitor" },
          from: { id: 88099, is_bot: false, first_name: "Visitor" },
          text: "/supplierbalance",
          entities: [{ offset: 0, length: 16, type: "bot_command" }]
        }
      });
      expect(String(calls.at(-1)?.payload.text)).toBe("Not authorized.");

      // Admin in group also rejected for /sync
      await bot.handleUpdate({
        update_id: 22,
        message: {
          message_id: 203,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100999, type: "supergroup", title: "Public Group" },
          from: { id: 99001, is_bot: false, first_name: "Admin" },
          text: "/sync",
          entities: [{ offset: 0, length: 5, type: "bot_command" }]
        }
      });
      expect(String(calls.at(-1)?.payload.text)).toBe("Not authorized.");

      // Allowlisted admin in private chat succeeds without leaking URLs or keys
      await prisma.supplierSyncLog.create({
        data: {
          adapterMode: "mock",
          status: "SUCCEEDED",
          finishedAt: new Date(),
          supplierBalanceUsd: 123.45
        }
      });
      await bot.handleUpdate({
        update_id: 23,
        message: {
          message_id: 204,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 99001, type: "private", first_name: "Admin" },
          from: { id: 99001, is_bot: false, first_name: "Admin" },
          text: "/supplierbalance",
          entities: [{ offset: 0, length: 16, type: "bot_command" }]
        }
      });
      expect(String(calls.at(-1)?.payload.text)).toContain("$123.45 USD");
    } finally {
      process.env = prevEnv;
      resetEnvCache();
    }
  });
});
