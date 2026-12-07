import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CheckoutValidationError,
  ForbiddenError,
  MockStockLaraAdapter,
  PaymentNotVerifiedError,
  StockLaraAdapter,
  SupplierCatalogUnchangedError,
  TermsError,
  type SupplierAdapter,
  acceptCurrentTerms,
  adminSetProductAuthorization,
  createCheckoutOrder,
  getCurrentTerms,
  getDashboardAnalytics,
  getDecryptedDeliveryForCustomer,
  hasStock,
  isLivePaymentsEnabled,
  listPublicProducts,
  processOrderFulfillment,
  processRefundRequest,
  publishTerms,
  reconcileRefund,
  reconcileOrderWithSupplier,
  requestOrderRefund,
  resetEnvCache,
  simulateDevPaymentForOrder,
  syncCatalogFromSupplier,
  upsertTelegramUser,
  validatePreCheckout,
  verifyAndRecordSuccessfulPayment
} from "@tindiovault/core";
import { acceptFixtureTerms } from "../helpers/accept-terms-db.js";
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
        "WorkerHeartbeat",
        "DuplicatePaymentReview",
        "DeliveryNotification",
        "FulfillmentOutbox",
        "SupplierSyncCursor",
        "TicketMessage",
        "SupportTicket",
        "SupplierOrderAttempt",
        "SupplierSyncLog",
        "RefundRequest",
        "PaymentTransaction",
        "OrderDelivery",
        "OrderItem",
        "Order",
        "TermsAcceptance",
        "TermsRevision",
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
    await acceptFixtureTerms(prisma, customer.id);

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
    await acceptFixtureTerms(prisma, alice.id, "BOT");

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
    await acceptFixtureTerms(prisma, user.id);

    await expect(
      createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: oosProduct.id, quantity: 1 }],
        source: "MINIAPP"
      })
    ).rejects.toThrow(/Insufficient available stock/);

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
    await acceptFixtureTerms(prisma, user.id);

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
    await acceptFixtureTerms(prisma, user.id);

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

    const verifiedPayment = await prisma.paymentTransaction.findFirstOrThrow({
      where: { orderId: order.id, status: "VERIFIED" }
    });
    try {
      await prisma.paymentTransaction.update({
        where: { id: verifiedPayment.id },
        data: { telegramPaymentChargeId: "fixture-real-charge-refund-disabled" }
      });
      await expect(
        processRefundRequest(prisma, {
          refundRequestId: refundReq.id,
          adminId: "ops-1",
          adminRole: "OPS_MANAGER",
          approve: true,
          livePaymentsEnabled: false
        })
      ).rejects.toThrow(/Real Telegram refund capability is unavailable/);
      await expect(
        processRefundRequest(prisma, {
          refundRequestId: refundReq.id,
          adminId: "ops-1",
          adminRole: "OPS_MANAGER",
          approve: true,
          livePaymentsEnabled: true
        })
      ).rejects.toThrow(/Real Telegram refund capability is unavailable/);
      const stillPending = await prisma.refundRequest.findUniqueOrThrow({ where: { id: refundReq.id } });
      expect(stillPending.status).toBe("PENDING");
      expect(stillPending.attemptCount).toBe(0);
      const stillVerified = await prisma.paymentTransaction.findUniqueOrThrow({
        where: { id: verifiedPayment.id }
      });
      expect(stillVerified.status).toBe("VERIFIED");
      expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
        "REFUND_REQUESTED"
      );
    } finally {
      await prisma.paymentTransaction.update({
        where: { id: verifiedPayment.id },
        data: { telegramPaymentChargeId: verifiedPayment.telegramPaymentChargeId }
      });
    }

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

  it("enforces fail-closed live checkout gates, checkout idempotency scoping, and duplicate charge review", async () => {
    const product = await prisma.product.findUniqueOrThrow({
      where: { sku: "TV-DEV-JETBRAINS-1M" }
    });
    const alice = await upsertTelegramUser(prisma, {
      telegramId: "61001",
      username: "alice_live"
    });
    const bob = await upsertTelegramUser(prisma, {
      telegramId: "61002",
      username: "bob_live"
    });
    await acceptFixtureTerms(prisma, alice.id);
    await acceptFixtureTerms(prisma, bob.id);

    // 1. Checkout idempotency scoped to customer + items
    const first = await createCheckoutOrder(prisma, {
      userId: alice.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "MINIAPP",
      idempotencyKey: "shared-idem-key"
    });
    const second = await createCheckoutOrder(prisma, {
      userId: alice.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "MINIAPP",
      idempotencyKey: "shared-idem-key"
    });
    expect(second.id).toBe(first.id);

    // Different customer with the same key receives their own order
    const bobOrder = await createCheckoutOrder(prisma, {
      userId: bob.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "MINIAPP",
      idempotencyKey: "shared-idem-key"
    });
    expect(bobOrder.id).not.toBe(first.id);

    // Different payload on same customer key rejects
    const otherProduct = await prisma.product.findUniqueOrThrow({
      where: { sku: "TV-SEC-PROTON-3M" }
    });
    await expect(
      createCheckoutOrder(prisma, {
        userId: alice.id,
        items: [{ productId: otherProduct.id, quantity: 1 }],
        source: "MINIAPP",
        idempotencyKey: "shared-idem-key"
      })
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });

    // 2. Payment creates FulfillmentOutbox atomically, and distinct duplicate chargeId creates review
    let dispatchCount = 0;
    const pay1 = await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "61001",
      invoicePayload: first.invoicePayload,
      totalAmountXtr: first.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_first_charge_61001",
      dispatchFulfillment: async () => {
        dispatchCount += 1;
      }
    });
    expect(pay1.enqueueOutbox).toBe(true);
    expect(dispatchCount).toBe(1);
    const outbox = await prisma.fulfillmentOutbox.findUnique({ where: { orderId: first.id } });
    expect(outbox).not.toBeNull();

    const payDistinctDup = await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "61001",
      invoicePayload: first.invoicePayload,
      totalAmountXtr: first.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_second_charge_61001",
      dispatchFulfillment: async () => {
        dispatchCount += 1;
      }
    });
    expect(payDistinctDup.duplicateChargeFlagged).toBe(true);
    expect(dispatchCount).toBe(1);
    const review = await prisma.duplicatePaymentReview.findUnique({
      where: { telegramChargeId: "tg_second_charge_61001" }
    });
    expect(review?.orderId).toBe(first.id);

    // 3. isLivePaymentsEnabled stays fail-closed unless every DB + worker + env invariant passes
    expect(await isLivePaymentsEnabled(prisma)).toBe(false);

    const prevEnv = { ...process.env };
    try {
      process.env.ENABLE_LIVE_PAYMENTS = "true";
      process.env.ENABLE_LIVE_SUPPLIER_PURCHASES = "true";
      process.env.SUPPLIER_API_DOCS_VERIFIED = "true";
      process.env.SUPPLIER_LIVE_CONTRACT_CONFIRMED = "true";
      process.env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED = "true";
      process.env.SUPPLIER_CURRENCY = "USD";
      process.env.SUPPLIER_BALANCE_JSON_PATH = "balance";
      process.env.SUPPLIER_ADAPTER_MODE = "http";
      process.env.QUEUE_MODE = "bullmq";
      process.env.SUPPLIER_CONNECTION_CODE = `conn_${Buffer.from(
        JSON.stringify({ k: "sk_test_1234567890", u: "https://larastock.store/api/test" })
      ).toString("base64")}`;
      resetEnvCache();

      // Still false without DB toggles, fresh http sync, positive balance, and worker heartbeat
      expect(await isLivePaymentsEnabled(prisma)).toBe(false);

      await prisma.businessSetting.update({
        where: { id: "default" },
        data: {
          livePaymentsEnabled: true,
          liveSupplierPurchasesEnabled: true,
          supplierFxToUsd: 1
        }
      });
      await prisma.supplierSyncLog.create({
        data: {
          adapterMode: "http",
          status: "SUCCEEDED",
          finishedAt: new Date(),
          supplierBalanceUsd: 55
        }
      });
      // Missing worker heartbeat still keeps it false
      expect(await isLivePaymentsEnabled(prisma)).toBe(false);

      await prisma.workerHeartbeat.upsert({
        where: { id: "worker-primary" },
        update: { service: "worker", lastSeenAt: new Date() },
        create: { id: "worker-primary", service: "worker", lastSeenAt: new Date() }
      });
      expect(await isLivePaymentsEnabled(prisma)).toBe(true);
    } finally {
      process.env = prevEnv;
      resetEnvCache();
    }
  });

  it("handles manual pending fulfillment, instant null supplierOrderId, unlimited stock, and supplierDeleted hiding", async () => {
    const user = await upsertTelegramUser(prisma, {
      telegramId: "62001",
      username: "manual_buyer"
    });
    await acceptFixtureTerms(prisma, user.id);

    // Sync an unlimited manual item and an unlimited instant item via fake adapter
    const fakeProducts = [
      {
        supplierProductId: "SL-MANUAL-1",
        skuHint: "SL-MANUAL-1",
        title: "Manual Live Activation",
        categorySlug: "stock-lara",
        categoryName: "Digital Products",
        shortDescription: "Handled manually",
        description: "Handled manually",
        supplierCostDecimal: 5,
        supplierCurrency: "USD",
        stock: 0,
        stockUnlimited: true,
        deliveryMode: "MANUAL" as const
      },
      {
        supplierProductId: "SL-INSTANT-1",
        skuHint: "SL-INSTANT-1",
        title: "Instant Unlimited Pass",
        categorySlug: "stock-lara",
        categoryName: "Digital Products",
        shortDescription: "Instant code",
        description: "Instant code",
        supplierCostDecimal: 3,
        supplierCurrency: "USD",
        stock: 0,
        stockUnlimited: true,
        deliveryMode: "INSTANT" as const
      }
    ];

    let reconcileStatus: "PROCESSING" | "FULFILLED" = "PROCESSING";
    const fakeAdapter: SupplierAdapter = {
      mode: "mock",
      supportsIdempotentCreate: () => false,
      authenticate: async () => ({ ok: true, message: "ok" }),
      listProducts: async () => fakeProducts,
      getProductStock: async (id) => ({
        supplierProductId: id,
        stock: 0,
        stockUnlimited: true,
        available: true
      }),
      getBalance: async () => ({
        availableBalanceUsd: 100,
        currency: "USD",
        updatedAt: new Date()
      }),
      createOrder: async (input) => {
        if (input.supplierProductId === "SL-MANUAL-1") {
          return { outcome: "PROCESSING", supplierOrderId: "sl_manual_ref_1", unitCostDecimal: 5 };
        }
        return {
          outcome: "FULFILLED",
          supplierOrderId: null,
          deliveryPayload: { codes: ["INSTANT-UNLIMITED-KEY-1"] },
          deliverySummary: "Digital redemption code delivered",
          unitCostDecimal: 3
        };
      },
      getOrderStatus: async ({ supplierOrderId }) =>
        reconcileStatus === "FULFILLED"
          ? {
              found: true,
              status: "FULFILLED",
              supplierOrderId,
              deliveryPayload: { codes: ["MANUAL-RECONCILED-KEY-1"] },
              deliverySummary: "Digital redemption code delivered",
              unitCostDecimal: 5
            }
          : { found: true, status: "PROCESSING", supplierOrderId },
      verifyWebhookSignature: () => false,
      getHealth: () => ({
        mode: "mock",
        configured: true,
        docsVerified: false,
        livePurchasesEnabled: false,
        circuitState: "CLOSED",
        consecutiveFailures: 0
      })
    };

    await syncCatalogFromSupplier(prisma, fakeAdapter, { actorType: "SYSTEM", actorId: "test" });
    const manualProd = await prisma.product.findUniqueOrThrow({
      where: { supplierProductId: "SL-MANUAL-1" }
    });
    const instantProd = await prisma.product.findUniqueOrThrow({
      where: { supplierProductId: "SL-INSTANT-1" }
    });
    expect(hasStock(manualProd)).toBe(true);
    await prisma.product.updateMany({
      where: { id: { in: [manualProd.id, instantProd.id] } },
      data: { resaleAuthorized: true, isActive: true }
    });

    // 1. Instant purchase without supplierOrderId completes cleanly & keeps unlimited stock at 0
    const instantOrder = await createCheckoutOrder(prisma, {
      userId: user.id,
      items: [{ productId: instantProd.id, quantity: 1 }],
      source: "MINIAPP"
    });
    await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "62001",
      invoicePayload: instantOrder.invoicePayload,
      totalAmountXtr: instantOrder.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_inst_62001",
      dispatchFulfillment: async (id) => {
        await processOrderFulfillment(prisma, fakeAdapter, id);
      }
    });
    const doneInstant = await prisma.order.findUniqueOrThrow({ where: { id: instantOrder.id } });
    expect(doneInstant.status).toBe("FULFILLED");
    expect(doneInstant.supplierOrderId).toBeNull();
    const refreshedInstantProd = await prisma.product.findUniqueOrThrow({
      where: { id: instantProd.id }
    });
    expect(refreshedInstantProd.supplierStock).toBe(0);

    // 2. Manual pending -> SUPPLIER_PROCESSING -> reconcile -> FULFILLED + DeliveryNotification
    const manualOrder = await createCheckoutOrder(prisma, {
      userId: user.id,
      items: [{ productId: manualProd.id, quantity: 1 }],
      source: "MINIAPP"
    });
    await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "62001",
      invoicePayload: manualOrder.invoicePayload,
      totalAmountXtr: manualOrder.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_manual_62001",
      dispatchFulfillment: async (id) => {
        await processOrderFulfillment(prisma, fakeAdapter, id);
      }
    });
    const pendingOrder = await prisma.order.findUniqueOrThrow({ where: { id: manualOrder.id } });
    expect(pendingOrder.status).toBe("SUPPLIER_PROCESSING");
    expect(pendingOrder.supplierOrderId).toBe("sl_manual_ref_1");

    reconcileStatus = "FULFILLED";
    const reconciled = await reconcileOrderWithSupplier(prisma, fakeAdapter, manualOrder.id);
    expect(reconciled.newStatus).toBe("FULFILLED");
    const notif = await prisma.deliveryNotification.findUnique({ where: { orderId: manualOrder.id } });
    expect(notif).not.toBeNull();

    // 3. Supplier deletion in confirmed complete http snapshot marks omitted item supplierDeleted and hides it
    const httpProducts = [...fakeProducts];
    const httpAdapter: SupplierAdapter = {
      ...fakeAdapter,
      mode: "http",
      listProducts: async () => httpProducts
    };
    const prevEnv = { ...process.env };
    try {
      process.env.SUPPLIER_API_DOCS_VERIFIED = "true";
      process.env.SUPPLIER_LIVE_CONTRACT_CONFIRMED = "true";
      process.env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED = "false";
      process.env.SUPPLIER_CURRENCY = "USD";
      process.env.SUPPLIER_BALANCE_JSON_PATH = "balance";
      process.env.SUPPLIER_ADAPTER_MODE = "http";
      process.env.SUPPLIER_CONNECTION_CODE = `conn_${Buffer.from(
        JSON.stringify({ k: "sk_test_1234567890", u: "https://larastock.store/api/test" })
      ).toString("base64")}`;
      resetEnvCache();

      await prisma.product.updateMany({
        where: { id: { in: [manualProd.id, instantProd.id] } },
        data: { supplierSource: "http" }
      });

      // Partial catalog sync (SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false) MUST NOT delete omitted items
      httpProducts.pop(); // removes SL-INSTANT-1
      await syncCatalogFromSupplier(prisma, httpAdapter, { actorType: "SYSTEM", actorId: "test" });
      const stillPresent = await prisma.product.findUniqueOrThrow({ where: { id: instantProd.id } });
      expect(stillPresent.supplierDeleted).toBe(false);

      // Complete snapshot (SUPPLIER_CATALOG_COMPLETE_CONFIRMED=true) hides omitted items safely
      process.env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED = "true";
      resetEnvCache();
      await syncCatalogFromSupplier(prisma, httpAdapter, { actorType: "SYSTEM", actorId: "test" });
      const deletedProd = await prisma.product.findUniqueOrThrow({ where: { id: instantProd.id } });
      expect(deletedProd.supplierDeleted).toBe(true);
      expect(deletedProd.isActive).toBe(false);
      const publicList = await listPublicProducts(prisma);
      expect(publicList.items.some((p) => p.id === instantProd.id)).toBe(false);

      // Email-seat SKU mapped with deliveryMode=UNKNOWN stays hidden and blocked from checkout
      httpProducts.push({
        supplierProductId: "cgpt_week_demo",
        skuHint: "SL-CGPT-DEMO",
        title: "ChatGPT Business Weekly",
        categorySlug: "stock-lara",
        categoryName: "Digital Products",
        shortDescription: "Email invite seat",
        description: "Email invite seat",
        supplierCostDecimal: 15,
        supplierCurrency: "USD",
        stock: 5,
        stockUnlimited: false,
        deliveryMode: "UNKNOWN",
        authorizationNoteHint: "ChatGPT Business email-seat SKU unsupported"
      });
      await syncCatalogFromSupplier(prisma, httpAdapter, { actorType: "SYSTEM", actorId: "test" });
      const cgptProd = await prisma.product.findUniqueOrThrow({
        where: { supplierProductId: "cgpt_week_demo" }
      });
      expect(cgptProd.deliveryMode).toBe("UNKNOWN");
      expect(cgptProd.resaleAuthorized).toBe(false);
      expect(cgptProd.isActive).toBe(false);
      await prisma.product.update({
        where: { id: cgptProd.id },
        data: { resaleAuthorized: true, isActive: true }
      });
      await expect(
        createCheckoutOrder(prisma, {
          userId: user.id,
          items: [{ productId: cgptProd.id, quantity: 1 }],
          source: "MINIAPP"
        })
      ).rejects.toThrow(CheckoutValidationError);

      // 4. Cold 304 without cache FAILS CLOSED without modifying catalog & persists FAILED sync log
      const before304 = await prisma.product.findMany({ where: { supplierSource: "http" }, orderBy: { id: "asc" } });
      const beforeLogTime = new Date();
      const notModifiedAdapter: SupplierAdapter = {
        ...httpAdapter,
        listProducts: async () => {
          throw new SupplierCatalogUnchangedError();
        }
      };
      await expect(
        syncCatalogFromSupplier(prisma, notModifiedAdapter, {
          actorType: "SYSTEM",
          actorId: "test-304"
        })
      ).rejects.toThrow(SupplierCatalogUnchangedError);
      const after304 = await prisma.product.findMany({ where: { supplierSource: "http" }, orderBy: { id: "asc" } });
      expect(after304).toEqual(before304);
      const failed304Log = await prisma.supplierSyncLog.findFirstOrThrow({
        where: { adapterMode: "http", status: "FAILED", startedAt: { gte: beforeLogTime } },
        orderBy: { startedAt: "desc" }
      });
      expect(failed304Log.errorMessage).toContain("304 Not Modified");

      // 5. Empty snapshot or unverified balance MUST fail closed and preserve existing http catalog
      const emptyAdapter: SupplierAdapter = { ...httpAdapter, listProducts: async () => [] };
      await expect(
        syncCatalogFromSupplier(prisma, emptyAdapter, { actorType: "SYSTEM", actorId: "test-empty" })
      ).rejects.toThrow(/Empty supplier snapshot/);
      expect(await prisma.product.findMany({ where: { supplierSource: "http" }, orderBy: { id: "asc" } })).toEqual(
        before304
      );

      const badBalanceAdapter: SupplierAdapter = {
        ...httpAdapter,
        getBalance: async () => ({ availableBalanceUsd: 50, currency: "EUR" as "USD", updatedAt: new Date() })
      };
      await expect(
        syncCatalogFromSupplier(prisma, badBalanceAdapter, { actorType: "SYSTEM", actorId: "test-bal" })
      ).rejects.toThrow(/balance not verified/i);

      // 6. Redacts secrets leaked in thrown sync error messages before persisting FAILED sync log
      const leakTime = new Date();
      const leakyAdapter: SupplierAdapter = {
        ...httpAdapter,
        listProducts: async () => {
          throw new Error("Upstream fail Bearer sk_secret_sync_123456 at https://larastock.store/api/private");
        }
      };
      await expect(
        syncCatalogFromSupplier(prisma, leakyAdapter, { actorType: "SYSTEM", actorId: "test-redact" })
      ).rejects.toThrow();
      const leakLog = await prisma.supplierSyncLog.findFirstOrThrow({
        where: { adapterMode: "http", status: "FAILED", startedAt: { gte: leakTime } },
        orderBy: { startedAt: "desc" }
      });
      expect(leakLog.errorMessage).not.toContain("sk_secret_sync_123456");
      expect(leakLog.errorMessage).not.toContain("/api/private");
      expect(leakLog.errorMessage).toContain("Bearer [REDACTED]");
      expect(leakLog.errorMessage).toContain("[REDACTED_SUPPLIER_URL]");

      // 7. Manual-pricing product margin erosion auto-disables http SKU without mutating sellingPriceXtr
      await prisma.product.update({
        where: { id: manualProd.id },
        data: { autoSyncPrice: false, sellingPriceXtr: 1000, resaleAuthorized: true, isActive: true }
      });
      httpProducts[0] = { ...httpProducts[0]!, supplierCostDecimal: 12 }; // $12 cost vs $13 gross (1000 * 0.013) -> 7.69% < 12% min margin
      await syncCatalogFromSupplier(prisma, httpAdapter, { actorType: "SYSTEM", actorId: "test-margin" });
      const eroded = await prisma.product.findUniqueOrThrow({ where: { id: manualProd.id } });
      expect(eroded.sellingPriceXtr).toBe(1000);
      expect(eroded.isActive).toBe(false);
      expect(eroded.authorizationNote).toContain("margin fell below minimum floor");
    } finally {
      process.env = prevEnv;
      resetEnvCache();
    }
  });

  it("blocks refunds during active processing/uncertain orders, guards uncertain Telegram refunds, and checks multi-item override", async () => {
    const p1 = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
    const p2 = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-SEC-PROTON-3M" } });
    const user = await upsertTelegramUser(prisma, { telegramId: "63001" });
    await acceptFixtureTerms(prisma, user.id);

    // Order in SUPPLIER_PROCESSING preserves status when refund requested, and admin approval is blocked
    adapter.setFaultMode("uncertain_then_reconcile_fulfilled");
    const uncertainOrder = await createCheckoutOrder(prisma, {
      userId: user.id,
      items: [{ productId: p1.id, quantity: 1 }],
      source: "BOT"
    });
    await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "63001",
      invoicePayload: uncertainOrder.invoicePayload,
      totalAmountXtr: uncertainOrder.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_unc_ref_63001",
      dispatchFulfillment: async (id) => {
        await processOrderFulfillment(prisma, adapter, id);
      }
    });

    const reqUncertain = await requestOrderRefund(prisma, {
      orderId: uncertainOrder.id,
      userId: user.id,
      reason: "Order stuck uncertain"
    });
    const stillUncertain = await prisma.order.findUniqueOrThrow({ where: { id: uncertainOrder.id } });
    expect(stillUncertain.status).toBe("UNCERTAIN");

    await expect(
      processRefundRequest(prisma, {
        refundRequestId: reqUncertain.id,
        adminId: "ops-1",
        adminRole: "OPS_MANAGER",
        approve: true
      })
    ).rejects.toThrow(/reconcile supplier order first/i);

    // Multi-item historical order requires override + failed Telegram refund becomes UNCERTAIN (no retry)
    adapter.setFaultMode("normal");
    const multiOrder = await createCheckoutOrder(prisma, {
      userId: user.id,
      items: [
        { productId: p1.id, quantity: 1 },
        { productId: p2.id, quantity: 1 }
      ],
      source: "MINIAPP"
    });
    await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: "63001",
      invoicePayload: multiOrder.invoicePayload,
      totalAmountXtr: multiOrder.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_multi_live_63001",
      dispatchFulfillment: async (id) => {
        await processOrderFulfillment(prisma, adapter, id);
      }
    });

    const multiRefundReq = await requestOrderRefund(prisma, {
      orderId: multiOrder.id,
      userId: user.id,
      reason: "Test multi item guard"
    });

    await expect(
      processRefundRequest(prisma, {
        refundRequestId: multiRefundReq.id,
        adminId: "ops-1",
        adminRole: "OPS_MANAGER",
        approve: true,
        livePaymentsEnabled: true,
        telegramRefundFn: async () => undefined
      })
    ).rejects.toThrow(/Multi-item historical orders require/);

    await expect(
      processRefundRequest(prisma, {
        refundRequestId: multiRefundReq.id,
        adminId: "ops-1",
        adminRole: "OPS_MANAGER",
        approve: true,
        allowPartialMultiItemOverride: true,
        livePaymentsEnabled: true,
        telegramRefundFn: async () => {
          throw new Error("Telegram timeout");
        }
      })
    ).rejects.toThrow(/Refund outcome uncertain/);

    const uncertainRefund = await prisma.refundRequest.findUniqueOrThrow({
      where: { id: multiRefundReq.id }
    });
    expect(uncertainRefund.status).toBe("UNCERTAIN");
    expect(uncertainRefund.externalConfirmedAt).toBeNull();
    expect(uncertainRefund.externalEvidenceSource).toBeNull();
    expect(uncertainRefund.attemptCount).toBe(1);

    // Re-running an UNCERTAIN refund is blocked
    await expect(
      processRefundRequest(prisma, {
        refundRequestId: multiRefundReq.id,
        adminId: "ops-1",
        adminRole: "OPS_MANAGER",
        approve: true,
        allowPartialMultiItemOverride: true
      })
    ).rejects.toThrow(/cannot be re-run automatically/);

    // Missing or mismatched ledger evidence leaves UNCERTAIN unchanged and payment verified
    const missingLedger = await reconcileRefund(
      prisma,
      { adminId: "ops-1", adminRole: "OPS_MANAGER", refundRequestId: multiRefundReq.id, offset: 0 },
      async () => ({ transactions: [], nextOffset: null })
    );
    expect(missingLedger).toEqual({ outcome: "NOT_CONFIRMED", nextOffset: null });

    const mismatchedLedger = await reconcileRefund(
      prisma,
      { adminId: "ops-1", adminRole: "OPS_MANAGER", refundRequestId: multiRefundReq.id, offset: 0 },
      async () => ({
        transactions: [
          {
            id: "tg_multi_live_63001",
            amount: multiOrder.totalXtr,
            date: Math.floor(Date.now() / 1000),
            receiver: { type: "user", transaction_type: "invoice_payment", user: { id: 999999 } }
          },
          {
            id: "tg_multi_live_63001",
            amount: multiOrder.totalXtr + 5,
            date: Math.floor(Date.now() / 1000),
            receiver: { type: "user", transaction_type: "invoice_payment", user: { id: 63001 } }
          }
        ],
        nextOffset: null
      })
    );
    expect(mismatchedLedger).toEqual({ outcome: "NOT_CONFIRMED", nextOffset: null });

    const stillUnchangedRefund = await prisma.refundRequest.findUniqueOrThrow({
      where: { id: multiRefundReq.id }
    });
    expect(stillUnchangedRefund.status).toBe("UNCERTAIN");
    expect(stillUnchangedRefund.externalConfirmedAt).toBeNull();
    const stillVerifiedPayment = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { telegramPaymentChargeId: "tg_multi_live_63001" }
    });
    expect(stillVerifiedPayment.status).toBe("VERIFIED");
    const stillRefReqOrder = await prisma.order.findUniqueOrThrow({ where: { id: multiOrder.id } });
    expect(stillRefReqOrder.status).toBe("REFUND_REQUESTED");
  });

  it("enforces versioned terms publication RBAC, seed safety, blocked-user guards, and simulated vs genuine payment rules", async () => {
    const current = await getCurrentTerms(prisma);
    expect(current.version).toBe("2026-12-02");

    // Non-owner cannot publish
    await expect(
      publishTerms(prisma, {
        adminId: "analyst-1",
        adminRole: "ANALYST",
        expectedRevisionId: current.id,
        text: `${current.text}\nUnauthorized attempt`,
        reason: "Unauthorized edit"
      })
    ).rejects.toThrow(ForbiddenError);

    // Owner malformed, unchanged, and stale expectedRevisionId rejections
    await expect(
      publishTerms(prisma, {
        adminId: "owner-1",
        adminRole: "SUPER_ADMIN",
        expectedRevisionId: current.id,
        text: "Too short",
        reason: "Valid reason length"
      })
    ).rejects.toMatchObject({ code: "INVALID_TERMS" });

    await expect(
      publishTerms(prisma, {
        adminId: "owner-1",
        adminRole: "SUPER_ADMIN",
        expectedRevisionId: current.id,
        text: current.text,
        reason: "Valid reason length"
      })
    ).rejects.toMatchObject({ code: "UNCHANGED_TERMS" });

    await expect(
      publishTerms(prisma, {
        adminId: "owner-1",
        adminRole: "SUPER_ADMIN",
        expectedRevisionId: "stale-rev-id",
        text: `${current.text}\nStale revision test`,
        reason: "Valid reason length"
      })
    ).rejects.toMatchObject({ code: "TERMS_CHANGED" });

    // Owner publishes new revision; previous revision remains immutable; re-seeding preserves published revision
    const v2 = await publishTerms(prisma, {
      adminId: "owner-1",
      adminRole: "SUPER_ADMIN",
      expectedRevisionId: current.id,
      text: `${current.text}\nPublished v2 clause`,
      reason: "Owner P04 legal test publication"
    });
    expect(v2.publishedAt).not.toBeNull();
    expect((await prisma.termsRevision.findUniqueOrThrow({ where: { id: current.id } })).text).toBe(current.text);

    await Promise.all([seedDatabase(prisma), seedDatabase(prisma)]);
    expect((await getCurrentTerms(prisma)).id).toBe(v2.id);
    expect(await prisma.termsAcceptance.count()).toBe(0);

    // Blocked user cannot accept terms
    const blocked = await upsertTelegramUser(prisma, { telegramId: "64001", username: "blocked_p04" });
    await prisma.user.update({ where: { id: blocked.id }, data: { isBlocked: true } });
    await expect(
      acceptCurrentTerms(prisma, { userId: blocked.id, revisionId: v2.id, source: "MINIAPP" })
    ).rejects.toMatchObject({ code: "USER_BLOCKED" });

    // Simulated payment blocks stale unapproved invoice after terms change, while genuine settlement still records
    const product = await prisma.product.findUniqueOrThrow({ where: { sku: "TV-DEV-JETBRAINS-1M" } });
    const simUser = await upsertTelegramUser(prisma, { telegramId: "64002", username: "sim_p04" });
    await acceptCurrentTerms(prisma, { userId: simUser.id, revisionId: v2.id, source: "MINIAPP" });
    const staleSimOrder = await createCheckoutOrder(prisma, {
      userId: simUser.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "MINIAPP"
    });
    const realUser = await upsertTelegramUser(prisma, { telegramId: "64003", username: "real_p04" });
    await acceptCurrentTerms(prisma, { userId: realUser.id, revisionId: v2.id, source: "BOT" });
    const realOrder = await createCheckoutOrder(prisma, {
      userId: realUser.id,
      items: [{ productId: product.id, quantity: 1 }],
      source: "BOT"
    });

    const v3 = await publishTerms(prisma, {
      adminId: "owner-1",
      adminRole: "SUPER_ADMIN",
      expectedRevisionId: v2.id,
      text: `${v2.text}\nPublished v3 clause`,
      reason: "Owner P04 post-order publish"
    });
    await acceptCurrentTerms(prisma, { userId: simUser.id, revisionId: v3.id, source: "MINIAPP" });
    await expect(
      simulateDevPaymentForOrder(prisma, { orderId: staleSimOrder.id, telegramId: simUser.telegramId })
    ).rejects.toMatchObject({ code: "INVOICE_TERMS_OUTDATED" });

    // Genuine payment delivery must still record for realUser without re-accepting v3 (held via live/claim policy when applicable)
    const genuinePay = await verifyAndRecordSuccessfulPayment(prisma, {
      telegramId: realUser.telegramId,
      invoicePayload: realOrder.invoicePayload,
      totalAmountXtr: realOrder.totalXtr,
      currency: "XTR",
      telegramPaymentChargeId: "tg_p04_genuine_post_publish"
    });
    expect(genuinePay.alreadyProcessed).toBe(false);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: realOrder.id } })).acceptedTermsVersion).toBe(
      v2.version
    );

    // Tampered BusinessSetting vs archive fails closed for both seed and terms lookups
    await prisma.businessSetting.update({ where: { id: "default" }, data: { termsText: "Tampered unarchived text" } });
    await expect(getCurrentTerms(prisma)).rejects.toBeInstanceOf(TermsError);
    await expect(seedDatabase(prisma)).rejects.toThrow(/Terms settings and archive mismatch/);
  });

  it("enforces completeness gate, http Math.min unit cost cap, 429 UNCERTAIN non-retry, and reconcileOrderWithSupplier safety guards", async () => {
    const prevEnv = { ...process.env };
    try {
      const cat = await prisma.category.upsert({
        where: { slug: "stock-lara-p05" },
        update: {},
        create: { slug: "stock-lara-p05", name: "Live Test Category", isActive: true }
      });
      const httpProd = await prisma.product.create({
        data: {
          sku: "SL-P05-LIVE-CAP",
          supplierProductId: "p05_live_sku",
          supplierSource: "http",
          categoryId: cat.id,
          title: "Live Guard SKU",
          slug: "sl-p05-live-cap",
          shortDescription: "Test SKU",
          description: "Test SKU",
          supplierCostDecimal: 4,
          supplierCurrency: "USD",
          supplierStock: 5,
          supplierStockUnlimited: false,
          deliveryMode: "INSTANT",
          sellingPriceXtr: 700, // gross ~ $9.10 -> marginFloorCost(12%) ~ $8.008; Math.min(4, 8.008) = $4!
          resaleAuthorized: true,
          isActive: true
        }
      });

      const user = await upsertTelegramUser(prisma, { telegramId: "64501", username: "p05_live_buyer" });
      await acceptFixtureTerms(prisma, user.id);

      process.env.SUPPLIER_ADAPTER_MODE = "http";
      process.env.SUPPLIER_API_DOCS_VERIFIED = "true";
      process.env.SUPPLIER_LIVE_CONTRACT_CONFIRMED = "true";
      process.env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED = "false";
      process.env.ENABLE_LIVE_SUPPLIER_PURCHASES = "false";
      process.env.SUPPLIER_CURRENCY = "USD";
      process.env.SUPPLIER_BALANCE_JSON_PATH = "balance";
      process.env.SUPPLIER_CONNECTION_CODE = `conn_${Buffer.from(
        JSON.stringify({ k: "sk_test_p05_live_0123456789", u: "https://larastock.store/api/p05" })
      ).toString("base64")}`;
      resetEnvCache();

      await prisma.businessSetting.update({
        where: { id: "default" },
        data: { liveSupplierPurchasesEnabled: true, supplierFxToUsd: 1, minProfitMarginPct: 12, xtrUsdPayoutRate: 0.013 }
      });

      let postCount = 0;
      let getOrderCount = 0;
      let liveSupplierPrice = 6; // Above snapshot $4, even though still within margin cap $8.008
      let purchaseHttpStatus = 429;
      const liveHttpAdapter = new StockLaraAdapter({
        credentials: { baseUrl: "https://larastock.store/api/p05", apiKey: "sk_test_p05_live_0123456789" },
        docsVerified: true,
        livePurchasesEnabled: true,
        contractConfirmed: true,
        currency: "USD",
        balanceJsonPath: "balance",
        timeoutMs: 2000,
        rateLimitRps: 50,
        fetcher: async (input, init) => {
          const url = String(input);
          if (url.endsWith("/product/p05_live_sku")) {
            return new Response(
              JSON.stringify({
                success: true,
                product: { id: "p05_live_sku", your_price: liveSupplierPrice, stock: 5, is_manual: false }
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }
          if (url.endsWith("/balance")) {
            return new Response(JSON.stringify({ balance: 100 }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            });
          }
          if (url.endsWith("/purchase") && init?.method === "POST") {
            postCount++;
            return new Response(JSON.stringify({ error: "Rate limited" }), {
              status: purchaseHttpStatus,
              headers: { "Content-Type": "application/json" }
            });
          }
          if (url.includes("/order/")) {
            getOrderCount++;
            return new Response(JSON.stringify({ status: "pending_manual" }), { status: 200 });
          }
          return new Response("{}", { status: 404 });
        }
      });

      // 1. SUPPLIER_CATALOG_COMPLETE_CONFIRMED=false blocks live POST inside processOrderFulfillment even for PAID_VERIFIED orders
      const incompleteOrder = await createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: httpProd.id, quantity: 1 }],
        source: "MINIAPP"
      });
      await prisma.paymentTransaction.create({
        data: {
          orderId: incompleteOrder.id,
          amountXtr: incompleteOrder.totalXtr,
          status: "VERIFIED",
          telegramPaymentChargeId: "tg_p05_incomplete",
          idempotencyKey: "idem-p05-incomplete",
          verifiedAt: new Date()
        }
      });
      await prisma.order.update({
        where: { id: incompleteOrder.id },
        data: { status: "PAID_VERIFIED", paidAt: new Date(), requiresManualReview: false }
      });
      const gateBlockedRes = await processOrderFulfillment(prisma, liveHttpAdapter, incompleteOrder.id);
      expect(gateBlockedRes.status).toBe("FAILED");
      expect(postCount).toBe(0);

      // 2. With live env gates, fresh http sync, and heartbeat satisfied, Math.min($4, $8.008) refuses $6 live price rise with 0 POSTs
      process.env.ENABLE_LIVE_PAYMENTS = "true";
      process.env.ENABLE_LIVE_SUPPLIER_PURCHASES = "true";
      process.env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED = "true";
      process.env.QUEUE_MODE = "bullmq";
      resetEnvCache();
      await prisma.businessSetting.update({
        where: { id: "default" },
        data: { livePaymentsEnabled: true, liveSupplierPurchasesEnabled: true }
      });
      await prisma.supplierSyncLog.create({
        data: {
          adapterMode: "http",
          status: "SUCCEEDED",
          productsSynced: 1,
          supplierBalanceUsd: 100,
          finishedAt: new Date()
        }
      });
      await prisma.workerHeartbeat.upsert({
        where: { id: "worker-primary" },
        update: { service: "tindiovault-worker", lastSeenAt: new Date() },
        create: { id: "worker-primary", service: "tindiovault-worker", lastSeenAt: new Date() }
      });

      const capOrder = await createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: httpProd.id, quantity: 1 }],
        source: "MINIAPP"
      });
      expect(
        (
          await validatePreCheckout(prisma, {
            telegramId: user.telegramId,
            invoicePayload: capOrder.invoicePayload,
            totalAmountXtr: capOrder.totalXtr,
            currency: "XTR",
            preCheckoutQueryId: "pq_p05_cap"
          })
        ).ok
      ).toBe(true);
      await verifyAndRecordSuccessfulPayment(prisma, {
        telegramId: user.telegramId,
        invoicePayload: capOrder.invoicePayload,
        totalAmountXtr: capOrder.totalXtr,
        currency: "XTR",
        telegramPaymentChargeId: "tg_p05_cap_order"
      });
      const capRes = await processOrderFulfillment(prisma, liveHttpAdapter, capOrder.id);
      expect(capRes.status).toBe("FAILED");
      expect(capRes.reason).toContain("COST_CHANGED");
      expect(postCount).toBe(0);

      // 3. Valid $4 live price receiving 429 on POST marks UNCERTAIN with exactly 1 POST and refuses automatic retry
      liveSupplierPrice = 4;
      purchaseHttpStatus = 429;
      const rateLimitOrder = await createCheckoutOrder(prisma, {
        userId: user.id,
        items: [{ productId: httpProd.id, quantity: 1 }],
        source: "MINIAPP"
      });
      expect(
        (
          await validatePreCheckout(prisma, {
            telegramId: user.telegramId,
            invoicePayload: rateLimitOrder.invoicePayload,
            totalAmountXtr: rateLimitOrder.totalXtr,
            currency: "XTR",
            preCheckoutQueryId: "pq_p05_429"
          })
        ).ok
      ).toBe(true);
      await verifyAndRecordSuccessfulPayment(prisma, {
        telegramId: user.telegramId,
        invoicePayload: rateLimitOrder.invoicePayload,
        totalAmountXtr: rateLimitOrder.totalXtr,
        currency: "XTR",
        telegramPaymentChargeId: "tg_p05_429_order"
      });
      const uncertainRes = await processOrderFulfillment(prisma, liveHttpAdapter, rateLimitOrder.id);
      expect(uncertainRes.status).toBe("UNCERTAIN");
      expect(postCount).toBe(1);
      const retryBlocked = await processOrderFulfillment(prisma, liveHttpAdapter, rateLimitOrder.id);
      expect(retryBlocked.status).toBe("UNCERTAIN");
      expect(postCount).toBe(1);

      // 4. reconcileOrderWithSupplier provenance mismatch (http item reconciled with mock adapter) fails closed with 0 reads
      const mockAdapter = new MockStockLaraAdapter();
      const provMismatch = await reconcileOrderWithSupplier(prisma, mockAdapter, rateLimitOrder.id);
      expect(provMismatch.reconciled).toBe(false);
      expect(provMismatch.message).toContain("provenance");
      expect(getOrderCount).toBe(0);

      // 5. Multi-item historical http order fails closed in reconcileOrderWithSupplier with 0 GET /order calls
      const multiHttpOrder = await prisma.order.create({
        data: {
          orderNumber: "TV-P05-MULTI-HTTP",
          userId: user.id,
          status: "UNCERTAIN",
          source: "MINIAPP",
          totalXtr: 1400,
          xtrUsdPayoutRate: 0.013,
          estimatedGrossUsd: 18.2,
          estimatedSupplierCostUsd: 8,
          estimatedProfitUsd: 10.2,
          invoicePayload: "inv-p05-multi",
          idempotencyKey: "idem-p05-multi",
          supplierOrderId: "sl_multi_ref",
          items: {
            create: [
              {
                productId: httpProd.id,
                productTitleSnapshot: "A",
                skuSnapshot: "A",
                deliveryModeSnapshot: "INSTANT",
                quantity: 1,
                unitPriceXtr: 700,
                unitSupplierCostUsd: 4,
                lineTotalXtr: 700
              },
              {
                productId: httpProd.id,
                productTitleSnapshot: "B",
                skuSnapshot: "B",
                deliveryModeSnapshot: "INSTANT",
                quantity: 1,
                unitPriceXtr: 700,
                unitSupplierCostUsd: 4,
                lineTotalXtr: 700
              }
            ]
          }
        }
      });
      const multiRec = await reconcileOrderWithSupplier(prisma, liveHttpAdapter, multiHttpOrder.id);
      expect(multiRec.reconciled).toBe(false);
      expect(multiRec.message).toContain("Multi-item");
      expect(getOrderCount).toBe(0);

      // 6. Duplicate non-null supplierOrderId across two orders holds cleanly without calling GET /order
      await prisma.order.update({
        where: { id: rateLimitOrder.id },
        data: { supplierOrderId: "sl_shared_dup_ref" }
      });
      await prisma.order.create({
        data: {
          orderNumber: "TV-P05-DUP-REF",
          userId: user.id,
          status: "FULFILLED",
          source: "MINIAPP",
          totalXtr: 700,
          xtrUsdPayoutRate: 0.013,
          estimatedGrossUsd: 9.1,
          estimatedSupplierCostUsd: 4,
          estimatedProfitUsd: 5.1,
          invoicePayload: "inv-p05-dup-ref",
          idempotencyKey: "idem-p05-dup-ref",
          supplierOrderId: "sl_shared_dup_ref",
          items: {
            create: {
              productId: httpProd.id,
              productTitleSnapshot: "A",
              skuSnapshot: "A",
              deliveryModeSnapshot: "INSTANT",
              quantity: 1,
              unitPriceXtr: 700,
              unitSupplierCostUsd: 4,
              lineTotalXtr: 700
            }
          }
        }
      });
      const dupRec = await reconcileOrderWithSupplier(prisma, liveHttpAdapter, rateLimitOrder.id);
      expect(dupRec.reconciled).toBe(false);
      expect(dupRec.message).toContain("Duplicate supplier order reference");
      expect(getOrderCount).toBe(0);
    } finally {
      process.env = prevEnv;
      resetEnvCache();
    }
  });
});
