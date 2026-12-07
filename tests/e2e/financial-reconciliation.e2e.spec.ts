import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";

async function login(page: Page, email: string, password: string) {
  await page.goto("/admin/login");
  await page.getByLabel("Operator Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign In to Console/i }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

test("financial reconciliation rejects unauthenticated, unauthorized and fabricated evidence", async ({
  page,
  browser,
  request
}) => {
  const endpoints = [
    "/api/admin/refunds/missing/reconcile",
    "/api/admin/orders/missing/payment-reconcile",
    "/api/admin/orders/duplicate-payment/reconcile"
  ];
  for (const endpoint of endpoints) {
    expect((await request.post(endpoint, { data: {} })).status()).toBe(401);
  }
  await login(page, "admin@tindiovault.local", "ChangeMe!DevOnly123"); // existing disposable seed
  const email = `p03-${randomUUID()}@example.test`;
  const password = `Fixture-${randomUUID()}`;
  const created = await page.request.post("/api/admin/users", {
    data: { email, password, name: "P03 analyst", role: "ANALYST" }
  });
  expect(created.ok()).toBe(true);
  const { user } = (await created.json()) as { user: { id: string } };
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3100" });
  try {
    const analyst = await context.newPage();
    await login(analyst, email, password);
    for (const endpoint of endpoints) {
      expect((await analyst.request.post(endpoint, { data: {} })).status()).toBe(403);
    }
    const invalid = await page.request.post(endpoints[0]!, { data: { offset: -1 } });
    expect(invalid.status()).toBe(400);
    expect(invalid.headers()["cache-control"]).toContain("no-store");
    expect(
      (await page.request.post(endpoints[0]!, { data: { offset: 0, confirmed: true, source: "TELEGRAM_ACK" } })).status()
    ).toBe(400);
    expect(
      (await page.request.post(endpoints[1]!, { data: { offset: 0, paid: true, chargeId: "fake" } })).status()
    ).toBe(400);
    const missing = await page.request.post(endpoints[0]!, { data: { offset: 0 } });
    expect(missing.status()).toBe(409);

    // Real unresolved unpaid order stays unchanged when Telegram ledger read flag is disabled
    const devRes = await page.request.post("/api/miniapp/dev-session", {
      data: { telegramId: "9900889901", username: "p03_e2e_ledger_disabled" }
    });
    expect(devRes.ok()).toBe(true);
    const { initData } = (await devRes.json()) as { initData: string };
    const custHeaders = { "X-Telegram-Init-Data": initData };
    expect((await acceptFixtureTermsHttp(page.request, custHeaders)).ok()).toBe(true);
    const prodJson = (await (await page.request.get("/api/miniapp/products?inStock=true", { headers: custHeaders })).json()) as {
      items: Array<{ id: string; sellingPriceXtr: number }>;
    };
    const item = prodJson.items[0]!;
    const checkout = await page.request.post("/api/miniapp/checkout", {
      headers: custHeaders,
      data: {
        items: [{ productId: item.id, quantity: 1 }],
        expectedTotalXtr: item.sellingPriceXtr,
        idempotencyKey: `p03-unpaid-${randomUUID()}`
      }
    });
    expect(checkout.ok()).toBe(true);
    const { order } = (await checkout.json()) as { order: { id: string; orderNumber: string } };
    const disabledReconcile = await page.request.post(`/api/admin/orders/${order.id}/payment-reconcile`, {
      data: { offset: 0 }
    });
    expect(disabledReconcile.status()).toBe(409);
    const ordersJson = (await (await page.request.get("/api/admin/orders?status=AWAITING_PAYMENT")).json()) as {
      orders: Array<{ id: string; status: string; paidAt: string | null }>;
    };
    const stillUnpaid = ordersJson.orders.find((o) => o.id === order.id);
    expect(stillUnpaid?.status).toBe("AWAITING_PAYMENT");
    expect(stillUnpaid?.paidAt).toBeNull();
  } finally {
    await context.close();
    await page.request.patch("/api/admin/users", { data: { userId: user.id, isActive: false } });
  }
});

test("reconciliation UI renders unresolved/confirmed refund receipts, missing evidence holds, and note-only guard without calling /process", async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page, "admin@tindiovault.local", "ChangeMe!DevOnly123");

  let processPostCalls = 0;
  let refundsListCalls = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/api/admin/refunds/") && req.url().includes("/process")) {
      processPostCalls += 1;
    }
  });

  await page.route("**/api/admin/orders?*", (route) =>
    route.fulfill({
      json: {
        ok: true,
        orders: [
          {
            id: "ord-p03-approved-wait",
            orderNumber: "TV-P03-WAIT-01",
            status: "AWAITING_PAYMENT",
            source: "BOT",
            totalXtr: 150,
            estimatedProfitUsd: "0.35",
            realizedSupplierCostUsd: null,
            realizedProfitUsd: null,
            requiresManualReview: true,
            failureReason: null,
            supplierOrderId: null,
            preCheckoutApprovedAt: "2026-12-07T01:00:00.000Z",
            paidAt: null,
            expiresAt: null,
            createdAt: "2026-12-07T00:59:00.000Z",
            user: { telegramId: "88001122", username: "p03_wait_demo" },
            items: [
              { id: "i1", productTitleSnapshot: "Mock Voucher", deliveryModeSnapshot: "INSTANT", quantity: 1 }
            ],
            supplierAttempts: []
          }
        ],
        duplicateReviews: [
          {
            telegramChargeId: "tg-dup-fixture-1",
            orderId: "ord-p03-dup-parent",
            telegramId: "88001122",
            amountXtr: 150,
            createdAt: "2026-12-07T01:05:00.000Z"
          }
        ]
      }
    })
  );

  await page.route("**/api/admin/refunds", (route) => {
    refundsListCalls += 1;
    return route.fulfill({
      json: {
        ok: true,
        refunds: [
          {
            id: "ref-p03-uncertain",
            status: "UNCERTAIN",
            requestedXtr: 150,
            reason: "Synthetic uncertain refund awaiting ledger proof",
            externalRefundError: "Telegram refund outcome uncertain. Check transaction ledger before any further action.",
            refundClaimedAt: "2026-12-07T01:10:00.000Z",
            externalConfirmedAt: null,
            externalEvidenceSource: null,
            createdAt: "2026-12-07T01:09:00.000Z",
            order: { orderNumber: "TV-P03-REF-UNC", status: "REFUND_REQUESTED" },
            user: { telegramId: "88001122", username: "p03_ref_unc" }
          },
          {
            id: "ref-p03-confirmed",
            status: "PROCESSING",
            requestedXtr: 200,
            reason: "Synthetic externally confirmed refund awaiting local accounting",
            externalRefundError: null,
            refundClaimedAt: "2026-12-07T01:11:00.000Z",
            externalConfirmedAt: "2026-12-07T01:12:00.000Z",
            externalEvidenceSource: "TELEGRAM_ACK",
            createdAt: "2026-12-07T01:10:30.000Z",
            order: { orderNumber: "TV-P03-REF-ACK", status: "REFUND_REQUESTED" },
            user: { telegramId: "88001123", username: "p03_ref_ack" }
          }
        ]
      }
    });
  });

  await page.route("**/api/admin/refunds/ref-p03-uncertain/reconcile", (route) =>
    route.fulfill({ json: { ok: true, result: { outcome: "NOT_CONFIRMED", nextOffset: 100 } } })
  );

  await page.route("**/api/admin/orders/duplicate-payment/reconcile", (route) =>
    route.fulfill({
      json: {
        ok: true,
        result: { outcome: "NOT_CONFIRMED", incomingNextOffset: 100, outgoingNextOffset: 100 }
      }
    })
  );

  try {
    // 1. Orders view: duplicate review ledger panel + approved awaiting checkout detail modal
    await page.getByRole("navigation", { name: "Admin sidebar" }).getByRole("button", { name: "Orders & Review", exact: true }).click();
    await expect(page.getByText("Duplicate Telegram Payment Reviews (1)")).toBeVisible();
    await expect(page.getByText(/Approved awaiting confirmation/)).toBeVisible();
    await page.screenshot({ path: "test-results/phase-p03/p03-orders-duplicates-desktop-1280.png", fullPage: true });

    await page.getByRole("button", { name: "Inspect" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Order TV-P03-WAIT-01")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Mark Reviewed" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Save Note Only" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Check Telegram ledger" })).toBeVisible();
    await page.screenshot({ path: "test-results/phase-p03/p03-order-inspect-desktop-1280.png" });
    await page.keyboard.press("Escape");

    // 2. Refunds view: unresolved + externally confirmed cards + NOT_CONFIRMED retention message
    await page.getByRole("navigation", { name: "Admin sidebar" }).getByRole("button", { name: "Refunds", exact: true }).click();
    await expect(page.getByText("TV-P03-REF-UNC")).toBeVisible();
    await expect(page.getByText("Confirmed externally · awaiting local accounting")).toBeVisible();
    await expect(page.getByRole("button", { name: "Finish accounting" })).toBeVisible();

    await page.getByRole("button", { name: "Check Telegram ledger" }).click();
    await expect(
      page.getByText(
        "No matching evidence on these pages. This is not proof of failure. Keep the financial hold; investigate another page or contact Telegram support."
      )
    ).toBeVisible();
    await expect(page.getByLabel("Ledger offset")).toHaveValue("100");
    expect(processPostCalls).toBe(0);
    expect(refundsListCalls).toBeGreaterThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/phase-p03/p03-refunds-reconcile-desktop-1280.png", fullPage: true });

    // Mobile 390px layout & overflow verification
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/phase-p03/p03-refunds-reconcile-mobile-390.png", fullPage: true });

    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Mobile admin navigation" }).getByRole("button", { name: "Orders & Review", exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/phase-p03/p03-orders-duplicates-mobile-390.png", fullPage: true });
    expect(processPostCalls).toBe(0);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});
