import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPrismaClient, disconnectPrisma, seedDatabase, startEmbeddedPostgres } from "@tindiovault/db";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { requireMiniAppUser } from "@/lib/server-auth";
import {
  OWNER_PILOT_PRODUCT_ID, MockStockLaraAdapter, createCheckoutOrder, processOrderFulfillment,
  resetEnvCache, upsertTelegramUser, validatePreCheckout, verifyAndRecordSuccessfulPayment,
  listPublicProducts, setCartItemQuantity, getDecryptedDeliveryForCustomer
} from "@tindiovault/core";
import { acceptFixtureTerms } from "../helpers/accept-terms-db.js";

describe("owner pilot durable sale boundary", () => {
  let pg: Awaited<ReturnType<typeof startEmbeddedPostgres>>;
  let db: ReturnType<typeof createPrismaClient>;
  let userId: string;
  let productId: string;
  beforeEach(async () => {
    pg = await startEmbeddedPostgres(); await pg.applyMigrations();
    db = createPrismaClient(pg.databaseUrl); await seedDatabase(db);
    const user = await upsertTelegramUser(db, { telegramId: "990001", username: "pilot_owner" });
    userId = user.id; await acceptFixtureTerms(db, userId);
    const product = await db.product.findFirstOrThrow({ where: { isActive: true, resaleAuthorized: true } });
    productId = product.id;
    await db.product.update({ where: { id: productId }, data: {
      supplierProductId: "ext_6b0980804dc57b73dee1f18b", supplierSource: "http", supplierCurrency: "USD",
      deliveryMode: "INSTANT", sellingPriceXtr: 78, supplierCostDecimal: 0.75,
      supplierStock: 5, supplierStockUnlimited: false
    } });
    await db.businessSetting.update({ where: { id: "default" }, data: { livePaymentsEnabled: true, liveSupplierPurchasesEnabled: true } });
    await db.supplierSyncLog.create({ data: { adapterMode: "http", status: "SUCCEEDED", startedAt: new Date(), finishedAt: new Date(), supplierBalanceUsd: 10 } });
    await db.workerHeartbeat.upsert({ where: { id: "worker-primary" }, create: { id: "worker-primary", service: "worker", lastSeenAt: new Date() }, update: { lastSeenAt: new Date() } });
    for (const [key, value] of Object.entries({
      DATABASE_URL: pg.databaseUrl,
      TINDIOVAULT_OWNER_PILOT: "true", PILOT_OWNER_TELEGRAM_ID: "990001", PILOT_EXPIRES_AT: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      TINDIOVAULT_HOSTED_TEST: "false", TINDIOVAULT_MOCK_STAGING: "false", BOT_MODE: "webhook", QUEUE_MODE: "bullmq",
      SUPPLIER_ADAPTER_MODE: "http", SUPPLIER_API_BASE_URL: "https://larastock.store/api/test-only", SUPPLIER_API_KEY: "synthetic-test-key",
      SUPPLIER_CONNECTION_CODE: "", SUPPLIER_CURRENCY: "USD", SUPPLIER_BALANCE_JSON_PATH: "balance",
      SUPPLIER_API_DOCS_VERIFIED: "true", SUPPLIER_LIVE_CONTRACT_CONFIRMED: "true", SUPPLIER_CATALOG_COMPLETE_CONFIRMED: "true",
      ENABLE_LIVE_PAYMENTS: "true", ENABLE_LIVE_SUPPLIER_PURCHASES: "true", ALLOW_DEV_INITDATA_BYPASS: "false"
    })) vi.stubEnv(key, value);
    resetEnvCache();
  });
  afterEach(async () => { vi.unstubAllEnvs(); resetEnvCache(); await disconnectPrisma(); await db?.$disconnect(); await pg?.stop(); });
  const checkout = () => createCheckoutOrder(db, { userId, items: [{ productId, quantity: 1 }], source: "MINIAPP", expectedTotalXtr: 78 });
  const approve = (invoicePayload: string, query = "pilot-query") => validatePreCheckout(db, { telegramId: "990001", invoicePayload, totalAmountXtr: 78, currency: "XTR", preCheckoutQueryId: query });

  it("blocks outsiders before core upsert and rejects wrong product or price", async () => {
    await expect(upsertTelegramUser(db, { telegramId: "990002" })).rejects.toThrow();
    expect(await db.user.count({ where: { telegramId: "990002" } })).toBe(0);
    await db.product.update({ where: { id: productId }, data: { sellingPriceXtr: 79 } });
    await expect(checkout()).rejects.toThrow();
    await db.product.update({ where: { id: productId }, data: { sellingPriceXtr: 78, supplierProductId: "other-product" } });
    await expect(checkout()).rejects.toThrow();
    expect(await db.order.count()).toBe(0);
  });
  it("persists one grant, permits the same query replay, and blocks another checkout after cache reset", async () => {
    const order = await checkout();
    expect(await approve(order.invoicePayload)).toMatchObject({ ok: true });
    resetEnvCache();
    expect(await approve(order.invoicePayload)).toMatchObject({ ok: true });
    expect(await approve(order.invoicePayload, "second-query")).toMatchObject({ ok: false });
    expect(await db.auditLog.count({ where: { action: "OWNER_PILOT_SALE_GRANTED" } })).toBe(1);
    await expect(checkout()).rejects.toThrow();
  });
  it("does not dispatch a real payment arriving after pilot expiry", async () => {
    const order = await checkout(); await approve(order.invoicePayload);
    vi.stubEnv("PILOT_EXPIRES_AT", "2000-01-01T00:00:00Z"); resetEnvCache();
    const dispatch = vi.fn();
    await verifyAndRecordSuccessfulPayment(db, { telegramId: "990001", invoicePayload: order.invoicePayload, totalAmountXtr: 78, currency: "XTR", telegramPaymentChargeId: "pilot-late-charge", dispatchFulfillment: dispatch });
    expect(await db.paymentTransaction.count({ where: { orderId: order.id, status: "VERIFIED" } })).toBe(1);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ requiresManualReview: true });
    expect(await db.fulfillmentOutbox.count()).toBe(0); expect(dispatch).not.toHaveBeenCalled();
  });
  it("requires a durable grant even for a successful payment and never purchases an ungranted order", async () => {
    const order = await checkout();
    await db.order.update({ where: { id: order.id }, data: { preCheckoutApprovedAt: new Date(), preCheckoutQueryId: "legacy-query" } });
    await verifyAndRecordSuccessfulPayment(db, { telegramId: "990001", invoicePayload: order.invoicePayload, totalAmountXtr: 78, currency: "XTR", telegramPaymentChargeId: "pilot-ungranted-charge" });
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ requiresManualReview: true });
    expect(await db.fulfillmentOutbox.count()).toBe(0);
    await db.order.update({ where: { id: order.id }, data: { requiresManualReview: false } });
    const adapter = new MockStockLaraAdapter(); const purchase = vi.spyOn(adapter, "createOrder");
    await processOrderFulfillment(db, adapter, order.id);
    expect(purchase).not.toHaveBeenCalled(); expect(await db.supplierOrderAttempt.count()).toBe(0);
  });
  it("records one normal paid order and reviews a distinct duplicate charge without another dispatch", async () => {
    expect(OWNER_PILOT_PRODUCT_ID).toBe("ext_6b0980804dc57b73dee1f18b");
    const order = await checkout(); await approve(order.invoicePayload);
    const input = { telegramId: "990001", invoicePayload: order.invoicePayload, totalAmountXtr: 78, currency: "XTR", telegramPaymentChargeId: "pilot-first-charge" };
    await verifyAndRecordSuccessfulPayment(db, input);
    await verifyAndRecordSuccessfulPayment(db, input);
    expect(await verifyAndRecordSuccessfulPayment(db, { ...input, telegramPaymentChargeId: "pilot-duplicate-charge" })).toMatchObject({ duplicateChargeFlagged: true });
    expect(await db.paymentTransaction.count()).toBe(1); expect(await db.fulfillmentOutbox.count()).toBe(1);
    expect(await db.duplicatePaymentReview.count()).toBe(1);
    await expect(checkout()).rejects.toThrow();
  });
  it("hides other authorized HTTP products and rejects adding them to the pilot cart", async () => {
    const other = await db.product.findFirstOrThrow({ where: { id: { not: productId }, isActive: true } });
    await db.product.update({ where: { id: other.id }, data: { supplierSource: "http" } });
    expect((await listPublicProducts(db)).items.map(i => i.id)).toEqual([productId]);
    await expect(setCartItemQuantity(db, { userId, productId: other.id, quantity: 1 })).rejects.toThrow();
    await db.product.update({ where: { id: productId }, data: { deliveryMode: "MANUAL" } });
    await expect(setCartItemQuantity(db, { userId, productId, quantity: 1 })).rejects.toThrow();
  });
  it("denies forged and signed outsider Mini App requests before inserting users", async () => {
    const token = "7123456789:AAH_pilot_test_token_only";
    vi.stubEnv("BOT_TOKEN", token); resetEnvCache();
    const data = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 990002, first_name: "Outsider" }) });
    const signedText = [...data.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
    const secret = createHmac("sha256", "WebAppData").update(token).digest();
    data.set("hash", createHmac("sha256", secret).update(signedText).digest("hex"));
    const denied = await requireMiniAppUser(new NextRequest("https://test.example/api/miniapp/bootstrap", { headers: { "x-telegram-init-data": data.toString() } }));
    expect(denied.error?.status).toBe(403);
    data.set("hash", "f".repeat(64));
    expect((await requireMiniAppUser(new NextRequest("https://test.example/api/miniapp/bootstrap", { headers: { "x-telegram-init-data": data.toString() } }))).error?.status).toBe(401);
    expect(await db.user.count({ where: { telegramId: "990002" } })).toBe(0);
  });
  it("rejects a supplier price increase before payment approval", async () => {
    const order = await checkout();
    await db.product.update({ where: { id: productId }, data: { supplierCostDecimal: 0.76 } });
    expect(await approve(order.invoicePayload)).toMatchObject({ ok: false });
    expect(await db.auditLog.count({ where: { action: "OWNER_PILOT_SALE_GRANTED" } })).toBe(0);
  });
  it("rejects an expired checkout and a changed pre-checkout price before consuming the grant", async () => {
    const order = await checkout();
    await db.order.update({ where: { id: order.id }, data: { totalXtr: 79 } });
    expect(await validatePreCheckout(db, { telegramId: "990001", invoicePayload: order.invoicePayload, totalAmountXtr: 79, currency: "XTR", preCheckoutQueryId: "bad-price" })).toMatchObject({ ok: false });
    expect(await db.auditLog.count({ where: { action: "OWNER_PILOT_SALE_GRANTED" } })).toBe(0);
    vi.stubEnv("PILOT_EXPIRES_AT", "2000-01-01T00:00:00Z"); resetEnvCache();
    await expect(checkout()).rejects.toThrow();
  });
  it("fulfills the granted paid order exactly once with protected delivery and a local cost threshold", async () => {
    const order = await checkout(); await approve(order.invoicePayload);
    await verifyAndRecordSuccessfulPayment(db, { telegramId: "990001", invoicePayload: order.invoicePayload, totalAmountXtr: 78, currency: "XTR", telegramPaymentChargeId: "pilot-delivery-charge" });
    const adapter = new MockStockLaraAdapter(); Object.defineProperty(adapter, "mode", { value: "http" });
    const purchase = vi.spyOn(adapter, "createOrder").mockResolvedValue({ outcome: "FULFILLED", supplierOrderId: "MOCK-ORD-PILOT", deliveryPayload: { codes: ["SYNTHETIC-PILOT-CODE"] }, deliverySummary: "Synthetic delivery", unitCostDecimal: 0.75 });
    expect(await processOrderFulfillment(db, adapter, order.id)).toMatchObject({ status: "FULFILLED" });
    await processOrderFulfillment(db, adapter, order.id);
    expect(purchase).toHaveBeenCalledTimes(1);
    expect(purchase.mock.calls[0]?.[0]).toMatchObject({ quantity: 1, supplierProductId: OWNER_PILOT_PRODUCT_ID, expectedMaxUnitCostUsd: 0.75 });
    expect(await db.orderDelivery.count({ where: { orderId: order.id } })).toBe(1);
    expect(await getDecryptedDeliveryForCustomer(db, { orderId: order.id, userId: "other-user" })).toBeNull();
    expect(await getDecryptedDeliveryForCustomer(db, { orderId: order.id, userId })).not.toBeNull();
  });
  it("retains an uncertain purchase and never places another order or resets the pilot budget", async () => {
    const order = await checkout(); await approve(order.invoicePayload);
    await verifyAndRecordSuccessfulPayment(db, { telegramId: "990001", invoicePayload: order.invoicePayload, totalAmountXtr: 78, currency: "XTR", telegramPaymentChargeId: "pilot-uncertain-charge" });
    const adapter = new MockStockLaraAdapter(); Object.defineProperty(adapter, "mode", { value: "http" });
    const purchase = vi.spyOn(adapter, "createOrder").mockResolvedValue({ outcome: "UNCERTAIN", errorCode: "SYNTHETIC_TIMEOUT", errorMessage: "Synthetic ambiguous result" });
    expect(await processOrderFulfillment(db, adapter, order.id)).toMatchObject({ status: "UNCERTAIN" });
    resetEnvCache();
    expect(await processOrderFulfillment(db, adapter, order.id)).toMatchObject({ status: "UNCERTAIN" });
    expect(purchase).toHaveBeenCalledTimes(1);
    expect(await db.supplierOrderAttempt.count({ where: { orderId: order.id, status: "UNCERTAIN" } })).toBe(1);
    expect(await db.orderDelivery.count({ where: { orderId: order.id } })).toBe(0);
    await expect(checkout()).rejects.toThrow();
  });
});
