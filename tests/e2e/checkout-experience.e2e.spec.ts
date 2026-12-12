import { expect, test, type Page } from "@playwright/test";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: "ignoreErrors" }); });

async function openCart(page: Page, telegramId = "9900556600", outcome?: string) {
  const signed = await page.request.post("/api/miniapp/dev-session", { data: { telegramId, username: `test_${telegramId}` } });
  expect(signed.ok()).toBe(true);
  const { initData } = await signed.json() as { initData: string };
  expect((await acceptFixtureTermsHttp(page.request, { "X-Telegram-Init-Data": initData })).ok()).toBe(true);
  await page.route("https://telegram.org/js/telegram-web-app.js*", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.Telegram = { WebApp: { initData: ${JSON.stringify(initData)}, colorScheme: 'light', ready() {}, expand() {}, ${outcome ? `openInvoice(url, cb) { setTimeout(() => cb(${JSON.stringify(outcome)}), 400); }` : ""} } };`
  }));
  await page.goto("/miniapp");
  await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Storefront navigation" });
  await nav.getByRole("button", { name: "Catalog" }).click();
  const product = page.getByRole("article", { name: "JetBrains All Products Pack — 1 Month Voucher" });
  await product.getByRole("button", { name: /Add .* to cart/ }).click();
  await nav.getByRole("button", { name: /^Cart/ }).click();
  await expect(page.getByRole("heading", { name: "Order summary" })).toBeVisible();
  const accept = page.getByRole("button", { name: "Accept Terms" });
  if (await accept.isVisible()) await accept.click();
  await expect(page.getByRole("button", { name: /^Checkout/ })).toBeEnabled();
}

function updatingOrder(status: string) {
  const paid = status !== "AWAITING_PAYMENT";
  return {
    id: "delayed-fixture", orderNumber: "TV-DELAYED", status, source: "MINI_APP", totalXtr: 78,
    createdAt: "2026-12-12T06:08:00.000Z", paidAt: paid ? "2026-12-12T06:08:01.000Z" : null,
    fulfilledAt: status === "FULFILLED" ? "2026-12-12T06:08:03.000Z" : null,
    failureReason: null, items: [{ id: "delayed-line", productTitleSnapshot: "Delayed delivery fixture", skuSnapshot: "DELAYED", quantity: 1, unitPriceXtr: 78, lineTotalXtr: 78 }],
    delivery: status === "FULFILLED" ? { id: "delivery-fixture", deliverySummary: "Private delivery available", deliveredAt: "2026-12-12T06:08:03.000Z" } : null,
    refundRequests: []
  };
}

for (const [width, telegramId] of [[390, "9900556690"], [1280, "9900556691"]] as const) {
  test(`late webhook and delivery refresh without another payment at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    let status = "AWAITING_PAYMENT", checkoutCalls = 0, statusCalls = 0;
    await page.route("**/api/miniapp/bootstrap", async route => {
      const response = await route.fetch(), body = await response.json();
      await route.fulfill({ response, json: { ...body, flags: { ...body.flags, livePaymentsEnabled: true, canDevSimulatePayment: false } } });
    });
    await page.route("**/api/miniapp/checkout", async route => {
      checkoutCalls++;
      await route.fulfill({ json: { paymentMode: "live_invoice", invoiceUrl: "https://t.me/$delayed-fixture", order: { ...updatingOrder(status), totalXtr: route.request().postDataJSON().expectedTotalXtr } } });
    });
    await page.route("**/api/miniapp/orders/delayed-fixture/status", async route => {
      statusCalls++;
      await route.fulfill({ json: { order: { ...updatingOrder(status), paymentPending: status === "AWAITING_PAYMENT" } } });
    });
    await page.route("**/api/miniapp/orders", route => route.fulfill({ json: { orders: [updatingOrder(status)] } }));
    await openCart(page, telegramId, "paid");
    await page.getByRole("button", { name: /^Checkout/ }).click();
    await expect(page.getByText(/Payment approval for TV-DELAYED is awaiting confirmation/)).toBeVisible();
    expect(statusCalls).toBe(1);
    status = "FULFILLMENT_QUEUED";
    await expect(page.getByText(/Payment verified for TV-DELAYED/)).toBeVisible({ timeout: 12_000 });
    await expect(page.getByRole("button", { name: "Check payment status" })).toHaveCount(0);
    await expect(page.getByText("Preparing delivery", { exact: true })).toBeVisible();
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.fill("TV-DELAYED");
    await search.focus();
    const original = await search.elementHandle();
    status = "FULFILLED";
    await expect(page.getByRole("button", { name: "Reveal Key / Delivery" })).toBeVisible({ timeout: 12_000 });
    await expect(page.getByRole("article", { name: "Order TV-DELAYED" }).getByText("Delivered", { exact: true })).toBeVisible();
    expect(await original!.evaluate(node => node.isConnected)).toBe(true);
    await expect(search).toBeFocused();
    expect(checkoutCalls).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

for (const review of [false, true]) {
test(`manual order refresh clears stale held payment and preserves review=${review}`, async ({ page }) => {
  let paid = false, checkoutCalls = 0;
  await page.route("**/api/miniapp/bootstrap", async route => {
    const response = await route.fetch(), body = await response.json();
    await route.fulfill({ response, json: { ...body, flags: { ...body.flags, livePaymentsEnabled: true, canDevSimulatePayment: false } } });
  });
  await page.route("**/api/miniapp/checkout", async route => {
    checkoutCalls++;
    await route.fulfill({ json: { paymentMode: "live_invoice", invoiceUrl: "https://t.me/$delayed-fixture", order: { ...updatingOrder("AWAITING_PAYMENT"), totalXtr: route.request().postDataJSON().expectedTotalXtr } } });
  });
  await page.route("**/api/miniapp/orders/delayed-fixture/status", route => route.fulfill({ status: 503, json: { error: { message: "Temporary read failure" } } }));
  await page.route("**/api/miniapp/orders", route => route.fulfill({ json: { orders: [{ ...updatingOrder(paid ? "FULFILLED" : "AWAITING_PAYMENT"), requiresManualReview: review }] } }));
  await openCart(page, review ? "9900556694" : "9900556692", "pending");
  await page.getByRole("button", { name: /^Checkout/ }).click();
  await expect(page.getByText(/Unable to check TV-DELAYED/)).toBeVisible();
  // Floating notices may cover the header; dismissing one must not alter the hold.
  await page.getByRole("region", { name: "Notifications" }).getByRole("button", { name: "Dismiss notification" }).click();
  paid = true;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reveal Key / Delivery" })).toBeVisible();
  await expect(page.getByText(review ? /Payment recorded for TV-DELAYED; order under review/ : /Payment verified for TV-DELAYED/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Check payment status" })).toHaveCount(0);
  expect(checkoutCalls).toBe(1);
});
}

test("existing processing order recovers a background read failure and stops refreshing after delivery", async ({ page }) => {
  let requests = 0, completed = false;
  await page.route("**/api/miniapp/orders", async route => {
    requests++;
    if (requests === 2) return route.fulfill({ status: 503, json: { error: { message: "Temporary read failure" } } });
    await route.fulfill({ json: { orders: [updatingOrder(completed ? "FULFILLED" : "SUPPLIER_PROCESSING")] } });
  });
  await openCart(page, "9900556693");
  await page.getByRole("navigation", { name: "Storefront navigation" }).getByRole("button", { name: "Orders" }).click();
  await expect(page.getByText("Processing delivery", { exact: true })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill("TV-DELAYED");
  await expect.poll(() => requests, { timeout: 12_000 }).toBeGreaterThanOrEqual(2);
  await expect(search).toBeVisible();
  completed = true;
  await expect(page.getByRole("button", { name: "Reveal Key / Delivery" })).toBeVisible({ timeout: 12_000 });
  const finalCount = requests;
  await page.waitForTimeout(3500);
  expect(requests).toBe(finalCount);
});

test("cart is readable at 320px and checkout sends reviewed price plus stable request key", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openCart(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  const payloads: Array<{ idempotencyKey: string; expectedTotalXtr: number; items: unknown[] }> = [];
  await page.route("**/api/miniapp/checkout", async route => {
    payloads.push(route.request().postDataJSON());
    await route.fulfill({ status: 503, json: { error: { message: "Fixture preparation failure" } } });
  });
  const checkout = page.getByRole("button", { name: /^Checkout/ });
  await checkout.click();
  await expect(page.getByText("Fixture preparation failure")).toBeVisible();
  await expect(checkout).toBeEnabled();
  await checkout.click();
  await expect.poll(() => payloads.length).toBe(2);
  expect(payloads[0]?.expectedTotalXtr).toBeGreaterThan(0);
  expect(payloads[0]?.items.length).toBeGreaterThan(0);
  expect(payloads[0]?.idempotencyKey).toMatch(/^[a-f0-9]{32}$/);
  expect(payloads[1]).toEqual(payloads[0]);
});

test("server rejects changed price before creating a checkout", async ({ request }) => {
  const signed = await request.post("/api/miniapp/dev-session", { data: { telegramId: "9900556601", username: "checkout_price_fixture" } });
  expect(signed.ok()).toBe(true);
  const { initData } = await signed.json() as { initData: string };
  const headers = { "X-Telegram-Init-Data": initData };
  const terms = await acceptFixtureTermsHttp(request, headers);
  expect(terms.ok()).toBe(true);
  const catalog = await request.get("/api/miniapp/products?inStock=true", { headers });
  const { items } = await catalog.json() as { items: Array<{ id: string; sellingPriceXtr: number }> };
  expect(items.length).toBeGreaterThan(0);
  const item = items[0]!;
  const before = await request.get("/api/miniapp/orders", { headers });
  const beforeCount = (await before.json()).orders.length;
  const response = await request.post("/api/miniapp/checkout", { headers, data: { items: [{ productId: item.id, quantity: 1 }], expectedTotalXtr: item.sellingPriceXtr + 1, idempotencyKey: "price-mismatch-fixture-01" } });
  expect(response.status()).toBe(400);
  expect((await response.json()).error.code).toBe("PRICE_CHANGED");
  const after = await request.get("/api/miniapp/orders", { headers });
  expect((await after.json()).orders.length).toBe(beforeCount);
});

test("order status is private to its owner", async ({ request }) => {
  const session = async (telegramId: string) => {
    const r = await request.post("/api/miniapp/dev-session", { data: { telegramId, username: `test_${telegramId}` } });
    expect(r.ok()).toBe(true);
    return { "X-Telegram-Init-Data": (await r.json()).initData as string };
  };
  const owner = await session("9900556602");
  const other = await session("9900556603");
  expect((await acceptFixtureTermsHttp(request, owner)).ok()).toBe(true);
  const catalog = await request.get("/api/miniapp/products?inStock=true", { headers: owner });
  const item = (await catalog.json()).items[0];
  const created = await request.post("/api/miniapp/checkout", { headers: owner, data: { items: [{ productId: item.id, quantity: 1 }], expectedTotalXtr: item.sellingPriceXtr, idempotencyKey: "order-status-fixture-01" } });
  expect(created.ok()).toBe(true);
  const { order } = await created.json();
  const path = `/api/miniapp/orders/${order.id}/status`;
  const mine = await request.get(path, { headers: owner });
  expect(mine.ok()).toBe(true);
  expect((await mine.json()).order.paidAt).toBeNull();
  expect((await request.get(path, { headers: other })).status()).toBe(404);
});

for (const [index, outcome] of ["paid", "pending", "cancelled", "failed"].entries()) {
  test(`native ${outcome} callback does not independently prove payment`, async ({ page }) => {
    let verified = false;
    let checkoutCalls = 0;
    try {
      await page.route("**/api/miniapp/bootstrap", async route => {
        const response = await route.fetch();
        const body = await response.json();
        await route.fulfill({ response, json: { ...body, flags: { ...body.flags, livePaymentsEnabled: true, canDevSimulatePayment: false } } });
      });
      await page.route("**/api/miniapp/checkout", async route => {
        checkoutCalls++;
        const body = route.request().postDataJSON();
        await route.fulfill({ json: { ok: true, paymentMode: "live_invoice", invoiceUrl: "https://t.me/$test-fixture", order: { id: "fixture-checkout", orderNumber: "TV-FIXTURE", totalXtr: body.expectedTotalXtr, status: "AWAITING_PAYMENT" } } });
      });
      await page.route("**/api/miniapp/orders/fixture-checkout/status", route => route.fulfill({ json: { ok: true, order: { id: "fixture-checkout", orderNumber: "TV-FIXTURE", status: verified ? "PAID_VERIFIED" : "AWAITING_PAYMENT", paidAt: verified ? "2026-12-06T00:00:00.000Z" : null, expiresAt: null, totalXtr: 100 } } }));
      await openCart(page, String(9900556610 + index), outcome);
      const checkout = page.getByRole("button", { name: /^Checkout/ });
      await checkout.click();
      const nav = page.getByRole("navigation", { name: "Storefront navigation" });
      await expect(nav.getByRole("button", { name: "Orders" })).toHaveAttribute("aria-current", "page");
      await expect(page.getByText(/Payment verified for TV-FIXTURE/)).toHaveCount(0);
      expect(checkoutCalls).toBe(1);
      if (outcome === "paid" || outcome === "pending") {
        await expect(page.getByText(/Payment for TV-FIXTURE is not verified yet/)).toBeVisible();
        await nav.getByRole("button", { name: /^Cart/ }).click();
        await expect(checkout).toBeDisabled();
        verified = true;
        await page.getByRole("button", { name: "Check payment status" }).click();
        await expect(page.getByText(/Payment verified for TV-FIXTURE/)).toBeVisible();
      } else {
        await expect(page.getByText(outcome === "cancelled" ? /Payment window cancelled/ : /Telegram reported a payment failure/)).toBeVisible();
      }
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });
}
