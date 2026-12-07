import { expect, test, type Page } from "@playwright/test";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";

async function openCart(page: Page, telegramId = "9900556600", outcome?: string) {
  const signed = await page.request.post("/api/miniapp/dev-session", { data: { telegramId, username: `test_${telegramId}` } });
  expect(signed.ok()).toBe(true);
  const { initData } = await signed.json() as { initData: string };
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
