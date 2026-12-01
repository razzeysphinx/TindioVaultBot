import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CheckoutValidationError,
  ForbiddenError,
  MockStockLaraAdapter,
  PaymentNotVerifiedError,
  adminSetProductAuthorization,
  createCheckoutOrder,
  getDashboardAnalytics,
  getDecryptedDeliveryForCustomer,
  listPublicProducts,
  processOrderFulfillment,
  processRefundRequest,
  reconcileOrderWithSupplier,
  requestOrderRefund,
  syncCatalogFromSupplier,
  upsertTelegramUser,
  validatePreCheckout,
  verifyAndRecordSuccessfulPayment
} from "@tindiovault/core";
import {
  createPrismaClient,
  seedDatabase,
  startEmbeddedPostgres,
  type EmbeddedPostgresHandle,
  type PrismaClient
} from "@tindiovault/db";

let pg: EmbeddedPostgresHandle;
let prisma: PrismaClient;
let adapter: MockStockLaraAdapter;

describe("TindioVault PostgreSQL integration flows", () => {
  beforeAll(async () => {
    pg = await startEmbeddedPostgres();
    await pg.applyMigrations();
    prisma = createPrismaClient(pg.databaseUrl);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await pg.stop();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "TicketMessage",
        "SupportTicket",
        "SupplierOrderAttempt",
        "SupplierSyncLog",
        "RefundRequest",
        "PaymentTransaction",
        "OrderDelivery",
        "OrderItem",
        "Order",
        "CartItem",
        "Product",
        "Category",
        "User",
        "AdminUser",
        "BusinessSetting",
        "AuditLog",
        "BusinessReport"
      CASCADE;
    `);
    await seedDatabase(prisma);
    adapter = new MockStockLaraAdapter();
  });

  it("enforces resale authorization gate during browsing, sync, and checkout", async () => {
    const publicCatalog = await listPublicProducts(prisma);
    expect(publicCatalog.total).toBe(4);
    expect(publicCatalog.items.some((p) => p.sku === "TV-UNAUTH-GRAY-KEY")).toBe(false);

    const unauthorized = await prisma.product.findUniqueOrThrow({
      where: { sku: "TV-UNAUTH-GRAY-KEY" }
    });
    const customer = await upsertTelegramUser(prisma, {
      telegramId: "10001",
      username: "alice"
    });

    await expect(
      createCheckoutOrder(prisma, {
        userId: customer.id,
        items: [{ productId: unauthorized.id, quantity: 1 }],
        source: "MINIAPP"
      })
    ).rejects.toThrow(CheckoutValidationError);

    // Syncing new supplier product keeps it unauthorized & inactive until approved
    const listSpy = adapter.listProducts.bind(adapter);
    adapter.listProducts = async () => [
      ...(await listSpy()),
      {
        supplierProductId: "MOCK-SL-NEW-777",
        skuHint: "TV-NEW-SYNCD-777",
        title: "Newly Discovered Supplier Item",
        categorySlug: "developer-tools",
        categoryName: "Developer Tools",
        shortDescription: "Synced item",
        description: "Synced item description",
        supplierCostDecimal: 9.0,
        supplierCurrency: "USD",
        stock: 15
      }
    ];

    const syncRes = await syncCatalogFromSupplier(prisma, adapter, {
      actorType: "SYSTEM",
      actorId: "test-sync"
    });
    expect(syncRes.productsCreated).toBe(1);

    const syncedProduct = await prisma.product.findUniqueOrThrow({
      where: { supplierProductId: "MOCK-SL-NEW-777" }
    });
    expect(syncedProduct.resaleAuthorized).toBe(false);
    expect(syncedProduct.isActive).toBe(false);

    // RBAC check: ANALYST cannot toggle resale authorization; OPS_MANAGER can
    await expect(
      adminSetProductAuthorization(prisma, {
        adminId: "analyst-1",
        adminRole: "ANALYST",
        productId: syncedProduct.id,
        resaleAuthorized: true,
        isActive: true
      })
    ).rejects.toThrow(ForbiddenError);

    await adminSetProductAuthorization(prisma, {
      adminId: "ops-1",
      adminRole: "OPS_MANAGER",
      productId: syncedProduct.id,
      resaleAuthorized: true,
      isActive: true,
      authorizationNote: "Verified partner invoice"
    });

    const afterAuth = await listPublicProducts(prisma);
    expect(afterAuth.items.some((p) => p.id === syncedProduct.id)).toBe(true);
  });

  it("verifies payment before supplier fulfillment, blocks duplicate payments, and protects delivery ownership", async () => {
    const product = await prisma.product.findUniqueOrThrow({
      where: { sku: "TV-DEV-JETBRAINS-1M" }
    });
    const alice = await upsertTelegramUser(prisma, { telegramId: "20001", username: "alice" });
    const bob = await upsertTelegramUser(prisma, { telegramId: "20002", username: "bob" });

    const order = await createCheckoutOrder(prisma, {
      userId: alice.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "BOT"
    });

    // HARD INVARIANT: Never fulfill before payment verification
    await expect(processOrderFulfillment(prisma, adapter, order.id)).rejects.toThrow(
      PaymentNotVerifiedError
    );
    expect(adapter.getRecordedOrderCount()).toBe(0);

    const preCheck = await validatePreCheckout(prisma, {
      telegramId: "20001",
      invoicePayload: order.invoicePayload,
      totalAmountXtr: order.totalXtr,
      currency: "XTR"
    });
    expect(preCheck.ok).toBe(true);

    // First payment event triggers fulfillment exactly once
    const pay1 = await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "20001",
      invoicePayload: order.invoicePayload,
      totalAmountXtr: order.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_charge_unique_001",
      providerPaymentChargeId: "prov_001",
      dispatchFulfillment: async (ordId) => {
        await processOrderFulfillment(prisma, adapter, ordId);
      }
    });
    expect(pay1.alreadyProcessed).toBe(false);
    expect(adapter.getRecordedOrderCount()).toBe(1);

    // Duplicate Telegram payment webhook with same chargeId is an idempotent no-op
    const pay2 = await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "20001",
      invoicePayload: order.invoicePayload,
      totalAmountXtr: order.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_charge_unique_001",
      dispatchFulfillment: async (ordId) => {
        await processOrderFulfillment(prisma, adapter, ordId);
      }
    });
    expect(pay2.alreadyProcessed).toBe(true);
    expect(adapter.getRecordedOrderCount()).toBe(1);

    const aliceDelivery = await getDecryptedDeliveryForCustomer(prisma, {
      orderId: order.id,
      userId: alice.id
    });
    expect(aliceDelivery?.payload.items[0]?.delivery).toBeTruthy();

    // Another customer cannot decrypt Alice's delivery
    const bobAttempt = await getDecryptedDeliveryForCustomer(prisma, {
      orderId: order.id,
      userId: bob.id
    });
    expect(bobAttempt).toBeNull();
  });

  it("handles out-of-stock rejection and definitive failed delivery", async () => {
    const oosProduct = await prisma.product.findUniqueOrThrow({
      where: { sku: "TV-GFT-CLOUDCREDIT-10" }
    });
    const inStockProduct = await prisma.product.findUniqueOrThrow({
      where: { sku: "TV-SEC-PROTON-3M" }
    });
    const user = await upsertTelegramUser(prisma, { telegramId: "30001" });

    await expect(
      createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: oosProduct.id, quantity: 1 }],
        source: "MINIAPP"
      })
    ).rejects.toThrow(/Insufficient stock/);

    // Product goes out of stock between checkout and supplier call
    const order = await createCheckoutOrder(prisma, {
      userId: user.id,
      items: [{ productId: inStockProduct.id, quantity: 1 }],
      source: "BOT"
    });
    adapter.setFaultMode("out_of_stock");

    await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "30001",
      invoicePayload: order.invoicePayload,
      totalAmountXtr: order.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_charge_oos_002",
      dispatchFulfillment: async (ordId) => {
        await processOrderFulfillment(prisma, adapter, ordId);
      }
    });

    const failedOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(failedOrder.status).toBe("FAILED");
    expect(failedOrder.requiresManualReview).toBe(true);
  });

  it("handles supplier outages, blocks auto-retry on uncertain orders, and reconciles safely", async () => {
    const product = await prisma.product.findUniqueOrThrow({
      where: { sku: "TV-MED-DESIGNPRO-1M" }
    });
    const user = await upsertTelegramUser(prisma, { telegramId: "40001" });

    // Outage trips circuit breaker on repeated reads
    adapter.setFaultMode("outage");
    for (let i = 0; i < 5; i++) {
      await expect(adapter.listProducts()).rejects.toThrow();
    }
    expect(adapter.getHealth().circuitState).toBe("OPEN");

    // Fresh adapter simulates ambiguous 504 timeout that actually succeeded upstream
    adapter = new MockStockLaraAdapter();
    adapter.setFaultMode("uncertain_then_reconcile_fulfilled");

    const order = await createCheckoutOrder(prisma, {
      userId: user.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "MINIAPP"
    });

    await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "40001",
      invoicePayload: order.invoicePayload,
      totalAmountXtr: order.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_charge_uncertain_003",
      dispatchFulfillment: async (ordId) => {
        await processOrderFulfillment(prisma, adapter, ordId);
      }
    });

    const uncertainOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(uncertainOrder.status).toBe("UNCERTAIN");
    expect(uncertainOrder.requiresManualReview).toBe(true);

    // Calling processOrderFulfillment again MUST NOT place another supplier purchase
    const retryBlock = await processOrderFulfillment(prisma, adapter, order.id);
    expect(retryBlock.status).toBe("UNCERTAIN");
    expect(adapter.getRecordedOrderCount()).toBe(1);

    // Safe reconciliation resolves the uncertain order using getOrderStatus
    adapter.setFaultMode("normal");
    const rec = await reconcileOrderWithSupplier(prisma, adapter, order.id);
    expect(rec.reconciled).toBe(true);
    expect(rec.newStatus).toBe("FULFILLED");

    const delivered = await getDecryptedDeliveryForCustomer(prisma, {
      orderId: order.id,
      userId: user.id
    });
    expect(delivered?.deliverySummary).toContain("TV-MED-DESIGNPRO-1M");
  });

  it("processes refunds with RBAC and updates realized profitability", async () => {
    const product = await prisma.product.findUniqueOrThrow({
      where: { sku: "TV-DEV-JETBRAINS-1M" }
    });
    const user = await upsertTelegramUser(prisma, { telegramId: "50001" });

    const order = await createCheckoutOrder(prisma, {
      userId: user.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "MINIAPP"
    });

    await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "50001",
      invoicePayload: order.invoicePayload,
      totalAmountXtr: order.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "DEV-SIM-XTR-REFUND-1",
      dispatchFulfillment: async (ordId) => {
        await processOrderFulfillment(prisma, adapter, ordId);
      }
    });

    const refundReq = await requestOrderRefund(prisma, {
      orderId: order.id,
      userId: user.id,
      reason: "Customer requested cancellation test"
    });

    // ANALYST cannot approve refunds
    await expect(
      processRefundRequest(prisma, {
        refundRequestId: refundReq.id,
        adminId: "analyst-1",
        adminRole: "ANALYST",
        approve: true
      })
    ).rejects.toThrow(ForbiddenError);

    // OPS_MANAGER approves refund
    const processed = await processRefundRequest(prisma, {
      refundRequestId: refundReq.id,
      adminId: "ops-1",
      adminRole: "OPS_MANAGER",
      approve: true,
      adminNote: "Approved in integration test"
    });
    expect(processed.status).toBe("PROCESSED");

    const analytics = await getDashboardAnalytics(prisma, { periodDays: 30 });
    expect(analytics.summary.refundedCount).toBe(1);
    expect(analytics.summary.refundImpactUsd).toBeGreaterThan(0);
    expect(analytics.summary.hostingAllocationUsd).toBe(25);
  });
});
