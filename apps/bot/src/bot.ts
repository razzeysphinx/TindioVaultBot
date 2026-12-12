import { Bot, InlineKeyboard, type Context } from "grammy";
import {
  TermsError,
  abandonUnapprovedCheckout,
  acceptCurrentTerms,
  createCheckoutOrder,
  createSupportTicket,
  getAdminChatIds,
  getCurrentTermsState,
  getDecryptedDeliveryForCustomer,
  getEnv,
  getPendingCheckout,
  getPublicProduct,
  isHostedTester,
  isLivePaymentsEnabled,
  getCatalogGroup,
  getProductCatalogGroup,
  listPublicProductGroups,
  listPublicProducts,
  listUserOrders,
  redactString,
  requestOrderRefund,
  simulateDevPaymentForOrder,
  upsertTelegramUser,
  validatePreCheckout,
  verifyAndRecordSuccessfulPayment
} from "@tindiovault/core";
import { getPrisma, type PrismaClient, type TicketCategory } from "@tindiovault/db";
import { dispatchOrderFulfillment } from "@tindiovault/worker";
import { registerSupportOperatorCommands } from "./support-operator.js";

type PendingInputMode =
  | { kind: "search" }
  | { kind: "support"; category: TicketCategory }
  | { kind: "refund"; orderId: string };

const pendingInputByTelegramId = new Map<string, PendingInputMode>();

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isPrivateChat(ctx: Context): boolean {
  return ctx.chat?.type === "private";
}

function buildMainMenuKeyboard(): InlineKeyboard {
  const env = getEnv();
  const kb = new InlineKeyboard();
  if (env.NEXT_PUBLIC_MINIAPP_URL.startsWith("https://")) {
    kb.webApp("🛍 Open Store", env.NEXT_PUBLIC_MINIAPP_URL).row();
  }
  kb.text("📦 Products", "browse:groups:1").text("🧾 My Orders", "orders:1").row()
    .text("🛟 Support", "support:menu").text("📜 Terms", "terms:view");
  if (env.APP_UPDATES_URL || env.APP_COMMUNITY_URL) {
    kb.row();
    if (env.APP_UPDATES_URL) kb.url("📣 Stock Updates", env.APP_UPDATES_URL);
    if (env.APP_COMMUNITY_URL) kb.url("💬 Community", env.APP_COMMUNITY_URL);
  }
  return kb;
}

function buildWelcomeText(brand: string): string {
  return [
    `<b>Welcome to ${escapeHtml(brand)}.</b>`,
    "",
    "Browse digital products, check delivery options and track your purchases in Telegram.",
    "",
    "⚡ Instant delivery · 🤝 Manual delivery",
    "Pay with Telegram Stars when checkout is available.",
    "",
    "Choose where to go below."
  ].join("\n");
}

function safeSearchCallback(query: string, page: number): string | null {
  const data = `find:${page}:${query}`;
  return Buffer.byteLength(data, "utf8") <= 64 ? data : null;
}

function extractClickedCallbackExpectedXtr(ctx: Context): number | undefined {
  const data = ctx.callbackQuery?.data;
  const msg = ctx.callbackQuery?.message;
  if (!data || !msg || !("reply_markup" in msg) || !msg.reply_markup?.inline_keyboard) {
    return undefined;
  }
  for (const row of msg.reply_markup.inline_keyboard) {
    for (const btn of row) {
      if ("callback_data" in btn && btn.callback_data === data) {
        const m = btn.text.match(/(\d+)\s*XTR\)/i);
        if (m) {
          const parsed = Number(m[1]);
          return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
        }
      }
    }
  }
  return undefined;
}

async function editOrReply(
  ctx: Context,
  text: string,
  replyMarkup: InlineKeyboard,
  extra?: { protect_content?: boolean }
) {
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.editMessageText(text, {
        parse_mode: "HTML",
        reply_markup: replyMarkup
      });
      return;
    } catch {
      // Fallback to new message if message cannot be edited
    }
  }
  await ctx.reply(text, {
    parse_mode: "HTML",
    reply_markup: replyMarkup,
    ...(extra?.protect_content ? { protect_content: true } : {})
  });
}

async function notifyAdminChats(bot: Bot, htmlMessage: string): Promise<void> {
  const chatIds = getAdminChatIds(getEnv());
  for (const chatId of chatIds) {
    try {
      await bot.api.sendMessage(chatId, htmlMessage, { parse_mode: "HTML" });
    } catch (err) {
      console.error(
        "Failed sending admin Telegram alert:",
        redactString(err instanceof Error ? err.message : String(err))
      );
    }
  }
}

async function ensureCustomer(prisma: PrismaClient, ctx: Context) {
  const from = ctx.from;
  if (!from) return null;
  return upsertTelegramUser(prisma, {
    telegramId: String(from.id),
    username: from.username ?? null,
    firstName: from.first_name ?? null,
    lastName: from.last_name ?? null,
    languageCode: from.language_code ?? "en"
  });
}

async function renderCatalogPage(
  ctx: Context,
  prisma: PrismaClient,
  options: { categorySlug?: string; groupSlug?: string; inStockOnly?: boolean; sort?: "price_asc" | "price_desc"; search?: string; page: number }
) {
  if (!isPrivateChat(ctx)) return;
  if (ctx.from) pendingInputByTelegramId.delete(String(ctx.from.id));
  const search = options.search?.trim().slice(0, 200);
  const page = Number.isSafeInteger(options.page) && options.page > 0 ? Math.min(options.page, 10000) : 1;
  const res = await listPublicProducts(prisma, {
    categorySlug: options.categorySlug,
    groupSlug: options.groupSlug,
    inStockOnly: options.inStockOnly,
    sort: options.sort,
    search,
    page,
    pageSize: 6
  });
  const kb = new InlineKeyboard();
  const entries: string[] = [];
  res.items.forEach((item, index) => {
    const number = index + 1;
    const delivery = item.deliveryMode === "MANUAL" ? "Manual" : item.deliveryMode === "INSTANT" ? "Instant" : "Unconfirmed";
    const stock = !item.inStock ? "Out of stock" : item.stockUnlimited ? "Unlimited" : `${item.stock} left`;
    const titleChars = Array.from(item.title);
    const title = titleChars.length > 160 ? titleChars.slice(0, 159).join("") + "…" : item.title;
    entries.push(`<b>${number}. ${escapeHtml(title)}</b>\n⭐ ${item.sellingPriceXtr} · ${stock} · ${delivery}`);
    // Each numbered button still carries the immutable product ID, not a
    // position that could resolve to a different product after a refresh.
    kb.text(String(number), `prod:${item.id}:1`);
  });
  if (res.items.length) kb.row();
  const navPrefix = options.categorySlug ? `cat:slug:${options.categorySlug}` : "cat:all";
  const pageCallback = (n: number) => {
    if (options.groupSlug) return groupPageCallback(options.groupSlug, n, options.inStockOnly, options.sort);
    if (search) return safeSearchCallback(search, n);
    const data = `${navPrefix}:${n}`;
    return Buffer.byteLength(data, "utf8") <= 64 ? data : null;
  };
  const prev = res.page > 1 ? pageCallback(res.page - 1) : null;
  const next = res.page < res.totalPages ? pageCallback(res.page + 1) : null;
  if (prev) kb.text("‹ Previous", prev);
  if (next) kb.text("Next ›", next);
  if (prev || next) kb.row();
  if (options.groupSlug) {
    kb.text(options.inStockOnly ? "📦 Show all stock" : "✅ In stock only", groupPageCallback(options.groupSlug, 1, !options.inStockOnly, options.sort))
      .text(options.sort === "price_desc" ? "⭐ Price: low first" : "⭐ Price: high first", groupPageCallback(options.groupSlug, 1, options.inStockOnly, options.sort === "price_desc" ? "price_asc" : "price_desc")).row();
    kb.text("↻ Refresh", groupPageCallback(options.groupSlug, page, options.inStockOnly, options.sort)).row();
  }
  kb.text("🔍 Search", "search:prompt").text("🗂 Categories", "categories").row();
  if (search || options.categorySlug || options.groupSlug) kb.text("All Products", "cat:all:1").row();
  kb.text("🏠 Main Menu", "menu:home");
  const categoryName = options.categorySlug ? res.items[0]?.category.name : undefined;
  const group = options.groupSlug ? getCatalogGroup(options.groupSlug) : undefined;
  const heading = group ? `${group.icon} <b>${escapeHtml(group.name)}</b>` : search ? `<b>Results for “${escapeHtml(search)}”</b>`
    : categoryName ? `<b>${escapeHtml(categoryName)}</b>` : "<b>Browse products</b>";
  const paginationUnavailable = res.page < res.totalPages && !next;
  const body = [heading, "", res.items.length === 0
    ? "No products found. Try a different search or browse all products."
    : `${res.total} products · Page ${res.page} of ${res.totalPages}`,
    ...entries,
    res.items.length ? "Choose a product using its number below." : "",
    paginationUnavailable ? "Refine your search or use Open Store from the main menu (when available) to see more." : ""
  ].filter(Boolean).join("\n\n");
  await editOrReply(ctx, body, kb);
}

function groupPageCallback(slug: string, page: number, inStock = false, sort = "price_asc") {
  return `browse:g:${slug}:${page}:${inStock ? "s" : "a"}:${sort === "price_desc" ? "h" : "l"}`;
}

async function renderCatalogGroups(ctx: Context, prisma: PrismaClient, requestedPage: number) {
  if (!isPrivateChat(ctx)) return;
  if (ctx.from) pendingInputByTelegramId.delete(String(ctx.from.id));
  const groups = await listPublicProductGroups(prisma), pages = Math.max(1, Math.ceil(groups.length / 24));
  const page = Math.max(1, Math.min(pages, Number.isSafeInteger(requestedPage) ? requestedPage : 1));
  const kb = new InlineKeyboard(), visible = groups.slice((page - 1) * 24, page * 24);
  visible.forEach((group, index) => {
    kb.text(`${group.icon} ${group.name} (${group.productCount})`, groupPageCallback(group.slug, 1));
    if (index % 2 === 1 || index === visible.length - 1) kb.row();
  });
  if (page > 1) kb.text("‹ Previous", `browse:groups:${page - 1}`);
  if (page < pages) kb.text("Next ›", `browse:groups:${page + 1}`);
  if (pages > 1) kb.row();
  kb.text("↻ Refresh", `browse:groups:${page}`).text("🔍 Search", "search:prompt").row();
  kb.text("📦 All Products", "cat:all:1").text("🏠 Menu", "menu:home");
  await editOrReply(ctx, groups.length ? `🗂 <b>Product Categories</b>\n\nChoose a product family to see its variants. Counts show listed products, not stock units.\nPage ${page} of ${pages}` : "🗂 <b>Product Categories</b>\n\nNo products are currently listed. Refresh or contact /support.", kb);
}

async function renderProductDetail(
  ctx: Context,
  prisma: PrismaClient,
  productId: string,
  qty: number
) {
  const env = getEnv();
  const product = await getPublicProduct(prisma, productId);
  if (!product) {
    await editOrReply(
      ctx,
      "⚠️ Product is unavailable or lacks active resale authorization.",
      new InlineKeyboard().text("📦 Back to Products", "cat:all:1")
    );
    return;
  }

  const isLiveMode = env.SUPPLIER_ADAPTER_MODE === "http";
  const maxQty = isLiveMode ? 1 : 10;
  const availableCap = product.stockUnlimited ? maxQty : Math.min(maxQty, Math.max(1, product.stock));
  const clampedQty = isLiveMode ? 1 : Math.max(1, Math.min(availableCap, qty));
  const totalXtr = product.sellingPriceXtr * clampedQty;

  const kb = new InlineKeyboard();
  if (product.inStock) {
    if (!isLiveMode) {
      kb.text("➖", `prod:${product.id}:${Math.max(1, clampedQty - 1)}`)
        .text(`Qty: ${clampedQty}`, "noop")
        .text("➕", `prod:${product.id}:${Math.min(availableCap, clampedQty + 1)}`)
        .row();
    }
    kb.text(`⭐ Buy Now (${totalXtr} XTR)`, `buy:${product.id}:${clampedQty}`).row();
  } else {
    kb.text("⛔ Currently Out of Stock", "noop").row();
  }
  const group = getProductCatalogGroup(product.title);
  kb.text(`↩ ${group.name}`, groupPageCallback(group.slug, 1)).row();
  kb.text("📦 Categories", "browse:groups:1").text("🔍 Search", "search:prompt").row().text("🏠 Menu", "menu:home");

  const lines = [
    `<b>${escapeHtml(product.title)}</b>`,
    escapeHtml(product.category.name),
    "",
    escapeHtml(product.description),
    "",
    `<b>Price:</b> ⭐ ${product.sellingPriceXtr} XTR each`,
    `<b>Delivery:</b> ${
      product.deliveryMode === "MANUAL"
        ? "🤝 Manual — additional processing required; track in My Orders"
        : product.deliveryMode === "INSTANT"
          ? "⚡ Instant — after verified payment, subject to availability"
          : "Delivery details unavailable"
    }`,
    `<b>Stock:</b> ${
      product.inStock
        ? product.stockUnlimited
          ? "Unlimited"
          : `${product.stock} available`
        : "Out of stock"
    }`,
    product.warrantyTerms ? `<b>Warranty:</b> ${escapeHtml(product.warrantyTerms)}` : "",
    isLiveMode
      ? "<i>Note: Your Telegram @username is shared with the supplier strictly for order delivery.</i>"
      : ""
  ].filter(Boolean);

  await editOrReply(ctx, lines.join("\n"), kb);
}

async function renderDeliveredCredentials(
  ctx: Context,
  prisma: PrismaClient,
  orderId: string,
  userId: string
) {
  if (!isPrivateChat(ctx)) {
    await ctx.reply("For your security, open a private chat with the bot to view deliveries.");
    return;
  }

  const delivery = await getDecryptedDeliveryForCustomer(prisma, { orderId, userId });
  if (!delivery) {
    await ctx.reply("No digital delivery payload is available for this order yet.");
    return;
  }

  const lines = [
    `🔐 <b>Digital Delivery — ${escapeHtml(delivery.orderNumber)}</b>`,
    escapeHtml(delivery.deliverySummary),
    ""
  ];
  for (const item of delivery.payload.items) {
    lines.push(`• <b>${escapeHtml(item.title)}</b>`);
    lines.push(`<pre>${escapeHtml(JSON.stringify(item.delivery, null, 2))}</pre>`);
  }

  await ctx.reply(lines.join("\n"), {
    parse_mode: "HTML",
    protect_content: true,
    reply_markup: new InlineKeyboard().text("🧾 My Orders", "orders:1")
  });
}

export function createTelegramBot(options?: {
  token?: string;
  prisma?: PrismaClient;
}): Bot {
  const env = getEnv();
  const prisma = options?.prisma ?? getPrisma();
  const bot = new Bot(options?.token ?? env.BOT_TOKEN);

  bot.catch((err) => {
    console.error(
      "grammY bot error:",
      redactString(err.error instanceof Error ? err.error.message : String(err.error))
    );
  });

  bot.use(async (ctx, next) => {
    if (env.TINDIOVAULT_OWNER_PILOT) {
      // Record real payment updates even after expiry; core verification holds
      // out-of-scope money for review and never creates another supplier order.
      if (ctx.message?.successful_payment && isPrivateChat(ctx)) return next();
      if (!ctx.from || ctx.from.is_bot || !isHostedTester(String(ctx.from.id), env) || (!ctx.preCheckoutQuery && !isPrivateChat(ctx))) {
        if (ctx.preCheckoutQuery) await ctx.answerPreCheckoutQuery(false, { error_message: "Private owner pilot" });
        else if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: "Private owner pilot", show_alert: true });
        return;
      }
    }
    if (!env.TINDIOVAULT_HOSTED_TEST) return next();
    if (ctx.preCheckoutQuery) {
      await ctx.answerPreCheckoutQuery(false, {
        error_message: "Payments are disabled in this test store."
      });
      return;
    }
    if (ctx.message?.successful_payment) {
      // No invoices are issued in this dedicated beta. An unexpected payment is an incident,
      // not authority to create a mock purchase or automatically refund. Alert owner out of band.
      console.error(
        "Unexpected successful payment received by hosted test bot; stop beta and investigate"
      );
      return;
    }
    if (
      !ctx.from ||
      ctx.from.is_bot ||
      !isPrivateChat(ctx) ||
      !isHostedTester(String(ctx.from.id), env)
    ) {
      if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery({ text: "Private test store", show_alert: true });
      }
      // Do not create users, carts or orders, or send catalog data for unauthorized updates.
      return;
    }
    await next();
  });

  // Admin-only commands (private chat + allowlisted Telegram admin IDs)
  registerSupportOperatorCommands(bot, prisma);
  bot.command("sync", async (ctx) => {
    if (!isPrivateChat(ctx) || !getAdminChatIds(env).includes(String(ctx.from?.id ?? ""))) {
      await ctx.reply("Not authorized.");
      return;
    }
    if (env.QUEUE_MODE !== "bullmq") {
      await ctx.reply("Sync worker not configured.");
      return;
    }
    const { getSupplierSyncQueue } = await import("@tindiovault/worker");
    await getSupplierSyncQueue().add("catalog-sync", { type: "catalog-sync" });
    await ctx.reply("Catalog refresh queued. Check the admin dashboard for results.");
  });

  bot.command("supplierbalance", async (ctx) => {
    if (!isPrivateChat(ctx) || !getAdminChatIds(env).includes(String(ctx.from?.id ?? ""))) {
      await ctx.reply("Not authorized.");
      return;
    }
    const latestSync = await prisma.supplierSyncLog.findFirst({
      where: { status: "SUCCEEDED" },
      orderBy: { finishedAt: "desc" }
    });
    const balanceText =
      latestSync?.supplierBalanceUsd !== null && latestSync?.supplierBalanceUsd !== undefined
        ? `$${Number(latestSync.supplierBalanceUsd).toFixed(2)} USD`
        : "Not yet recorded";
    await ctx.reply(`Last recorded supplier balance: ${balanceText}`);
  });

  // 1. /start & Main Menu
  bot.command("start", async (ctx) => {
    if (!isPrivateChat(ctx)) {
      await ctx.reply("Please message me in a private chat to browse and purchase.");
      return;
    }
    const user = await ensureCustomer(prisma, ctx);
    const settings = await prisma.businessSetting.findUnique({ where: { id: "default" } });
    const brand = settings?.brandName ?? env.APP_BRAND_NAME;

    if (user?.isBlocked) {
      await ctx.reply("Your account is currently suspended. Contact /support for assistance.");
      return;
    }

    if (ctx.from) pendingInputByTelegramId.delete(String(ctx.from.id));
    const productLink = /^product_([A-Za-z0-9_-]{1,40})$/.exec(ctx.match);
    if (productLink) { await renderProductDetail(ctx, prisma, productLink[1]!, 1); return; }
    const text = buildWelcomeText(brand);

    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: buildMainMenuKeyboard()
    });
  });

  bot.callbackQuery("menu:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    if (ctx.from) pendingInputByTelegramId.delete(String(ctx.from.id));
    const settings = await prisma.businessSetting.findUnique({ where: { id: "default" } });
    const brand = settings?.brandName ?? env.APP_BRAND_NAME;
    await editOrReply(
      ctx,
      buildWelcomeText(brand),
      buildMainMenuKeyboard()
    );
  });

  bot.callbackQuery("noop", async (ctx) => {
    await ctx.answerCallbackQuery();
  });

  // 2. Categories & Catalog
  bot.callbackQuery("categories", async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderCatalogGroups(ctx, prisma, 1);
  });

  bot.callbackQuery(/^browse:groups:(\d+)$/, async ctx => {
    await ctx.answerCallbackQuery(); await renderCatalogGroups(ctx, prisma, Number(ctx.match[1]));
  });
  bot.callbackQuery(/^browse:g:([a-z0-9-]{1,24}):(\d+):(a|s):(l|h)$/, async ctx => {
    await ctx.answerCallbackQuery();
    await renderCatalogPage(ctx, prisma, { groupSlug: ctx.match[1], page: Number(ctx.match[2]), inStockOnly: ctx.match[3] === "s", sort: ctx.match[4] === "h" ? "price_desc" : "price_asc" });
  });
  bot.command("products", async ctx => { await renderCatalogGroups(ctx, prisma, 1); });

  bot.callbackQuery(/^cat:all:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const page = Number(ctx.match[1] ?? "1");
    await renderCatalogPage(ctx, prisma, { page });
  });

  bot.callbackQuery(/^cat:slug:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const categorySlug = ctx.match[1]!;
    const page = Number(ctx.match[2] ?? "1");
    await renderCatalogPage(ctx, prisma, { categorySlug, page });
  });

  // 3. Search
  bot.callbackQuery(/^find:(\d+):([\s\S]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    await renderCatalogPage(ctx, prisma, { page: Number(ctx.match[1]), search: ctx.match[2] });
  });

  bot.command("cancel", async (ctx) => {
    if (!isPrivateChat(ctx)) return;
    if (ctx.from) pendingInputByTelegramId.delete(String(ctx.from.id));
    await ctx.reply("Current input cancelled. Your existing orders are unchanged.", { reply_markup: buildMainMenuKeyboard() });
  });

  bot.callbackQuery("search:prompt", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) {
      await ctx.reply("Please use private chat to search products.");
      return;
    }
    if (ctx.from) {
      pendingInputByTelegramId.set(String(ctx.from.id), { kind: "search" });
    }
    await ctx.reply("🔍 Send a product name or keyword. Use /cancel to return to the menu.");
  });

  bot.command("search", async (ctx) => {
    if (!isPrivateChat(ctx)) return;
    const query = ctx.match?.trim();
    if (!query) {
      if (ctx.from) pendingInputByTelegramId.set(String(ctx.from.id), { kind: "search" });
      await ctx.reply("🔍 Send a product name or keyword. Use /cancel to return to the menu.");
      return;
    }
    await renderCatalogPage(ctx, prisma, { search: query, page: 1 });
  });

  // 4. Product Details & Checkout
  bot.callbackQuery(/^prod:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    await renderProductDetail(ctx, prisma, ctx.match[1]!, Number(ctx.match[2]!));
  });

  bot.callbackQuery(/^buy:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) {
      await ctx.reply("Purchases are only allowed in a private chat with the bot.");
      return;
    }
    const user = await ensureCustomer(prisma, ctx);
    if (!user) return;

    const productId = ctx.match[1]!;
    const qty = Number(ctx.match[2]!);

    const terms = await getCurrentTermsState(prisma, user.id);
    if (!terms.acceptance) {
      await showTerms(ctx);
      return;
    }

    await startBotCheckout(ctx, prisma, user.id, productId, qty, extractClickedCallbackExpectedXtr(ctx));
  });

  bot.callbackQuery(/^terms:accept_buy:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    await showTerms(ctx);
  });

  bot.callbackQuery(/^devpay:([^:]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    const user = await ensureCustomer(prisma, ctx);
    if (!user) return;

    try {
      const paymentRes = await simulateDevPaymentForOrder(prisma, {
        orderId: ctx.match[1]!,
        telegramId: user.telegramId,
        dispatchFulfillment: (orderId) => dispatchOrderFulfillment(orderId, prisma)
      });

      const order = await prisma.order.findUnique({
        where: { id: paymentRes.orderId },
        include: { delivery: true }
      });

      if (order?.status === "FULFILLED" && order.delivery) {
        await ctx.reply(
          `✅ <b>Test Payment Verified & Order Fulfilled!</b>\nOrder: <code>${escapeHtml(order.orderNumber)}</code>`,
          { parse_mode: "HTML" }
        );
        await renderDeliveredCredentials(ctx, prisma, order.id, user.id);
      } else {
        await ctx.reply(
          `ℹ️ <b>Order Status:</b> <code>${escapeHtml(order?.status ?? "QUEUED")}</code>\nOrder: <code>${escapeHtml(paymentRes.orderNumber)}</code>\n${order?.failureReason ? escapeHtml(order.failureReason) : ""}`,
          {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard().text("🧾 Track Order", `order:${paymentRes.orderId}`)
          }
        );
      }
    } catch (err) {
      await ctx.reply(
        `⚠️ Test payment blocked: ${escapeHtml(err instanceof Error ? err.message : "Error")}`,
        { parse_mode: "HTML" }
      );
    }
  });

  // 5. Telegram Stars (XTR) Pre-Checkout & Successful Payment
  bot.on("pre_checkout_query", async (ctx) => {
    const q = ctx.preCheckoutQuery;
    let validation: Awaited<ReturnType<typeof validatePreCheckout>>;
    try {
      validation = await validatePreCheckout(prisma, {
        telegramId: String(q.from.id),
        invoicePayload: q.invoice_payload,
        totalAmountXtr: q.total_amount,
        currency: q.currency,
        preCheckoutQueryId: q.id
      });
    } catch (err) {
      console.error(
        "Pre-checkout validation error:",
        redactString(err instanceof Error ? err.message : String(err))
      );
      await ctx.answerPreCheckoutQuery(false, {
        error_message: "Unable to validate checkout right now. Please try again later."
      });
      return;
    }

    if (!validation.ok) {
      await ctx.answerPreCheckoutQuery(false, {
        error_message: validation.reason ?? "Checkout validation failed"
      });
      return;
    }

    await ctx.answerPreCheckoutQuery(true);
  });

  bot.on("message:successful_payment", async (ctx) => {
    if (!isPrivateChat(ctx) || !ctx.from) return;
    const sp = ctx.message.successful_payment;
    const telegramId = String(ctx.from.id);

    const paymentRes = await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId,
      invoicePayload: sp.invoice_payload,
      totalAmountXtr: sp.total_amount,
      currency: sp.currency,
      telegramPaymentChargeId: sp.telegram_payment_charge_id,
      providerPaymentChargeId: sp.provider_payment_charge_id,
      rawPayload: sp,
      dispatchFulfillment: (orderId) => dispatchOrderFulfillment(orderId, prisma)
    });

    const order = await prisma.order.findUnique({
      where: { id: paymentRes.orderId },
      include: {
        user: { select: { id: true, telegramId: true, isBlocked: true } },
        delivery: true
      }
    });

    await notifyAdminChats(
      bot,
      `💳 <b>Stars Payment ${paymentRes.duplicateChargeFlagged ? "Duplicate Review" : "Verified"}</b>\nOrder: <code>${escapeHtml(paymentRes.orderNumber)}</code>\nAmount: ⭐ ${sp.total_amount} XTR\nStatus: <code>${escapeHtml(order?.status ?? "QUEUED")}</code>`
    );

    if (paymentRes.duplicateChargeFlagged) {
      await ctx.reply(
        `ℹ️ <b>Payment Review Needed</b>\nOrder: <code>${escapeHtml(paymentRes.orderNumber)}</code>\nA payment event for this order is queued for operator review. No duplicate fulfillment was created; contact /support if you need help.`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().text("🧾 View Order", `order:${paymentRes.orderId}`)
        }
      );
      return;
    }

    if (!order || order.user.telegramId !== telegramId) {
      return;
    }

    if (order.requiresManualReview || order.status === "PAID_VERIFIED" || order.user.isBlocked) {
      await ctx.reply(
        `✅ <b>Payment Recorded — Under Review</b>\nOrder: <code>${escapeHtml(order.orderNumber)}</code>\nPaid: ⭐ ${sp.total_amount} XTR\nYour payment was recorded and held for operator review. Do not pay again; contact /support if needed.`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().text("🧾 View Order", `order:${order.id}`)
        }
      );
      return;
    }

    if (order.status === "FULFILLED" && order.delivery) {
      await ctx.reply(
        `✅ <b>Payment Verified & Delivered</b>\nOrder: <code>${escapeHtml(order.orderNumber)}</code>\nPaid: ⭐ ${sp.total_amount} XTR`,
        { parse_mode: "HTML" }
      );
      await renderDeliveredCredentials(ctx, prisma, order.id, order.userId);
    } else if (order.status === "SUPPLIER_PROCESSING") {
      await ctx.reply(
        `⏳ <b>Payment Verified — Manual Processing</b>\nOrder: <code>${escapeHtml(order.orderNumber)}</code>\nYour order is queued with our supplier. You will be notified here when delivery is ready.`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().text("🧾 View Order", `order:${paymentRes.orderId}`)
        }
      );
    } else {
      await ctx.reply(
        `✅ <b>Payment Verified</b>\nOrder: <code>${escapeHtml(paymentRes.orderNumber)}</code>\nCurrent status: <code>${escapeHtml(order.status)}</code>`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().text("🧾 View Order", `order:${paymentRes.orderId}`)
        }
      );
    }
  });

  // 6. Order History, Tracking, Delivery Reveal & Refund Request
  bot.callbackQuery(/^orders:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) {
      await ctx.reply("Please open a private chat to view your order history.");
      return;
    }
    const user = await ensureCustomer(prisma, ctx);
    if (!user) return;

    const orders = await listUserOrders(prisma, user.id, 8);
    const kb = new InlineKeyboard();
    for (const o of orders) {
      kb.text(`${o.orderNumber} · ⭐${o.totalXtr} · ${o.status}`, `order:${o.id}`).row();
    }
    kb.text("📦 Products", "cat:all:1").text("🏠 Menu", "menu:home");

    const text =
      orders.length === 0
        ? "🧾 <b>Your Orders</b>\n\nYou have not placed any orders yet."
        : "🧾 <b>Your Recent Orders</b>\nSelect an order to track status or reveal delivery:";

    await editOrReply(ctx, text, kb);
  });

  bot.callbackQuery(/^order:([^:]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    const user = await ensureCustomer(prisma, ctx);
    if (!user) return;

    const order = await prisma.order.findFirst({
      where: { id: ctx.match[1]!, userId: user.id },
      include: { items: true, delivery: true, refundRequests: true }
    });

    if (!order) {
      await editOrReply(ctx, "Order not found.", new InlineKeyboard().text("🧾 Orders", "orders:1"));
      return;
    }

    const nowMs = Date.now();
    const isUnapprovedAwaiting =
      order.status === "AWAITING_PAYMENT" &&
      !order.preCheckoutApprovedAt &&
      (!order.expiresAt || order.expiresAt.getTime() > nowMs);
    const isApprovedWaiting =
      order.status === "AWAITING_PAYMENT" && Boolean(order.preCheckoutApprovedAt);
    const pendingInfo = isUnapprovedAwaiting ? await getPendingCheckout(prisma, user.id) : null;
    const isOutdatedUnapproved = Boolean(
      isUnapprovedAwaiting && pendingInfo?.id === order.id && pendingInfo.termsOutdated
    );

    const kb = new InlineKeyboard();
    if (isUnapprovedAwaiting) {
      if (order.items.length === 1 && !isOutdatedUnapproved) {
        const first = order.items[0]!;
        const resumeCb = `buy:${first.productId}:${first.quantity}`;
        if (Buffer.byteLength(resumeCb, "utf8") <= 64) {
          kb.text(`💳 Resume Checkout (⭐${order.totalXtr} XTR)`, resumeCb).row();
        }
      }
      const abandonCb = `checkout_abandon:${order.id}`;
      if (Buffer.byteLength(abandonCb, "utf8") <= 64) {
        kb.text("🗑 Abandon unpaid invoice", abandonCb).row();
      }
    }
    if (order.status === "FULFILLED" && order.delivery) {
      kb.text("🔐 Reveal Delivery Credentials", `deliver:${order.id}`).row();
    }
    if (
      ["FULFILLED", "FAILED", "UNCERTAIN", "PAID_VERIFIED", "SUPPLIER_PROCESSING"].includes(
        order.status
      ) &&
      order.refundRequests.length === 0
    ) {
      kb.text("💸 Request Refund", `refund:ask:${order.id}`).row();
    }
    kb.text("🧾 Back to Orders", "orders:1").text("🏠 Menu", "menu:home");

    const itemsList = order.items
      .map((i) => `• ${escapeHtml(i.productTitleSnapshot)} × ${i.quantity} (⭐${i.lineTotalXtr})`)
      .join("\n");

    const text = [
      `🧾 <b>Order ${escapeHtml(order.orderNumber)}</b>`,
      `<b>Status:</b> <code>${escapeHtml(order.status)}</code>`,
      `<b>Total:</b> ⭐ ${order.totalXtr} XTR`,
      `<b>Created:</b> ${order.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
      isApprovedWaiting
        ? "\n⏳ <b>Payment approval is awaiting confirmation. Do not pay again.</b>"
        : isOutdatedUnapproved
          ? "\n⚠️ <b>Terms changed since this invoice was created. Abandon the unpaid invoice, review the current Terms, and start a fresh purchase.</b>"
          : isUnapprovedAwaiting && order.items.length > 1
            ? "\nℹ️ Open the Mini App to resume this multi-item checkout, or abandon the unpaid invoice below."
            : "",
      "",
      itemsList,
      order.failureReason ? `\n<b>Note:</b> ${escapeHtml(redactString(order.failureReason))}` : ""
    ]
      .filter(Boolean)
      .join("\n");

    await editOrReply(ctx, text, kb);
  });

  bot.callbackQuery(/^checkout_abandon:([^:]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    const user = await ensureCustomer(prisma, ctx);
    if (!user) return;
    const result = await abandonUnapprovedCheckout(prisma, user.id, ctx.match[1]!);
    await editOrReply(
      ctx,
      result === "ABANDONED"
        ? "Unpaid invoice abandoned. No refund or payment was claimed."
        : "This invoice cannot be abandoned. Check My Orders or contact support.",
      new InlineKeyboard().text("🧾 My Orders", "orders:1").text("📦 Products", "cat:all:1")
    );
  });

  bot.callbackQuery(/^deliver:([^:]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) {
      await ctx.reply("Open a private chat with the bot to reveal your delivery.");
      return;
    }
    const user = await ensureCustomer(prisma, ctx);
    if (!user) return;
    await renderDeliveredCredentials(ctx, prisma, ctx.match[1]!, user.id);
  });

  bot.callbackQuery(/^refund:ask:([^:]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    if (ctx.from) {
      pendingInputByTelegramId.set(String(ctx.from.id), {
        kind: "refund",
        orderId: ctx.match[1]!
      });
    }
    await ctx.reply("💸 Please reply with the reason for your refund request:");
  });

  // 7. Support, /paysupport & Terms (Always accessible even if live checkout is paused)
  bot.callbackQuery("support:menu", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    const kb = new InlineKeyboard()
      .text("💳 Payment Issue", "support:cat:PAYMENT")
      .text("🔐 Delivery Issue", "support:cat:DELIVERY")
      .row()
      .text("💸 Refund Question", "support:cat:REFUND")
      .text("💬 General Support", "support:cat:GENERAL")
      .row()
      .text("🏠 Menu", "menu:home");

    await editOrReply(
      ctx,
      `🛟 <b>TindioVault Support Center</b>\nSupport handle: ${escapeHtml(env.APP_SUPPORT_HANDLE)}\nSelect a topic to open a support ticket:`,
      kb
    );
  });

  bot.callbackQuery(/^support:cat:(GENERAL|PAYMENT|DELIVERY|REFUND)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    const category = ctx.match[1] as TicketCategory;
    if (ctx.from) {
      pendingInputByTelegramId.set(String(ctx.from.id), { kind: "support", category });
    }
    await ctx.reply(
      `📝 Describe your ${category.toLowerCase()} issue and send it as your next message:`
    );
  });

  bot.command("support", async (ctx) => {
    if (!isPrivateChat(ctx)) return;
    if (ctx.from) {
      pendingInputByTelegramId.set(String(ctx.from.id), {
        kind: "support",
        category: "GENERAL"
      });
    }
    await ctx.reply(
      `🛟 TindioVault Support (${escapeHtml(env.APP_SUPPORT_HANDLE)})\nReply with your question to create a support ticket.`,
      { parse_mode: "HTML" }
    );
  });

  bot.command("paysupport", async (ctx) => {
    if (!isPrivateChat(ctx)) return;
    const user = await ensureCustomer(prisma, ctx);
    const settings = await prisma.businessSetting.findUnique({ where: { id: "default" } });
    const supportHandle = settings?.supportHandle ?? env.APP_SUPPORT_HANDLE;

    const kb = new InlineKeyboard()
      .text("💳 Open Payment Ticket", "support:cat:PAYMENT")
      .text("🧾 My Orders", "orders:1")
      .row()
      .text("🏠 Main Menu", "menu:home");

    const text = [
      `💳 <b>Telegram Stars Payment Support</b>`,
      "",
      `All digital goods are billed in Telegram Stars (XTR).`,
      `• If your order failed or cannot be fulfilled, you can request a full XTR refund from <b>My Orders</b> or open a payment ticket below.`,
      `• Direct support: ${escapeHtml(supportHandle)}`,
      user ? `• Your Telegram ID: <code>${escapeHtml(user.telegramId)}</code>` : ""
    ]
      .filter(Boolean)
      .join("\n");

    await ctx.reply(text, { parse_mode: "HTML", reply_markup: kb });
  });

  async function showTerms(ctx: Context) {
    if (!isPrivateChat(ctx)) return;
    const user = await ensureCustomer(prisma, ctx);
    if (!user) return;
    const { revision } = await getCurrentTermsState(prisma, user.id);
    const points = Array.from(revision.text);
    const chunks: string[] = [];
    for (let i = 0; i < points.length; i += 1500) {
      chunks.push(points.slice(i, i + 1500).join(""));
    }
    for (const [i, chunk] of chunks.entries()) {
      await ctx.reply(`Terms & Conditions — ${i + 1}/${chunks.length}\n${chunk}`);
    }
    await ctx.reply(
      `Accept version ${revision.version}? Return to Products to review price and purchase after accepting.`,
      {
        reply_markup: new InlineKeyboard()
          .text("Accept displayed Terms", `terms:accept:${revision.id}`)
          .row()
          .text("Menu", "menu:home")
      }
    );
  }

  bot.command("terms", async (ctx) => {
    if (!isPrivateChat(ctx)) return;
    await showTerms(ctx);
  });
  bot.callbackQuery("terms:view", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    await showTerms(ctx);
  });

  bot.callbackQuery("terms:accept", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (isPrivateChat(ctx)) await showTerms(ctx);
  });

  bot.callbackQuery(/^terms:accept:([A-Za-z0-9_-]{1,48})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isPrivateChat(ctx)) return;
    const user = await ensureCustomer(prisma, ctx);
    if (!user) return;
    try {
      await acceptCurrentTerms(prisma, { userId: user.id, revisionId: ctx.match[1]!, source: "BOT" });
      await editOrReply(
        ctx,
        "Terms accepted. Review your product and current price before buying.",
        buildMainMenuKeyboard()
      );
    } catch (err) {
      if (!(err instanceof TermsError)) throw err;
      await ctx.reply(err.message);
      await showTerms(ctx);
    }
  });

  // 8. Conversational text input (Search / Support / Refund reason)
  bot.on("message:text", async (ctx) => {
    if (!isPrivateChat(ctx)) return;
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return;
    const fromId = ctx.from ? String(ctx.from.id) : null;
    if (!fromId) return;

    const mode = pendingInputByTelegramId.get(fromId);
    if (!mode) {
      await ctx.reply("Use the menu below to browse products, track orders, or contact support:", {
        reply_markup: buildMainMenuKeyboard()
      });
      return;
    }

    pendingInputByTelegramId.delete(fromId);
    const user = await ensureCustomer(prisma, ctx);
    if (!user) return;

    if (mode.kind === "search") {
      await renderCatalogPage(ctx, prisma, { search: text, page: 1 });
      return;
    }

    if (mode.kind === "support") {
      const ticket = await createSupportTicket(prisma, {
        userId: user.id,
        category: mode.category,
        subject: text.slice(0, 80),
        message: text
      });
      // Operator notification is durable and shared with Mini App tickets.
      await ctx.reply(
        `✅ Support ticket <code>${escapeHtml(ticket.ticketNumber)}</code> opened. Our team will respond shortly.`,
        { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
      );
      return;
    }

    if (mode.kind === "refund") {
      try {
        const req = await requestOrderRefund(prisma, {
          orderId: mode.orderId,
          userId: user.id,
          reason: text
        });
        await notifyAdminChats(
          bot,
          `💸 <b>New Refund Request</b>\nOrder ID: <code>${escapeHtml(mode.orderId)}</code>\nAmount: ⭐ ${req.requestedXtr} XTR`
        );
        await ctx.reply(
          `✅ Refund request submitted (⭐ ${req.requestedXtr} XTR). An operator will review it shortly.`,
          { reply_markup: buildMainMenuKeyboard() }
        );
      } catch (err) {
        await ctx.reply(
          `⚠️ Could not submit refund: ${escapeHtml(err instanceof Error ? err.message : "Error")}`
        );
      }
    }
  });

  async function startBotCheckout(
    ctx: Context,
    db: PrismaClient,
    userId: string,
    productId: string,
    quantity: number,
    expectedTotalXtr?: number
  ) {
    const runtimeEnv = getEnv();
    try {
      const rawCallbackId = ctx.callbackQuery?.id;
      const idempotencyKey = rawCallbackId ? `bot-${rawCallbackId}`.slice(0, 120) : undefined;
      const order = await createCheckoutOrder(db, {
        userId,
        items: [{ productId, quantity }],
        source: "BOT",
        idempotencyKey,
        expectedTotalXtr
      });
      if (
        order.status !== "AWAITING_PAYMENT" ||
        order.preCheckoutApprovedAt ||
        !order.expiresAt ||
        order.expiresAt.getTime() <= Date.now()
      ) {
        await editOrReply(
          ctx,
          "This order cannot be paid again. Check your order status or contact support.",
          new InlineKeyboard().text("View order", `order:${order.id}`)
        );
        return;
      }
      const livePayments = await isLivePaymentsEnabled(db);

      if (!livePayments) {
        const kb = new InlineKeyboard();
        if (
          runtimeEnv.NODE_ENV !== "production" &&
          runtimeEnv.SUPPLIER_ADAPTER_MODE === "mock" &&
          !runtimeEnv.ENABLE_LIVE_SUPPLIER_PURCHASES
        ) {
          kb.text("🧪 [Dev] Simulate Verified XTR Payment", `devpay:${order.id}`).row();
        }
        kb.text("🏠 Main Menu", "menu:home");
        await editOrReply(
          ctx,
          [
            `🧾 <b>Order Created: ${escapeHtml(order.orderNumber)}</b>`,
            `Amount: ⭐ ${order.totalXtr} XTR`,
            "",
            "⚠️ <b>Live Telegram Stars payments are currently disabled</b> pending integration sign-off and operator activation."
          ].join("\n"),
          kb
        );
        return;
      }

      const title = order.items[0]?.productTitleSnapshot ?? "TindioVault Digital Order";
      await ctx.replyWithInvoice(
        title.slice(0, 32),
        `Order ${order.orderNumber} (${quantity}x digital product)`,
        order.invoicePayload,
        "XTR",
        [{ label: "TindioVault Order", amount: order.totalXtr }],
        { provider_token: "" }
      );
    } catch (err) {
      const kb = err instanceof TermsError
        ? new InlineKeyboard().text("📜 Terms & Conditions", "terms:view").text("🧾 My Orders", "orders:1")
        : new InlineKeyboard().text("🧾 My Orders", "orders:1").text("📦 Products", "cat:all:1");
      await editOrReply(
        ctx,
        `⚠️ Checkout failed: ${escapeHtml(redactString(err instanceof Error ? err.message : "Unable to start checkout"))}`,
        kb
      );
    }
  }

  return bot;
}
