import { expect, test, type Page } from "@playwright/test";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";
import { randomUUID } from "node:crypto";

async function login(page: Page, email: string, password: string) {
  await page.goto("/admin/login");
  await page.getByLabel("Operator Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign In to Console/i }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

const ownerEmail = "admin@tindiovault.local";
const ownerPassword = "ChangeMe!DevOnly123"; // existing disposable E2E seed only

test("role changes revoke sessions and a disabled admin cannot sign in", async ({ browser, page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page, ownerEmail, ownerPassword);
  const email = `release-${randomUUID()}@example.test`;
  const password = `Test-only-${randomUUID()}`;
  const created = await page.request.post("/api/admin/users", { data: { email, name: "Release fixture", password, role: "OPS_MANAGER" } });
  expect(created.ok()).toBe(true);
  const { user } = await created.json() as { user: { id: string } };
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3100", viewport: { width: 1280, height: 800 } });
  try {
    const operator = await context.newPage();
    await login(operator, email, password);
    const nav = operator.getByRole("navigation", { name: "Admin sidebar" });
    await expect(nav.getByRole("button", { name: "Supplier Status" })).toBeVisible();
    const downgraded = await page.request.patch("/api/admin/users", { data: { userId: user.id, role: "SUPPORT_AGENT" } });
    expect(downgraded.ok()).toBe(true);
    expect((await operator.request.get("/api/admin/supplier")).status()).toBe(401);
    await operator.reload();
    await expect(operator).toHaveURL(/\/admin\/login/);
    await login(operator, email, password);
    await expect(nav.getByRole("button", { name: "Supplier Status" })).toHaveCount(0);
    await expect(nav.getByRole("button", { name: "Support", exact: true })).toBeVisible();
    const disabled = await page.request.patch("/api/admin/users", { data: { userId: user.id, isActive: false } });
    expect(disabled.ok()).toBe(true);
    expect((await operator.request.get("/api/admin/overview")).status()).toBe(401);
    await operator.reload();
    await expect(operator).toHaveURL(/\/admin\/login/);
    await expect(operator.getByLabel("Operator Email")).toBeVisible();
    await expect(nav).toHaveCount(0);
  } finally {
    await context.close();
    const cleanup = await page.request.patch("/api/admin/users", { data: { userId: user.id, isActive: false } });
    expect(cleanup.ok()).toBe(true);
  }
});

test("unversioned terms changes are rejected even for the owner", async ({ page }) => {
  await login(page, ownerEmail, ownerPassword);
  const before = await page.request.get("/api/admin/settings");
  expect(before.ok()).toBe(true);
  const previous = (await before.json()).settings as { termsText: string; termsVersion: string };
  expect(previous.termsText.length).toBeGreaterThan(10);
  const attempted = await page.request.patch("/api/admin/settings", { data: { termsText: `${previous.termsText}\nFixture unauthorized terms edit` } });
  expect(attempted.status()).toBe(409);
  expect((await attempted.json()).error.code).toBe("TERMS_VERSION_REQUIRED");
  expect(attempted.headers()["cache-control"]).toContain("no-store");
  const after = await page.request.get("/api/admin/settings");
  expect(after.ok()).toBe(true);
  const current = (await after.json()).settings;
  expect(current.termsText).toBe(previous.termsText);
  expect(current.termsVersion).toBe(previous.termsVersion);
});

test("checkout prevents rapid double-click duplicate requests and holds unresolved openInvoice exceptions safely", async ({ page }) => {
  const signed = await page.request.post("/api/miniapp/dev-session", {
    data: { telegramId: "9900881100", username: "release_checkout_fixture" }
  });
  expect(signed.ok()).toBe(true);
  const { initData } = await signed.json() as { initData: string };

  let checkoutCalls = 0;
  try {
    await page.route("https://telegram.org/js/telegram-web-app.js*", route => route.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram = { WebApp: { initData: ${JSON.stringify(initData)}, colorScheme: 'light', ready() {}, expand() {}, openInvoice() { throw new Error('Simulated WebView SDK failure'); } } };`
    }));
    await page.route("**/api/miniapp/bootstrap", async route => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: { ...body, flags: { ...body.flags, livePaymentsEnabled: true, canDevSimulatePayment: false } }
      });
    });
    await page.route("**/api/miniapp/checkout", async route => {
      checkoutCalls += 1;
      const reqBody = route.request().postDataJSON() as { expectedTotalXtr: number };
      await new Promise(r => setTimeout(r, 250));
      await route.fulfill({
        json: {
          ok: true,
          paymentMode: "live_invoice",
          invoiceUrl: "https://t.me/$release-fixture-invoice",
          order: { id: "release-fixture-order", orderNumber: "TV-REL-001", totalXtr: reqBody.expectedTotalXtr, status: "AWAITING_PAYMENT" }
        }
      });
    });
    await page.route("**/api/miniapp/orders/release-fixture-order/status", route => route.fulfill({
      json: {
        ok: true,
        order: { id: "release-fixture-order", orderNumber: "TV-REL-001", status: "AWAITING_PAYMENT", paidAt: null, expiresAt: null, totalXtr: 100 }
      }
    }));

    await page.goto("/miniapp");
    await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Storefront navigation" });
    await nav.getByRole("button", { name: "Catalog" }).click();
    await page.getByRole("article", { name: "JetBrains All Products Pack — 1 Month Voucher" }).getByRole("button", { name: /Add .* to cart/ }).click();
    await nav.getByRole("button", { name: /^Cart/ }).click();
    await expect(page.getByRole("heading", { name: "Order summary" })).toBeVisible();

    const accept = page.getByRole("button", { name: "Accept Terms" });
    if (await accept.isVisible()) await accept.click();
    const checkout = page.getByRole("button", { name: /^Checkout/ });
    await expect(checkout).toBeEnabled();

    await checkout.click();
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Checkout"));
      btn?.click();
    });
    await expect(nav.getByRole("button", { name: "Orders" })).toHaveAttribute("aria-current", "page");
    await expect.poll(() => checkoutCalls).toBe(1);
    await expect(page.getByText(/Payment for TV-REL-001 is not verified yet/)).toBeVisible();

    await nav.getByRole("button", { name: /^Cart/ }).click();
    await expect(page.getByRole("button", { name: "Check payment status" })).toBeVisible();
    await expect(checkout).toBeDisabled();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("blocked Mini App users and unauthorized products are rejected with non-cacheable error headers", async ({ page, request }) => {
  await login(page, ownerEmail, ownerPassword);

  const productsRes = await page.request.get("/api/admin/products");
  expect(productsRes.ok()).toBe(true);
  const { products } = await productsRes.json() as { products: Array<{ id: string; sku: string; resaleAuthorized: boolean; isActive: boolean }> };
  const unauthorized = products.find(p => p.sku === "TV-UNAUTH-GRAY-KEY");
  expect(unauthorized).toBeTruthy();

  const signed = await request.post("/api/miniapp/dev-session", {
    data: { telegramId: "9900881199", username: "blocked_release_user" }
  });
  expect(signed.ok()).toBe(true);
  const { initData } = await signed.json() as { initData: string };
  const headers = { "X-Telegram-Init-Data": initData };
  expect((await acceptFixtureTermsHttp(request, headers)).ok()).toBe(true);

  const unauthCheckout = await request.post("/api/miniapp/checkout", {
    headers,
    data: { items: [{ productId: unauthorized!.id, quantity: 1 }], idempotencyKey: "release-unauth-sku-01" }
  });
  expect(unauthCheckout.status()).toBe(400);
  expect(unauthCheckout.headers()["cache-control"]).toContain("no-store");

  const customersRes = await page.request.get("/api/admin/customers");
  const { customers } = await customersRes.json() as { customers: Array<{ id: string; telegramId: string }> };
  const customer = customers.find(c => c.telegramId === "9900881199");
  expect(customer).toBeTruthy();

  const blockRes = await page.request.patch("/api/admin/customers", {
    data: { userId: customer!.id, isBlocked: true, blockReason: "Release safety block check" }
  });
  expect(blockRes.ok()).toBe(true);

  try {
    const blockedBootstrap = await request.get("/api/miniapp/bootstrap", { headers });
    expect(blockedBootstrap.status()).toBe(403);
    expect(blockedBootstrap.headers()["cache-control"]).toContain("no-store");
    expect((await blockedBootstrap.json()).error.code).toBe("USER_BLOCKED");

    const blockedBypass = await request.get("/api/miniapp/bootstrap", {
      headers: { "x-dev-telegram-id": "9900881199" }
    });
    expect([401, 403]).toContain(blockedBypass.status());
    expect(blockedBypass.headers()["cache-control"]).toContain("no-store");
  } finally {
    await page.request.patch("/api/admin/customers", {
      data: { userId: customer!.id, isBlocked: false }
    });
  }
});
