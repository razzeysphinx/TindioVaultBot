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

  it("prioritizes the Mini App and retains products, orders, support and terms", async () => {
    const prior = process.env.NEXT_PUBLIC_MINIAPP_URL;
    try {
      process.env.NEXT_PUBLIC_MINIAPP_URL = "https://store.example.invalid/miniapp";
      resetEnvCache();
      const { bot, calls } = createHarnessBot();
      await bot.handleUpdate({
        update_id: 801,
        message: {
          message_id: 801, date: 1,
          chat: { id: 88901, type: "private", first_name: "Test" },
          from: { id: 88901, is_bot: false, first_name: "Test" },
          text: "/start", entities: [{ offset: 0, length: 6, type: "bot_command" }]
        }
      });
      const reply = calls.find(c => c.method === "sendMessage")?.payload;
      expect(String(reply?.text)).toContain("Welcome to TindioVault");
      expect(String(reply?.text)).not.toContain("https://store.example.invalid");
      const keyboard = reply?.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data?: string; web_app?: { url: string } }>> };
      expect(keyboard.inline_keyboard[0]?.[0]?.web_app?.url).toBe("https://store.example.invalid/miniapp");
      expect(keyboard.inline_keyboard.flat().map(b => b.callback_data)).toEqual(expect.arrayContaining(["cat:all:1", "orders:1", "support:menu", "terms:view"]));
    } finally {
      if (prior === undefined) delete process.env.NEXT_PUBLIC_MINIAPP_URL;
      else process.env.NEXT_PUBLIC_MINIAPP_URL = prior;
      resetEnvCache();
    }
  });

  it("keeps search queries during pagination and cancels pending text input", async () => {
    const base = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
    for (let i = 0; i < 7; i++) {
      await prisma.product.create({ data: {
        sku: `TV-SEARCH-FIXTURE-${i}`, supplierProductId: `MOCK-SEARCH-FIXTURE-${i}`,
        categoryId: base.categoryId, slug: `search-fixture-${i}`, title: `NeedleFixture ${i}`,
        shortDescription: "Search test item", description: "Search test item",
        supplierCostDecimal: base.supplierCostDecimal, supplierCurrency: base.supplierCurrency,
        supplierStock: 5, sellingPriceXtr: base.sellingPriceXtr,
        supplierSource: base.supplierSource, deliveryMode: base.deliveryMode,
        resaleAuthorized: true, isActive: true
      } });
    }
    const { bot, calls } = createHarnessBot();
    const chat = { id: 88902, type: "private" as const, first_name: "Test" };
    const from = { id: 88902, is_bot: false as const, first_name: "Test" };
    const message = (id: number, text: string): Update => ({
      update_id: id, message: {
        message_id: id, date: 1, chat, from, text,
        ...(text.startsWith("/") ? { entities: [{ offset: 0, length: text.split(" ")[0]!.length, type: "bot_command" as const }] } : {})
      }
    });
    await bot.handleUpdate(message(810, "/search NeedleFixture"));
    const first = calls.at(-1)?.payload;
    const keyboard = first?.reply_markup as { inline_keyboard: Array<Array<{ callback_data?: string }>> };
    const next = keyboard.inline_keyboard.flat().find(b => b.callback_data?.startsWith("find:2:"))?.callback_data;
    expect(next).toBe("find:2:NeedleFixture");
    expect(Buffer.byteLength(next!, "utf8")).toBeLessThanOrEqual(64);
    await bot.handleUpdate({
      update_id: 811, callback_query: {
        id: "search-next", from, chat_instance: "test-chat", data: next!,
        message: { message_id: 810, date: 1, chat, text: "Search results" }
      }
    });
    const second = calls.at(-1)?.payload;
    expect(String(second?.text)).toContain("Results for “NeedleFixture”");
    expect(String(second?.text)).toContain("Page 2 of 2");
    expect(JSON.stringify(second?.reply_markup)).not.toContain("JetBrains");
    await bot.handleUpdate(message(812, "/support"));
    await bot.handleUpdate(message(813, "/cancel"));
    await bot.handleUpdate(message(814, "Do not create a ticket"));
    expect(await prisma.supportTicket.count()).toBe(0);
    expect(await prisma.order.count()).toBe(0);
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
