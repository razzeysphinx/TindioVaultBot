import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPrismaClient, seedDatabase, startEmbeddedPostgres } from "@tindiovault/db";
import { createCheckoutOrder, resetEnvCache, validatePreCheckout } from "@tindiovault/core";
import { acceptFixtureTerms } from "../helpers/accept-terms-db";

describe("live supplier funding before customer payment", () => {
  const previous = { ...process.env };
  let pg: Awaited<ReturnType<typeof startEmbeddedPostgres>>;
  let db: ReturnType<typeof createPrismaClient>;
  let productId: string, firstUser: string, secondUser: string;
  beforeAll(async () => {
    pg = await startEmbeddedPostgres(); await pg.applyMigrations(); db = createPrismaClient(pg.databaseUrl);
    Object.assign(process.env, { NODE_ENV: "test", TINDIOVAULT_OWNER_PILOT: "false", TINDIOVAULT_HOSTED_TEST: "false", TINDIOVAULT_MOCK_STAGING: "false",
      SUPPLIER_ADAPTER_MODE: "http", SUPPLIER_API_BASE_URL: "https://larastock.store/api/test-only", SUPPLIER_API_KEY: "synthetic-funding-key", SUPPLIER_CONNECTION_CODE: "",
      SUPPLIER_API_DOCS_VERIFIED: "true", SUPPLIER_LIVE_CONTRACT_CONFIRMED: "true", SUPPLIER_CATALOG_COMPLETE_CONFIRMED: "true", SUPPLIER_CURRENCY: "USD", SUPPLIER_BALANCE_JSON_PATH: "balance",
      ENABLE_LIVE_PAYMENTS: "true", ENABLE_LIVE_SUPPLIER_PURCHASES: "true", ENABLE_TELEGRAM_LEDGER_READS: "false", QUEUE_MODE: "bullmq", DISABLE_PUBLIC_ADMIN: "true" });
    resetEnvCache(); await seedDatabase(db);
    const category = await db.category.findFirstOrThrow();
    const product = await db.product.create({ data: { sku: "FUNDING-FIXTURE", supplierProductId: "funding-fixture", supplierSource: "http", title: "Funding fixture", slug: "funding-fixture", shortDescription: "Synthetic", description: "Synthetic", categoryId: category.id,
      supplierCurrency: "USD", supplierCostDecimal: 0.75, sellingPriceXtr: 78, supplierStock: 10, deliveryMode: "INSTANT", resaleAuthorized: true, isActive: true } });
    productId = product.id;
    const one = await db.user.create({ data: { telegramId: "990006001", username: "funding_one" } }), two = await db.user.create({ data: { telegramId: "990006002", username: "funding_two" } });
    firstUser = one.id; secondUser = two.id;
    await acceptFixtureTerms(db, firstUser); await acceptFixtureTerms(db, secondUser);
  });
  beforeEach(async () => {
    await db.order.deleteMany(); await db.supplierSyncLog.deleteMany();
    await db.product.update({ where: { id: productId }, data: { supplierCostDecimal: 0.75, supplierStock: 10 } });
    await db.businessSetting.update({ where: { id: "default" }, data: { livePaymentsEnabled: true, liveSupplierPurchasesEnabled: true, supplierFxToUsd: 1 } });
    await db.supplierSyncLog.create({ data: { adapterMode: "http", status: "SUCCEEDED", supplierBalanceUsd: 1.25, startedAt: new Date(Date.now() - 10_000), finishedAt: new Date() } });
    await db.workerHeartbeat.upsert({ where: { id: "worker-primary" }, create: { id: "worker-primary", service: "worker", metadataJson: { adapterMode: "http" } }, update: { lastSeenAt: new Date(), metadataJson: { adapterMode: "http" } } });
  });
  afterAll(async () => { await db?.$disconnect(); await pg?.stop(); process.env = previous; resetEnvCache(); });
  async function order(userId: string) { return createCheckoutOrder(db, { userId, source: "MINIAPP", items: [{ productId, quantity: 1 }], expectedTotalXtr: 78 }); }
  async function approve(o: Awaited<ReturnType<typeof order>>, telegramId: string) { return validatePreCheckout(db, { telegramId, invoicePayload: o.invoicePayload, totalAmountXtr: 78, currency: "XTR", preCheckoutQueryId: `query-${o.id}` }); }

  it("does not approve two customers against funds covering only one order", async () => {
    const first = await order(firstUser), second = await order(secondUser);
    expect((await approve(first, "990006001")).ok).toBe(true);
    expect((await approve(second, "990006002")).ok).toBe(false);
    expect((await db.order.findUniqueOrThrow({ where: { id: second.id } })).preCheckoutApprovedAt).toBeNull();
    expect(await db.paymentTransaction.count()).toBe(0); expect(await db.supplierOrderAttempt.count()).toBe(0);
  });
  it("does not approve two customers for the same last supplier stock unit", async () => {
    const first = await order(firstUser), second = await order(secondUser);
    await db.product.update({ where: { id: productId }, data: { supplierStock: 1 } });
    await db.supplierSyncLog.updateMany({ data: { supplierBalanceUsd: 10 } });
    expect((await approve(first, "990006001")).ok).toBe(true);
    expect((await approve(second, "990006002")).ok).toBe(false);
  });
  it("uses a rising supplier cost instead of the cheaper invoice snapshot", async () => {
    const first = await order(firstUser);
    await db.product.update({ where: { id: productId }, data: { supplierCostDecimal: 1.50 } });
    expect((await approve(first, "990006001")).ok).toBe(false);
  });
  it("retains approved unpaid reservations across invoice expiry and new balance snapshots", async () => {
    const first = await order(firstUser), second = await order(secondUser);
    expect((await approve(first, "990006001")).ok).toBe(true);
    await db.order.update({ where: { id: first.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await db.supplierSyncLog.create({ data: { adapterMode: "http", status: "SUCCEEDED", supplierBalanceUsd: 1.25, startedAt: new Date(), finishedAt: new Date() } });
    expect((await approve(second, "990006002")).ok).toBe(false);
  });
  it("keeps post-snapshot fulfilled cost reserved until a newer balance incorporates it", async () => {
    const first = await order(firstUser), second = await order(secondUser);
    expect((await approve(first, "990006001")).ok).toBe(true);
    await db.order.update({ where: { id: first.id }, data: { status: "FULFILLED", paidAt: new Date(), fulfilledAt: new Date(Date.now() - 1000), realizedSupplierCostUsd: 0.75 } });
    expect((await approve(second, "990006002")).ok).toBe(false);
    await db.supplierSyncLog.create({ data: { adapterMode: "http", status: "SUCCEEDED", supplierBalanceUsd: 1.25, startedAt: new Date(), finishedAt: new Date() } });
    expect((await approve(second, "990006002")).ok).toBe(true);
  });
  it("rejects an order exceeding the whole balance before approving payment", async () => {
    const first = await order(firstUser);
    await db.supplierSyncLog.updateMany({ data: { supplierBalanceUsd: 0.50 } });
    const result = await approve(first, "990006001");
    expect(result.ok).toBe(false);
    expect(result.reason).not.toMatch(/balance|wallet|0\.5/i);
  });
  it("does not release an uncertain purchase after a new balance snapshot", async () => {
    const first = await order(firstUser), second = await order(secondUser);
    expect((await approve(first, "990006001")).ok).toBe(true);
    await db.order.update({ where: { id: first.id }, data: { status: "UNCERTAIN", paidAt: new Date(), expiresAt: new Date(Date.now() - 1000) } });
    await db.supplierOrderAttempt.create({ data: { orderId: first.id, attemptNumber: 1, idempotencyKey: "uncertain-funding-fixture", status: "UNCERTAIN" } });
    await db.supplierSyncLog.create({ data: { adapterMode: "http", status: "SUCCEEDED", supplierBalanceUsd: 1.25, startedAt: new Date(), finishedAt: new Date() } });
    expect((await approve(second, "990006002")).ok).toBe(false);
    expect(await db.supplierOrderAttempt.count()).toBe(1);
  });
  it("accounts for a higher realized debit before a new balance snapshot", async () => {
    const first = await order(firstUser), second = await order(secondUser);
    await db.supplierSyncLog.updateMany({ data: { supplierBalanceUsd: 2 } });
    expect((await approve(first, "990006001")).ok).toBe(true);
    await db.order.update({ where: { id: first.id }, data: { status: "FULFILLED", paidAt: new Date(), fulfilledAt: new Date(), realizedSupplierCostUsd: 1.50 } });
    expect((await approve(second, "990006002")).ok).toBe(false);
  });
});
