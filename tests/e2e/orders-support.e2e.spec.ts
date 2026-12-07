import { expect, test } from "@playwright/test";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";

const orderId = "phase06-fixture-order";
const fixtureOrder = {
  id: orderId, orderNumber: "TV-PHASE06-FIXTURE", status: "FULFILLED", source: "MINIAPP",
  totalXtr: 125, failureReason: "INTERNAL_FIXTURE_NEVER_SHOW", createdAt: "2026-12-06T00:00:00Z",
  paidAt: "2026-12-06T00:01:00Z", fulfilledAt: "2026-12-06T00:02:00Z",
  items: [{ id: "fixture-item", productTitleSnapshot: "Fixture software voucher", skuSnapshot: "FIX-1", deliveryModeSnapshot: "INSTANT", quantity: 1, unitPriceXtr: 125, lineTotalXtr: 125 }],
  delivery: { id: "fixture-delivery", deliverySummary: "Fixture delivery", deliveredAt: "2026-12-06T00:02:00Z" }, refundRequests: []
};

test("purchase library filters, private copy failure and linked support", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.route("https://telegram.org/js/telegram-web-app.js*", route => route.abort());
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("fixture denied"); } } });
  });
  await page.route("**/api/miniapp/orders", route => route.fulfill({ json: { ok: true, orders: [fixtureOrder] } }));
  await page.route(`**/api/miniapp/orders/${orderId}/delivery`, route => route.fulfill({ json: { ok: true, delivery: { orderNumber: fixtureOrder.orderNumber, deliverySummary: "Fixture delivery", payload: { items: [{ title: "Fixture voucher", sku: "FIX-1", delivery: { code: "MOCK-PHASE06-ONLY" } }] } } } }));
  try {
    await page.goto("/miniapp");
    await page.getByRole("navigation", { name: "Storefront navigation" }).getByRole("button", { name: "Orders" }).click();
    const article = page.getByRole("article", { name: `Order ${fixtureOrder.orderNumber}` });
    await expect(article.getByText("Delivered", { exact: true })).toBeVisible();
    await expect(page.getByText("INTERNAL_FIXTURE_NEVER_SHOW")).toHaveCount(0);
    await page.getByLabel("Search orders").fill("no-match");
    await expect(page.getByText("No orders match these filters.")).toBeVisible();
    await page.getByLabel("Search orders").fill("Fixture software");
    await article.getByRole("button", { name: "Reveal Key / Delivery" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/MOCK-PHASE06-ONLY/)).toBeVisible();
    await dialog.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(dialog.getByText("Could not copy. Select the text manually.")).toBeVisible();
    await dialog.getByRole("button", { name: "Hide delivery" }).click();
    await expect(page.getByText(/MOCK-PHASE06-ONLY/)).toHaveCount(0);
    await article.getByRole("button", { name: "Get help with this order" }).click();
    await expect(page.getByText(`Related order: ${fixtureOrder.orderNumber}`)).toBeVisible();
    await expect(page.getByLabel("Topic")).toHaveValue("DELIVERY");
    await page.getByLabel("Subject").fill("Fixture question");
    await page.getByLabel("Details").fill("Please check this fixture order.");
    let linked: unknown;
    await page.route("**/api/miniapp/support", async route => {
      if (route.request().method() !== "POST") return route.continue();
      linked = route.request().postDataJSON().orderId;
      await route.fulfill({ json: { ok: true, ticket: { id: "fixture-ticket", ticketNumber: "SUP-PHASE06" } } });
    });
    await page.getByRole("button", { name: "Submit Ticket" }).click();
    await expect(page.getByText("Support ticket SUP-PHASE06 created")).toBeVisible();
    expect(linked).toBe(orderId);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("customer order data is minimized and another customer's order cannot be linked", async ({ request }) => {
  const auth = async (telegramId: string) => {
    const signed = await request.post("/api/miniapp/dev-session", { data: { telegramId, username: `test_${telegramId}` } });
    expect(signed.ok()).toBe(true);
    return { "X-Telegram-Init-Data": (await signed.json()).initData as string };
  };
  const owner = await auth("9900667701");
  const other = await auth("9900667702");
  expect((await acceptFixtureTermsHttp(request, owner)).ok()).toBe(true);
  const catalog = await request.get("/api/miniapp/products?inStock=true", { headers: owner });
  const { items } = await catalog.json();
  const item = items.find((p: { stockUnlimited: boolean }) => p.stockUnlimited) ?? items[0];
  expect(item).toBeTruthy();
  const created = await request.post("/api/miniapp/checkout", { headers: owner, data: { items: [{ productId: item.id, quantity: 1 }], expectedTotalXtr: item.sellingPriceXtr, idempotencyKey: "phase06-private-order-01" } });
  expect(created.ok()).toBe(true);
  const { order } = await created.json();
  expect(order.items[0]).not.toHaveProperty("unitSupplierCostUsd");
  const list = await request.get("/api/miniapp/orders", { headers: owner });
  expect(list.ok()).toBe(true);
  expect(list.headers()["cache-control"]).toContain("no-store");
  const row = (await list.json()).orders.find((o: { id: string }) => o.id === order.id);
  expect(row).toBeTruthy();
  for (const field of ["invoicePayload", "idempotencyKey", "estimatedSupplierCostUsd", "estimatedProfitUsd"]) expect(row).not.toHaveProperty(field);
  expect(row.items[0]).not.toHaveProperty("unitSupplierCostUsd");
  const body = { orderId: order.id, category: "DELIVERY", subject: "Fixture help", message: "Please check my fixture order." };
  const denied = await request.post("/api/miniapp/support", { headers: other, data: body });
  expect(denied.status()).toBe(400);
  expect((await denied.json()).error.message).toBe("Order not found");
  const allowed = await request.post("/api/miniapp/support", { headers: owner, data: body });
  expect(allowed.ok()).toBe(true);
  const ownTickets = await request.get("/api/miniapp/support", { headers: owner });
  // Verify by returned ID, not by any shared subject from another fixture.
  const ticketId = (await allowed.json()).ticket.id;
  const mine = (await ownTickets.json()).tickets.find((t: { id: string }) => t.id === ticketId);
  expect(mine).toBeTruthy();
  expect(mine.messages[0]).not.toHaveProperty("senderId");
  const foreignTickets = await request.get("/api/miniapp/support", { headers: other });
  expect((await foreignTickets.json()).tickets.some((t: { id: string }) => t.id === ticketId)).toBe(false);
});

test("stale accepted terms version blocks purchase until re-accepted", async ({ page }) => {
  const signed = await page.request.post("/api/miniapp/dev-session", { data: { telegramId: "9900667703", username: "terms_fixture_06" } });
  expect(signed.ok()).toBe(true);
  const { initData } = (await signed.json()) as { initData: string };
  await page.route("https://telegram.org/js/telegram-web-app.js*", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.Telegram = { WebApp: { initData: ${JSON.stringify(initData)}, colorScheme: 'light', ready() {}, expand() {} } };`
  }));
  let currentAccepted = false;
  await page.route("**/api/miniapp/bootstrap", async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: {
        ...body,
        user: {
          ...body.user,
          acceptedTermsAt: body.user.acceptedTermsAt ?? "2026-01-01T00:00:00.000Z",
          acceptedTermsVersion: currentAccepted ? body.brand.termsVersion : "2025-01-01-stale"
        }
      }
    });
  });
  await page.route("**/api/miniapp/terms/accept", async route => {
    const response = await route.fetch();
    if (response.ok()) currentAccepted = true;
    await route.fulfill({ response });
  });
  try {
    await page.goto("/miniapp");
    await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
    await page.getByRole("button", { name: "Open customer profile" }).click();
    await expect(page.getByText("Current terms not accepted")).toBeVisible();
    await expect(page.getByText("Recent orders (up to 30)")).toBeVisible();
    await page.getByRole("button", { name: "Close modal" }).click();

    const nav = page.getByRole("navigation", { name: "Storefront navigation" });
    await nav.getByRole("button", { name: "Catalog" }).click();
    await page.getByRole("button", { name: "JetBrains All Products Pack — 1 Month Voucher", exact: true }).click();
    await expect(page.getByRole("button", { name: "Buy with Stars" })).toBeDisabled();
    await expect(page.getByText("Add the product to your cart to review and explicitly accept the terms before buying.")).toBeVisible();
    await page.getByRole("button", { name: "Add to Cart" }).click();

    await nav.getByRole("button", { name: /^Cart/ }).click();
    await expect(page.getByRole("button", { name: "Accept Terms" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Checkout/ })).toBeDisabled();
    await page.getByRole("button", { name: "Accept Terms" }).click();
    await expect(page.getByText("Terms & Conditions accepted")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Checkout/ })).toBeEnabled();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("supports clipboard copy, visibility dismissal, fallback statuses, manual delivery, refund badge, and 8 responsive widths", async ({ page }) => {
  await page.route("https://telegram.org/js/telegram-web-app.js*", route => route.abort());
  await page.addInitScript(() => {
    const win = window as unknown as { __copiedTexts?: string[] };
    win.__copiedTexts = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          win.__copiedTexts?.push(text);
        }
      }
    });
  });

  const fixtureOrders = [
    {
      id: "ord-manual", orderNumber: "TV-PHASE06-MANUAL", status: "SUPPLIER_PROCESSING", source: "MINIAPP",
      totalXtr: 180, failureReason: null, createdAt: "2026-12-06T00:00:00Z",
      paidAt: "2026-12-06T00:01:00Z", fulfilledAt: null,
      items: [{ id: "m-1", productTitleSnapshot: "Manual Concierge Activation", skuSnapshot: "MAN-1", deliveryModeSnapshot: "MANUAL", quantity: 1, unitPriceXtr: 180, lineTotalXtr: 180 }],
      delivery: null, refundRequests: []
    },
    {
      id: "ord-refund", orderNumber: "TV-PHASE06-REFUND", status: "REFUND_REQUESTED", source: "MINIAPP",
      totalXtr: 250, failureReason: null, createdAt: "2026-12-06T00:02:00Z",
      paidAt: "2026-12-06T00:03:00Z", fulfilledAt: "2026-12-06T00:04:00Z",
      items: [{ id: "r-1", productTitleSnapshot: "Refunded Pack Voucher", skuSnapshot: "REF-1", deliveryModeSnapshot: "INSTANT", quantity: 1, unitPriceXtr: 250, lineTotalXtr: 250 }],
      delivery: null, refundRequests: [{ id: "rf-1", status: "PENDING", requestedXtr: 250 }]
    },
    {
      id: "ord-unknown", orderNumber: "TV-PHASE06-UNKNOWN", status: "FUTURE_UNKNOWN_STATE", source: "MINIAPP",
      totalXtr: 310, failureReason: null, createdAt: "2026-12-06T00:05:00Z",
      paidAt: null, fulfilledAt: null,
      items: [{ id: "u-1", productTitleSnapshot: "Future Status Voucher", skuSnapshot: "UNK-1", deliveryModeSnapshot: "UNKNOWN", quantity: 1, unitPriceXtr: 310, lineTotalXtr: 310 }],
      delivery: { id: "d-unk", deliverySummary: "Non-fulfilled should hide reveal", deliveredAt: "2026-12-06T00:06:00Z" },
      refundRequests: []
    },
    {
      id: "ord-fulfilled-copy", orderNumber: "TV-PHASE06-COPY", status: "FULFILLED", source: "MINIAPP",
      totalXtr: 320, failureReason: null, createdAt: "2026-12-06T00:07:00Z",
      paidAt: "2026-12-06T00:07:30Z", fulfilledAt: "2026-12-06T00:08:00Z",
      items: [{ id: "c-1", productTitleSnapshot: "Copyable Delivered Voucher", skuSnapshot: "CPY-1", deliveryModeSnapshot: "INSTANT", quantity: 1, unitPriceXtr: 320, lineTotalXtr: 320 }],
      delivery: { id: "d-copy", deliverySummary: "Mock delivery copy", deliveredAt: "2026-12-06T00:08:00Z" },
      refundRequests: []
    }
  ];

  await page.route("**/api/miniapp/orders", route => route.fulfill({ json: { ok: true, orders: fixtureOrders } }));
  await page.route("**/api/miniapp/orders/ord-fulfilled-copy/delivery", route =>
    route.fulfill({ json: { ok: true, delivery: { orderNumber: "TV-PHASE06-COPY", deliverySummary: "Mock delivery copy", payload: { items: [{ title: "Copyable Delivered Voucher", sku: "CPY-1", delivery: { code: "MOCK-PHASE06-COPY" } }] } } } })
  );

  try {
    await page.goto("/miniapp");
    const nav = page.getByRole("navigation", { name: "Storefront navigation" });
    await nav.getByRole("button", { name: "Orders" }).click();

    const manualCard = page.getByRole("article", { name: "Order TV-PHASE06-MANUAL" });
    await expect(manualCard.getByText("Processing delivery", { exact: true })).toBeVisible();
    await expect(manualCard.getByText("Manual delivery", { exact: true })).toBeVisible();

    const refundCard = page.getByRole("article", { name: "Order TV-PHASE06-REFUND" });
    await expect(refundCard.getByText("Refund requested", { exact: true })).toBeVisible();
    await expect(refundCard.getByText("Refund: Pending review · 250 XTR")).toBeVisible();
    await expect(refundCard.getByRole("button", { name: "Request Refund" })).toHaveCount(0);

    const unknownCard = page.getByRole("article", { name: "Order TV-PHASE06-UNKNOWN" });
    await expect(unknownCard.getByText("Status unavailable", { exact: true })).toBeVisible();
    await expect(unknownCard.getByText("Delivery type unconfirmed", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "In progress / review" }).click();
    await expect(manualCard).toBeVisible();
    await expect(refundCard).toBeVisible();
    await expect(unknownCard).toHaveCount(0);
    await page.getByRole("button", { name: "All" }).click();

    // Non-FULFILLED order hides reveal even when delivery metadata exists
    await expect(unknownCard.getByRole("button", { name: "Reveal Key / Delivery" })).toHaveCount(0);

    // Successful clipboard copy + hidden-document dismissal on FULFILLED order
    const fulfilledCard = page.getByRole("article", { name: "Order TV-PHASE06-COPY" });
    await fulfilledCard.getByRole("button", { name: "Reveal Key / Delivery" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/MOCK-PHASE06-COPY/)).toBeVisible();
    await dialog.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(dialog.getByText("Copied", { exact: true })).toBeVisible();
    const copied = await page.evaluate(() => (window as unknown as { __copiedTexts: string[] }).__copiedTexts);
    expect(copied[0]).toContain("MOCK-PHASE06-COPY");

    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    });
    await expect(page.getByText(/MOCK-PHASE06-COPY/)).toHaveCount(0);

    // Keyboard focus + 8 viewport overflow checks across Orders and Support
    await page.getByLabel("Search orders").focus();
    await expect(page.getByLabel("Search orders")).toBeFocused();
    const widths = [320, 375, 390, 430, 768, 1024, 1280, 1440];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }

    await nav.getByRole("button", { name: "Support" }).click();
    await page.getByLabel("Topic").focus();
    await expect(page.getByLabel("Topic")).toBeFocused();
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});
