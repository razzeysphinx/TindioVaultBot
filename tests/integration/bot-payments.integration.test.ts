import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Update } from "grammy/types";
import { createTelegramBot } from "@tindiovault/bot";
import {
  createCheckoutOrder,
  createSupportTicket,
  getCurrentTermsState,
  publishTerms,
  resetEnvCache,
  upsertTelegramUser
} from "@tindiovault/core";
import { acceptFixtureTerms } from "../helpers/accept-terms-db.js";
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
        "FulfillmentOutbox", "SupplierSyncCursor", "CheckoutRequestAlias",
        "TicketMessage", "SupportTicket", "SupplierOrderAttempt", "SupplierSyncLog",
        "RefundRequest", "PaymentTransaction", "OrderDelivery", "OrderItem",
        "Order", "TermsAcceptance", "TermsRevision", "CartItem", "Product", "Category", "User", "AdminUser",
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

  function supportCommand(text: string, userId: number, group = false): Update {
    return { update_id: 96001, message: { message_id: 96001, date: Math.floor(Date.now() / 1000),
      chat: group ? { id: -96001, type: "group", title: "Synthetic group" } : { id: userId, type: "private", first_name: "Synthetic" },
      from: { id: userId, is_bot: false, first_name: "Synthetic" }, text,
      entities: [{ offset: 0, length: text.split(" ")[0]!.length, type: "bot_command" }] } };
  }

  function catalogCallback(data: string, id = 88001): Update {
    return { update_id: 97001, callback_query: { id: "catalog-fixture", from: { id, is_bot: false, first_name: "Fixture" }, chat_instance: "catalog-fixture", data,
      message: { message_id: 97001, date: 1, chat: { id, type: "private", first_name: "Fixture" }, text: "Catalog" } } };
  }

  it("opens Products as a two-column product-family grid and filters its variants without financial actions", async () => {
    const previous = { ...process.env };
    try {
      Object.assign(process.env, { TINDIOVAULT_OWNER_PILOT: "false", TINDIOVAULT_HOSTED_TEST: "false", SUPPLIER_ADAPTER_MODE: "mock" }); resetEnvCache();
      const category = await prisma.category.findFirstOrThrow();
      const create = (sku: string, title: string, data: object = {}) => prisma.product.create({ data: { sku, supplierProductId: sku, slug: sku.toLowerCase(), title, shortDescription: "Fixture", description: "Fixture", supplierCostDecimal: 0.75, categoryId: category.id, supplierSource: "mock", deliveryMode: "INSTANT", resaleAuthorized: true, isActive: true, supplierStock: 4, sellingPriceXtr: 78, ...data } });
      await create("BROWSE-CLAUDE-1", "API CLAUDE -10M Token- 1Day");
      await create("BROWSE-CLAUDE-2", "API CLAUDE -100M Token- 3Day", { supplierStock: 0, sellingPriceXtr: 180 });
      await create("BROWSE-CHATGPT", "ChatGPT Plus 1 Month");
      await create("BROWSE-HIDDEN", "API CLAUDE Private", { resaleAuthorized: false });
      await create("BROWSE-DELETED", "API CLAUDE Deleted", { supplierDeleted: true });
      await create("BROWSE-INACTIVE", "API CLAUDE Inactive", { isActive: false });
      await create("BROWSE-UNKNOWN", "API CLAUDE Unconfirmed", { deliveryMode: "UNKNOWN" });
      await create("BROWSE-OTHER-SOURCE", "API CLAUDE Other Source", { supplierSource: "http" });
      const { bot, calls } = createHarnessBot();
      await bot.handleUpdate(supportCommand("/start", 88001));
      const menu = calls.find(call => call.method === "sendMessage")!.payload.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> };
      expect(menu.inline_keyboard.flat().find(button => button.text.includes("Products"))?.callback_data).toBe("browse:groups:1");
      await bot.handleUpdate(catalogCallback("browse:groups:1"));
      const grid = calls.filter(call => call.method === "editMessageText").at(-1)!.payload;
      const rows = (grid.reply_markup as typeof menu).inline_keyboard;
      expect(rows[0]).toHaveLength(2);
      expect(rows.flat().find(button => button.text.includes("Claude"))?.text).toContain("(2)");
      await bot.handleUpdate(catalogCallback("browse:g:claude:1:a:l"));
      const listing = calls.filter(call => call.method === "editMessageText").at(-1)!.payload;
      expect(String(listing.text)).toContain("Claude");
      const buttons = (listing.reply_markup as typeof menu).inline_keyboard.flat();
      expect(buttons.filter(button => button.callback_data?.startsWith("prod:"))).toHaveLength(2);
      expect(buttons.some(button => button.text.includes("ChatGPT"))).toBe(false);
      expect(buttons.some(button => button.text.includes("Out of stock"))).toBe(true);
      expect(buttons.filter(button => button.callback_data?.startsWith("prod:")).every(button => !/^\d+$/.test(button.text))).toBe(true);
      await bot.handleUpdate(catalogCallback("browse:g:claude:1:s:h"));
      const stocked = calls.filter(call => call.method === "editMessageText").at(-1)!.payload;
      expect(((stocked.reply_markup as typeof menu).inline_keyboard.flat()).filter(button => button.callback_data?.startsWith("prod:"))).toHaveLength(1);
      expect(calls.some(call => call.method === "sendInvoice")).toBe(false);
      expect(await prisma.order.count()).toBe(0); expect(await prisma.paymentTransaction.count()).toBe(0); expect(await prisma.supplierOrderAttempt.count()).toBe(0);
    } finally { process.env = previous; resetEnvCache(); }
  });

  it("preserves group, stock and price filters across pagination and renders unknown groups safely", async () => {
    const category = await prisma.category.findFirstOrThrow();
    for (let i = 0; i < 8; i++) await prisma.product.create({ data: { sku: `GROUP-PAGE-${i}`, supplierProductId: `GROUP-PAGE-${i}`, slug: `group-page-${i}`, title: `API Claude variant ${i}`, categoryId: category.id, shortDescription: "Fixture", description: "Fixture", supplierCostDecimal: 0.1, supplierStock: i === 0 ? 0 : 5, sellingPriceXtr: 10 + i, supplierSource: "mock", deliveryMode: "INSTANT", resaleAuthorized: true, isActive: true } });
    const { bot, calls } = createHarnessBot();
    await bot.handleUpdate(catalogCallback("browse:g:claude:1:s:h"));
    const first = calls.filter(call => call.method === "editMessageText").at(-1)!.payload;
    const buttons = (first.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> }).inline_keyboard.flat();
    expect(buttons.find(button => button.text === "Next ›")?.callback_data).toBe("browse:g:claude:2:s:h");
    expect(buttons.filter(button => button.callback_data?.startsWith("prod:"))[0]?.text).toContain("variant 7");
    const highest = await prisma.product.findUniqueOrThrow({ where: { sku: "GROUP-PAGE-7" } });
    expect(buttons.filter(button => button.callback_data?.startsWith("prod:"))[0]?.callback_data).toBe(`prod:${highest.id}:1`);
    expect(buttons.filter(button => button.callback_data?.startsWith("prod:"))).toHaveLength(6);
    expect(buttons.every(button => !button.callback_data || Buffer.byteLength(button.callback_data, "utf8") <= 64)).toBe(true);
    await bot.handleUpdate(catalogCallback("browse:g:claude:2:s:h"));
    const second = calls.filter(call => call.method === "editMessageText").at(-1)!.payload;
    expect(String(second.text)).toContain("Page 2 of 2");
    expect(JSON.stringify(second.reply_markup)).not.toContain("variant 0");
    await bot.handleUpdate(catalogCallback("browse:g:unknown-family:1:a:l"));
    expect(String(calls.filter(call => call.method === "editMessageText").at(-1)!.payload.text)).toContain("No products found");
    expect(await prisma.order.count()).toBe(0);
  });

  it("renders every product as a directly clickable full-width named button with navigation", async () => {
    const base = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
    const name = 'API Claude <Premium> & "Private" 10M Token 1Day';
    const product = await prisma.product.create({ data: { sku: "LIST-CLAUDE", supplierProductId: "LIST-CLAUDE", slug: "list-claude", title: name, categoryId: base.categoryId, shortDescription: "Fixture", description: "Fixture", supplierCostDecimal: 0.75, supplierStock: 13, sellingPriceXtr: 78, supplierSource: "mock", deliveryMode: "INSTANT", resaleAuthorized: true, isActive: true } });
    const { bot, calls } = createHarnessBot();
    await bot.handleUpdate(catalogCallback("browse:g:claude:1:a:l"));
    const listing = calls.filter(call => call.method === "editMessageText").at(-1)!.payload;
    expect(String(listing.text)).toContain("Select a product for details.");
    expect(String(listing.text)).not.toContain("Choose a product using its number below.");
    expect(String(listing.text)).not.toMatch(/<table|text-align|&nbsp;/);
    const rows = (listing.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> }).inline_keyboard;
    expect(rows[0]).toEqual([{ text: `⚡ ${name} · ⭐78 · 13 left`, callback_data: `prod:${product.id}:1` }]);
    expect(rows.flat().some(button => button.text === "🔍 Search")).toBe(true);
    expect(rows.flat().some(button => button.text === "🗂 Categories")).toBe(true);
    expect(rows.flat().some(button => button.text === "🏠 Main Menu")).toBe(true);
    await bot.handleUpdate(catalogCallback(rows[0]![0]!.callback_data!));
    expect(String(calls.filter(call => call.method === "editMessageText").at(-1)!.payload.text)).toContain("&lt;Premium&gt;");
    expect(calls.some(call => call.method === "sendInvoice")).toBe(false);
    expect(await prisma.order.count()).toBe(0);
  });

  it("bounds Unicode product-button names, preserves stock/delivery labels and emits no product for empty results", async () => {
    const base = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
    for (let i = 0; i < 6; i++) await prisma.product.create({ data: { sku: `LIST-LONG-${i}`, supplierProductId: `LIST-LONG-${i}`, slug: `list-long-${i}`, title: `Claude ${"🚀<&".repeat(250)} ${i}`, categoryId: base.categoryId, shortDescription: "Fixture", description: "Fixture", supplierCostDecimal: 0.75, supplierStock: 0, supplierStockUnlimited: i === 0, sellingPriceXtr: 78 + i, supplierSource: "mock", deliveryMode: i === 0 ? "MANUAL" : "INSTANT", resaleAuthorized: true, isActive: true } });
    const { bot, calls } = createHarnessBot();
    await bot.handleUpdate(catalogCallback("browse:g:claude:1:a:l"));
    const message = calls.filter(call => call.method === "editMessageText").at(-1)!.payload;
    const text = String(message.text);
    const plain = text.replace(/<\/?b>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    expect(plain.length).toBeLessThanOrEqual(4096);
    expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    const rows = (message.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> }).inline_keyboard;
    const products = rows.filter(row => row.some(button => button.callback_data?.startsWith("prod:")));
    expect(products).toHaveLength(6); expect(products.every(row => row.length === 1)).toBe(true);
    expect(products[0]?.[0]?.text).toMatch(/^🤝 .*Unlimited$/);
    expect(products[1]?.[0]?.text).toMatch(/^⚡ .*Out of stock$/);
    expect(products.every(row => Array.from(row[0]!.text).length < 100)).toBe(true);
    expect(JSON.stringify(products)).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    await bot.handleUpdate(catalogCallback("browse:g:unknown-family:1:a:l"));
    const empty = calls.filter(call => call.method === "editMessageText").at(-1)!.payload;
    expect(String(empty.text)).toContain("No products found");
    expect(JSON.stringify(empty.reply_markup)).not.toContain('"prod:');
    expect(await prisma.order.count()).toBe(0);
  });

  it("opens channel product deep links as private details, never as an automatic purchase", async () => {
    const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
    const { bot, calls } = createHarnessBot();
    await bot.handleUpdate(supportCommand(`/start product_${product.id}`, 88001));
    expect(String(calls.find(call => call.method === "sendMessage")?.payload.text)).toContain(product.title);
    expect(calls.some(call => call.method === "sendInvoice")).toBe(false);
    await prisma.product.update({ where: { id: product.id }, data: { resaleAuthorized: false } });
    await bot.handleUpdate(supportCommand(`/start product_${product.id}`, 88001));
    expect(String(calls.at(-1)?.payload.text)).toContain("unavailable");
    expect(await prisma.order.count()).toBe(0);
  });

  it("shows only configured community links and preserves customer actions", async () => {
    const previous = { ...process.env };
    try {
      Object.assign(process.env, { APP_UPDATES_URL: "https://t.me/TindioVaultFixture", APP_COMMUNITY_URL: "https://t.me/+fixtureInvite123" }); resetEnvCache();
      const { bot, calls } = createHarnessBot(); await bot.handleUpdate(supportCommand("/start", 88001));
      const markup = calls.find(call => call.method === "sendMessage")?.payload.reply_markup;
      expect(JSON.stringify(markup)).toContain("https://t.me/TindioVaultFixture"); expect(JSON.stringify(markup)).toContain("https://t.me/+fixtureInvite123");
      expect(JSON.stringify(markup)).toContain("support:menu");
    } finally { process.env = previous; resetEnvCache(); }
  });

  it("lets the private allowlisted operator read and reply to built-in tickets while public admin is disabled", async () => {
    const previous = { ...process.env };
    try {
      Object.assign(process.env, { ADMIN_TELEGRAM_CHAT_IDS: "88001", DISABLE_PUBLIC_ADMIN: "true" }); resetEnvCache();
      const user = await upsertTelegramUser(prisma, { telegramId: "88002", username: "ticket_fixture" });
      const ticket = await createSupportTicket(prisma, { userId: user.id, category: "GENERAL", subject: "Synthetic support", message: "Help with this synthetic fixture" });
      const { bot, calls } = createHarnessBot();
      await bot.handleUpdate(supportCommand("/tickets", 88001));
      expect(String(calls[0]?.payload.text)).toContain(ticket.ticketNumber);
      expect(calls[0]?.payload.protect_content).toBe(true);
      await bot.handleUpdate(supportCommand(`/ticket ${ticket.ticketNumber}`, 88001));
      expect(String(calls[1]?.payload.text)).toContain("Help with this synthetic fixture");
      await bot.handleUpdate(supportCommand(`/ticketreply ${ticket.ticketNumber} We are checking your order.`, 88001));
      const updated = await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticket.id }, include: { messages: true } });
      expect(updated.status).toBe("IN_PROGRESS"); expect(updated.messages).toHaveLength(2);
      expect(updated.messages.find(message => message.senderType === "ADMIN")?.body).toBe("We are checking your order.");
      expect(await prisma.auditLog.count({ where: { action: "SUPPORT_REPLY_CREATED" } })).toBe(1);
      expect(calls.some(call => String(call.payload.chat_id) === "88002")).toBe(false);
      expect(String(calls.at(-1)?.payload.text)).toContain("Customer notification queued");
      await bot.handleUpdate(supportCommand(`/ticketclose ${ticket.ticketNumber}`, 88001));
      expect((await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status).toBe("RESOLVED");
    } finally { process.env = previous; resetEnvCache(); }
  });

  it("rejects customer and group attempts to use operator support commands", async () => {
    const previous = { ...process.env };
    try {
      Object.assign(process.env, { ADMIN_TELEGRAM_CHAT_IDS: "88001", DISABLE_PUBLIC_ADMIN: "true" }); resetEnvCache();
      const { bot, calls } = createHarnessBot();
      await bot.handleUpdate(supportCommand("/tickets", 88002));
      await bot.handleUpdate(supportCommand("/ticketreply SUP-ABCDEF unauthorized", 88001, true));
      expect(calls).toHaveLength(2);
      expect(calls.every(call => call.payload.text === "Not authorized.")).toBe(true);
      expect(await prisma.ticketMessage.count({ where: { senderType: "ADMIN" } })).toBe(0);
    } finally { process.env = previous; resetEnvCache(); }
  });

  it("offers private read-only operational and review commands without financial side effects", async () => {
    const previous = { ...process.env };
    try {
      Object.assign(process.env, { ADMIN_TELEGRAM_CHAT_IDS: "88001", DISABLE_PUBLIC_ADMIN: "true", ENABLE_LIVE_PAYMENTS: "false", ENABLE_LIVE_SUPPLIER_PURCHASES: "false" }); resetEnvCache();
      const { bot, calls } = createHarnessBot();
      await bot.handleUpdate(supportCommand("/status", 88001));
      await bot.handleUpdate(supportCommand("/reviews", 88001));
      expect(String(calls[0]?.payload.text)).toContain("Payment environment gate: disabled");
      expect(String(calls[1]?.payload.text)).toContain("Read-only view");
      expect(calls.every(call => call.payload.protect_content === true)).toBe(true);
      await bot.handleUpdate(supportCommand("/status", 88002));
      await bot.handleUpdate(supportCommand("/reviews", 88001, true));
      expect(calls.slice(2).every(call => call.payload.text === "Not authorized.")).toBe(true);
      expect(await prisma.paymentTransaction.count()).toBe(0);
      expect(await prisma.supplierOrderAttempt.count()).toBe(0);
      expect(await prisma.refundRequest.count()).toBe(0);
    } finally { process.env = previous; resetEnvCache(); }
  });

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
      expect(keyboard.inline_keyboard.flat().map(b => b.callback_data)).toEqual(expect.arrayContaining(["browse:groups:1", "orders:1", "support:menu", "terms:view"]));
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
    await acceptFixtureTerms(prisma, user.id, "BOT");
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

    // Valid pre_checkout_query must be approved and durably persisted before returning ok:true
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
    const claimedOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(claimedOrder.preCheckoutQueryId).toBe("pre_ok_1");
    expect(claimedOrder.preCheckoutApprovedAt).not.toBeNull();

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

  it("enforces query idempotency, blocks approved abandon, holds blocked customer payments without reveal, and withholds credentials on duplicate charge", async () => {
    const { bot, calls } = createHarnessBot();
    const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
    const buyer = await upsertTelegramUser(prisma, { telegramId: "88055", username: "p02_bot_buyer" });
    await acceptFixtureTerms(prisma, buyer.id, "BOT");
    const order = await createCheckoutOrder(prisma, {
      userId: buyer.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "BOT"
    });

    // Unapproved invoice abandon succeeds and prevents future pre-checkout approval
    const abandoner = await upsertTelegramUser(prisma, { telegramId: "88056", username: "p02_bot_abandon" });
    await acceptFixtureTerms(prisma, abandoner.id, "BOT");
    const unapprovedOrder = await createCheckoutOrder(prisma, {
      userId: abandoner.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "BOT"
    });
    await bot.handleUpdate({
      update_id: 300,
      callback_query: {
        id: "cb_abandon_ok",
        from: { id: 88056, is_bot: false, first_name: "Abandoner" },
        chat_instance: "chat_300",
        data: `checkout_abandon:${unapprovedOrder.id}`,
        message: { message_id: 300, date: 1, chat: { id: 88056, type: "private", first_name: "Abandoner" }, text: "Order" }
      }
    });
    expect(String(calls.at(-1)?.payload.text)).toContain("Unpaid invoice abandoned");
    expect((await prisma.order.findUniqueOrThrow({ where: { id: unapprovedOrder.id } })).status).toBe("EXPIRED");

    // Claim q.id = "q_first" -> same q.id replays ok:true, second q.id fails ok:false
    await bot.handleUpdate({
      update_id: 301,
      pre_checkout_query: {
        id: "q_first",
        from: { id: 88055, is_bot: false, first_name: "Buyer" },
        currency: "XTR",
        total_amount: order.totalXtr,
        invoice_payload: order.invoicePayload
      }
    });
    expect(calls.at(-1)?.payload.ok).toBe(true);

    await bot.handleUpdate({
      update_id: 302,
      pre_checkout_query: {
        id: "q_first",
        from: { id: 88055, is_bot: false, first_name: "Buyer" },
        currency: "XTR",
        total_amount: order.totalXtr,
        invoice_payload: order.invoicePayload
      }
    });
    expect(calls.at(-1)?.payload.ok).toBe(true);

    await bot.handleUpdate({
      update_id: 303,
      pre_checkout_query: {
        id: "q_second_diff",
        from: { id: 88055, is_bot: false, first_name: "Buyer" },
        currency: "XTR",
        total_amount: order.totalXtr,
        invoice_payload: order.invoicePayload
      }
    });
    expect(calls.at(-1)?.payload.ok).toBe(false);

    // Approved invoice cannot be abandoned via callback
    await bot.handleUpdate({
      update_id: 304,
      callback_query: {
        id: "cb_abandon_locked",
        from: { id: 88055, is_bot: false, first_name: "Buyer" },
        chat_instance: "chat_304",
        data: `checkout_abandon:${order.id}`,
        message: { message_id: 304, date: 1, chat: { id: 88055, type: "private", first_name: "Buyer" }, text: "Order" }
      }
    });
    expect(String(calls.at(-1)?.payload.text)).toContain("cannot be abandoned");
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("AWAITING_PAYMENT");

    // Settle via successful_payment then test distinct duplicate charge (no second delivery reveal)
    const msgCountBeforeDup = calls.length;
    await bot.handleUpdate({
      update_id: 305,
      message: {
        message_id: 305,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 88055, type: "private", first_name: "Buyer" },
        from: { id: 88055, is_bot: false, first_name: "Buyer" },
        successful_payment: {
          currency: "XTR",
          total_amount: order.totalXtr,
          invoice_payload: order.invoicePayload,
          telegram_payment_charge_id: "tg_bot_first_charge",
          provider_payment_charge_id: "prov_1"
        }
      }
    });
    const afterFirstCount = calls.length;
    expect(calls.slice(msgCountBeforeDup).some((c) => c.payload.protect_content === true)).toBe(true);

    await bot.handleUpdate({
      update_id: 306,
      message: {
        message_id: 306,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 88055, type: "private", first_name: "Buyer" },
        from: { id: 88055, is_bot: false, first_name: "Buyer" },
        successful_payment: {
          currency: "XTR",
          total_amount: order.totalXtr,
          invoice_payload: order.invoicePayload,
          telegram_payment_charge_id: "tg_bot_distinct_dup_charge",
          provider_payment_charge_id: "prov_2"
        }
      }
    });
    const dupCalls = calls.slice(afterFirstCount);
    expect(dupCalls.some((c) => c.payload.protect_content === true)).toBe(false);
    expect(dupCalls.some((c) => String(c.payload.text).includes("Payment Review Needed"))).toBe(true);
    expect(await prisma.duplicatePaymentReview.count({ where: { orderId: order.id } })).toBe(1);

    // Blocked customer with genuine successful_payment records payment as HELD and never reveals delivery
    const blockedBuyer = await upsertTelegramUser(prisma, { telegramId: "88057", username: "p02_blocked_buyer" });
    await acceptFixtureTerms(prisma, blockedBuyer.id, "BOT");
    const blockedOrder = await createCheckoutOrder(prisma, {
      userId: blockedBuyer.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "BOT"
    });
    await prisma.user.update({ where: { id: blockedBuyer.id }, data: { isBlocked: true, blockReason: "Held account" } });
    const beforeBlockedCount = calls.length;
    await bot.handleUpdate({
      update_id: 307,
      message: {
        message_id: 307,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 88057, type: "private", first_name: "Blocked" },
        from: { id: 88057, is_bot: false, first_name: "Blocked" },
        successful_payment: {
          currency: "XTR",
          total_amount: blockedOrder.totalXtr,
          invoice_payload: blockedOrder.invoicePayload,
          telegram_payment_charge_id: "tg_bot_blocked_buyer_charge",
          provider_payment_charge_id: "prov_3"
        }
      }
    });
    const blockedCalls = calls.slice(beforeBlockedCount);
    expect(blockedCalls.some((c) => c.payload.protect_content === true)).toBe(false);
    expect(blockedCalls.some((c) => String(c.payload.text).includes("Under Review"))).toBe(true);
    const savedBlockedOrder = await prisma.order.findUniqueOrThrow({ where: { id: blockedOrder.id } });
    expect(savedBlockedOrder.status).toBe("PAID_VERIFIED");
    expect(savedBlockedOrder.requiresManualReview).toBe(true);
    expect(await prisma.paymentTransaction.count({ where: { orderId: blockedOrder.id, status: "VERIFIED" } })).toBe(1);
    expect(await prisma.fulfillmentOutbox.count({ where: { orderId: blockedOrder.id } })).toBe(0);
  });

  it("enforces versioned terms display, legacy callback neutrality, long-text chunking, cross-channel acceptance, and stale invoice guards in Bot", async () => {
    const { bot, calls } = createHarnessBot();
    const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
    const user = await upsertTelegramUser(prisma, { telegramId: "88070", username: "p04_bot_user" });
    const { revision: initialRev } = await getCurrentTermsState(prisma, user.id);

    const cb = (uid: number, fromId: number, data: string): Update => ({
      update_id: uid,
      callback_query: {
        id: `cb_${uid}`,
        from: { id: fromId, is_bot: false, first_name: "BotUser" },
        chat_instance: `chat_${fromId}`,
        data,
        message: { message_id: uid, date: 1, chat: { id: fromId, type: "private", first_name: "BotUser" }, text: "Prompt" }
      }
    });

    // 1. Unaccepted buy click shows displayed Terms instead of creating an invoice; callback length <= 64
    await bot.handleUpdate(cb(400, 88070, `buy:${product.id}:1`));
    expect(await prisma.order.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.termsAcceptance.count({ where: { userId: user.id } })).toBe(0);
    const acceptMarkup = JSON.stringify(calls.at(-1)?.payload.reply_markup);
    expect(acceptMarkup).toContain(`terms:accept:${initialRev.id}`);
    expect(Buffer.byteLength(`terms:accept:${initialRev.id}`, "utf8")).toBeLessThanOrEqual(64);

    // 2. Legacy callbacks terms:accept and terms:accept_buy NEVER record acceptance or checkout
    await bot.handleUpdate(cb(401, 88070, "terms:accept"));
    await bot.handleUpdate(cb(402, 88070, `terms:accept_buy:${product.id}:1`));
    expect(await prisma.termsAcceptance.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.order.count({ where: { userId: user.id } })).toBe(0);

    // 3. Long terms text (>1600 code points with surrogate-pair emoji) splits cleanly across pages
    const longText = `${"📜".repeat(400)} ${"Legal clause wording. ".repeat(75)}`;
    const revLong = await publishTerms(prisma, {
      adminId: "owner-1",
      adminRole: "SUPER_ADMIN",
      expectedRevisionId: initialRev.id,
      text: longText,
      reason: "Test surrogate-pair safe chunking"
    });
    const beforeLongCount = calls.length;
    await bot.handleUpdate(cb(403, 88070, "terms:view"));
    const longReplies = calls.slice(beforeLongCount).filter((c) => c.method === "sendMessage");
    expect(longReplies.length).toBeGreaterThanOrEqual(3); // 2+ text chunks + final accept prompt
    expect(String(longReplies[0]?.payload.text)).toContain("Terms & Conditions — 1/");
    expect(longReplies[0]?.payload.parse_mode).toBeUndefined();
    expect(JSON.stringify(longReplies.at(-1)?.payload.reply_markup)).toContain(`terms:accept:${revLong.id}`);

    // 4. Clicking stale revision callback rejects and re-displays current revision
    await bot.handleUpdate(cb(404, 88070, `terms:accept:${initialRev.id}`));
    expect(await prisma.termsAcceptance.count({ where: { userId: user.id } })).toBe(0);
    expect(calls.some((c) => String(c.payload.text).includes("Terms have changed"))).toBe(true);

    // 5. Exact displayed revision callback creates one acceptance, shared across channels
    await bot.handleUpdate(cb(405, 88070, `terms:accept:${revLong.id}`));
    expect(await prisma.termsAcceptance.count({ where: { userId: user.id, revisionId: revLong.id } })).toBe(1);
    await bot.handleUpdate(cb(406, 88070, `buy:${product.id}:1`));
    const createdOrder = await prisma.order.findFirstOrThrow({ where: { userId: user.id } });
    expect(createdOrder.acceptedTermsVersion).toBe(revLong.version);
    expect(createdOrder.termsAcceptanceId).toBeTruthy();

    // 6. Publishing a newer revision marks unapproved order detail outdated (hides Resume, keeps Abandon)
    const revAfter = await publishTerms(prisma, {
      adminId: "owner-1",
      adminRole: "SUPER_ADMIN",
      expectedRevisionId: revLong.id,
      text: "Updated short revision after order created.",
      reason: "Test stale order detail UI"
    });
    const beforeOrderDetail = calls.length;
    await bot.handleUpdate(cb(407, 88070, `order:${createdOrder.id}`));
    const detailCall = calls.slice(beforeOrderDetail).at(-1)?.payload;
    expect(String(detailCall?.text)).toContain("Terms changed since this invoice was created");
    expect(JSON.stringify(detailCall?.reply_markup)).not.toContain(`buy:${product.id}`);
    expect(JSON.stringify(detailCall?.reply_markup)).toContain(`checkout_abandon:${createdOrder.id}`);

    // Buying after new terms publish shows Terms/Orders buttons without implicit checkout
    const beforeStaleBuy = calls.length;
    await bot.handleUpdate(cb(408, 88070, `buy:${product.id}:1`));
    expect(
      calls.slice(beforeStaleBuy).some((c) => (JSON.stringify(c.payload.reply_markup) ?? "").includes(`terms:accept:${revAfter.id}`))
    ).toBe(true);

    // Blocked customer clicking accept cannot create receipt
    const blockedUser = await upsertTelegramUser(prisma, { telegramId: "88071", username: "blocked_p04_bot" });
    await prisma.user.update({ where: { id: blockedUser.id }, data: { isBlocked: true } });
    const beforeBlocked = calls.length;
    await bot.handleUpdate(cb(409, 88071, `terms:accept:${revAfter.id}`));
    expect(await prisma.termsAcceptance.count({ where: { userId: blockedUser.id } })).toBe(0);
    expect(calls.slice(beforeBlocked).some((c) => String(c.payload.text).includes("Customer suspended"))).toBe(true);
  });

  it("owner pilot blocks outsider messages, callbacks and pre-checkout before creating users", async () => {
    const previous = { ...process.env };
    try {
      Object.assign(process.env, {
        TINDIOVAULT_OWNER_PILOT: "true", PILOT_OWNER_TELEGRAM_ID: "990001",
        PILOT_EXPIRES_AT: new Date(Date.now() + 60 * 60 * 1000).toISOString(), BOT_MODE: "webhook",
        QUEUE_MODE: "bullmq", SUPPLIER_ADAPTER_MODE: "http", ALLOW_DEV_INITDATA_BYPASS: "false",
        SUPPLIER_API_BASE_URL: "https://larastock.store/api/test-only", SUPPLIER_API_KEY: "synthetic-test-key"
      }); resetEnvCache();
      const { bot, calls } = createHarnessBot();
      await bot.handleUpdate({ update_id: 990002, message: {
        message_id: 1, date: 1, chat: { id: 990002, type: "private", first_name: "Outsider" },
        from: { id: 990002, is_bot: false, first_name: "Outsider" }, text: "/start",
        entities: [{ offset: 0, length: 6, type: "bot_command" }]
      } });
      expect(calls).toHaveLength(0);
      await bot.handleUpdate({ update_id: 990003, callback_query: {
        id: "pilot-outsider-callback", from: { id: 990002, is_bot: false, first_name: "Outsider" },
        chat_instance: "pilot-outsider", data: "products:1"
      } });
      expect(calls.at(-1)?.method).toBe("answerCallbackQuery");
      await bot.handleUpdate({ update_id: 990004, pre_checkout_query: {
        id: "pilot-outsider-query", from: { id: 990002, is_bot: false, first_name: "Outsider" },
        currency: "XTR", total_amount: 78, invoice_payload: "no-order"
      } });
      expect(calls.at(-1)).toMatchObject({ method: "answerPreCheckoutQuery", payload: { ok: false } });
      expect(await prisma.user.count({ where: { telegramId: "990002" } })).toBe(0);
      expect(await prisma.order.count()).toBe(0);
    } finally { process.env = previous; resetEnvCache(); }
  });

  it("hosted bot rejects outsiders before user creation and never approves payment", async () => {
    const previous = { ...process.env };
    const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
    const allowlistedUser = await upsertTelegramUser(prisma, { telegramId: "88001", username: "p07_tester" });
    await acceptFixtureTerms(prisma, allowlistedUser.id, "BOT");
    const preExistingOrder = await createCheckoutOrder(prisma, {
      userId: allowlistedUser.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "BOT"
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      Object.assign(process.env, {
        NODE_ENV: "production",
        TINDIOVAULT_MOCK_STAGING: "true",
        TINDIOVAULT_HOSTED_TEST: "true",
        STAGING_TESTER_TELEGRAM_IDS: "88001",
        BOT_MODE: "webhook",
        QUEUE_MODE: "bullmq",
        ENABLE_LIVE_PAYMENTS: "false",
        ENABLE_LIVE_SUPPLIER_PURCHASES: "false",
        ENABLE_TELEGRAM_LEDGER_READS: "false",
        SUPPLIER_ADAPTER_MODE: "mock",
        SUPPLIER_API_DOCS_VERIFIED: "false",
        SUPPLIER_LIVE_CONTRACT_CONFIRMED: "false",
        SUPPLIER_CATALOG_COMPLETE_CONFIRMED: "false",
        ALLOW_DEV_INITDATA_BYPASS: "false",
        ADMIN_TELEGRAM_CHAT_IDS: "",
        SUPPLIER_CONNECTION_CODE: "",
        SUPPLIER_API_KEY: "",
        SUPPLIER_API_BASE_URL: "",
        SUPPLIER_API_SECRET: "",
        DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:5432/tindiovault_staging",
        REDIS_URL: "redis://127.0.0.1:6379",
        NEXT_PUBLIC_APP_URL: "https://staging.example.invalid",
        NEXT_PUBLIC_MINIAPP_URL: "https://staging.example.invalid/miniapp",
        BOT_TOKEN: "7123456789:AAH_test_bot_token_for_grammy_harness",
        DELIVERY_ENCRYPTION_KEY: "a".repeat(64),
        ADMIN_SESSION_SECRET: "staging-session-secret-minimum-32-chars-value-1234",
        ADMIN_SEED_PASSWORD: "StagingFixturePassword!2026",
        TELEGRAM_WEBHOOK_SECRET: "staging-telegram-webhook-secret-value-1234",
        SUPPLIER_WEBHOOK_SECRET: "staging-supplier-webhook-secret-value-1234"
      });
      resetEnvCache();
      // createHarnessBot injects the isolated PGlite Prisma client; never connects to fixture DATABASE_URL.
      const { bot, calls } = createHarnessBot();
      const start = (id: number, chatType: "private" | "supergroup" = "private"): Update => ({
        update_id: id,
        message: {
          message_id: id,
          date: 1,
          chat: chatType === "private" ? { id, type: "private", first_name: "Test" } : { id: -100998, type: "supergroup", title: "Group" },
          from: { id, is_bot: false, first_name: "Test" },
          text: "/start",
          entities: [{ offset: 0, length: 6, type: "bot_command" }]
        }
      });

      // Outsider message creates no User or calls
      await bot.handleUpdate(start(88003));
      expect(calls).toHaveLength(0);
      expect(await prisma.user.findUnique({ where: { telegramId: "88003" } })).toBeNull();

      // Outsider callback answers alert only and creates zero users/carts/orders
      await bot.handleUpdate({
        update_id: 88002,
        callback_query: {
          id: "cb_outsider",
          from: { id: 88003, is_bot: false, first_name: "Outsider" },
          chat_instance: "chat_out",
          data: `buy:${product.id}:1`,
          message: { message_id: 1, date: 1, chat: { id: 88003, type: "private", first_name: "Outsider" }, text: "Hi" }
        }
      });
      expect(calls.at(-1)?.method).toBe("answerCallbackQuery");
      expect(calls.at(-1)?.payload.text).toBe("Private test store");
      expect(await prisma.user.findUnique({ where: { telegramId: "88003" } })).toBeNull();

      // Even allowlisted tester in non-private group receives no reply
      const countBeforeGroup = calls.length;
      await bot.handleUpdate(start(88001, "supergroup"));
      expect(calls.length).toBe(countBeforeGroup);

      // Allowlisted tester /start works in private chat
      await bot.handleUpdate(start(88001));
      expect(calls.slice(countBeforeGroup).some((c) => c.method === "sendMessage")).toBe(true);

      // Pre-checkout on existing order is denied and never stamped approved
      await bot.handleUpdate({
        update_id: 88004,
        pre_checkout_query: {
          id: "p07-deny",
          from: { id: 88001, is_bot: false, first_name: "Test" },
          currency: "XTR",
          total_amount: preExistingOrder.totalXtr,
          invoice_payload: preExistingOrder.invoicePayload
        }
      });
      expect(calls.at(-1)?.method).toBe("answerPreCheckoutQuery");
      expect(calls.at(-1)?.payload.ok).toBe(false);
      const afterPreCheckout = await prisma.order.findUniqueOrThrow({ where: { id: preExistingOrder.id } });
      expect(afterPreCheckout.preCheckoutQueryId).toBeNull();
      expect(afterPreCheckout.preCheckoutApprovedAt).toBeNull();

      // Unexpected successful_payment logs sanitized incident without recording payment or fulfillment
      await bot.handleUpdate({
        update_id: 88005,
        message: {
          message_id: 88005,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 88001, type: "private", first_name: "Test" },
          from: { id: 88001, is_bot: false, first_name: "Test" },
          successful_payment: {
            currency: "XTR",
            total_amount: preExistingOrder.totalXtr,
            invoice_payload: preExistingOrder.invoicePayload,
            telegram_payment_charge_id: "tg_p07_unexpected_charge",
            provider_payment_charge_id: "prov_p07_unexpected"
          }
        }
      });
      expect(errSpy).toHaveBeenCalledWith(
        "Unexpected successful payment received by hosted test bot; stop beta and investigate"
      );
      expect(errSpy.mock.calls.flat().join(" ")).not.toContain("tg_p07_unexpected_charge");
      expect(await prisma.paymentTransaction.count()).toBe(0);
      expect(await prisma.fulfillmentOutbox.count()).toBe(0);
      expect(await prisma.order.count()).toBe(1);
    } finally {
      errSpy.mockRestore();
      process.env = previous;
      resetEnvCache();
    }
  });
});
