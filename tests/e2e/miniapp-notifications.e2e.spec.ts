import { expect, test, type Page } from "@playwright/test";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: "ignoreErrors" }); });
async function open(page: Page, telegramId: string, invoice = false) {
  const response = await page.request.post("/api/miniapp/dev-session", { data: { telegramId, username: `notice_${telegramId}` } });
  expect(response.ok()).toBe(true);
  const { initData } = await response.json();
  expect((await acceptFixtureTermsHttp(page.request, { "X-Telegram-Init-Data": initData })).ok()).toBe(true);
  await page.route("https://telegram.org/js/telegram-web-app.js*", route => route.fulfill({ contentType: "application/javascript",
    body: `window.Telegram={WebApp:{initData:${JSON.stringify(initData)},ready(){},expand(){},${invoice ? "openInvoice(url,cb){cb('pending')}" : ""}}};` }));
  await page.goto("/miniapp");
  await expect(page.getByRole("navigation", { name: "Storefront navigation" })).toBeVisible();
  return page.getByRole("navigation", { name: "Storefront navigation" });
}

for (const width of [390, 768, 1280]) {
  test(`support notices float without layout changes and dismiss by keyboard at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const nav = await open(page, String(9900881000 + width));
    await nav.getByRole("button", { name: "Support", exact: true }).click();
    await page.getByLabel("Subject", { exact: true }).fill("Toast fixture");
    await page.getByLabel("Details", { exact: true }).fill("Synthetic nonpayment support request");
    await page.getByRole("button", { name: "Submit Ticket" }).scrollIntoViewIfNeeded();
    const heading = page.getByRole("heading", { name: "Support & payment help" });
    const before = await heading.boundingBox();
    await page.getByRole("button", { name: "Submit Ticket" }).click();
    const region = page.getByRole("region", { name: "Notifications" });
    await expect(region.getByText(/Support ticket .* created/)).toBeVisible();
    expect((await heading.boundingBox())!.y).toBe(before!.y);
    expect(await region.evaluate(node => getComputedStyle(node).position)).toBe("fixed");
    const close = region.getByRole("button", { name: "Dismiss notification" });
    await close.focus(); await close.press("Escape");
    await expect(region).toHaveCount(0);
    await expect(nav).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

test("a cart error can be swiped away without changing quantity, focus or scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const nav = await open(page, "9900882001");
  await nav.getByRole("button", { name: "Catalog", exact: true }).click();
  const product = page.getByRole("article", { name: "JetBrains All Products Pack — 1 Month Voucher" });
  await product.getByRole("button", { name: /Add .* to cart/ }).click();
  await nav.getByRole("button", { name: /^Cart/ }).click();
  await page.clock.install();
  const line = page.getByRole("article").filter({ hasText: "JetBrains All Products Pack" });
  await page.route("**/api/miniapp/cart", route => route.fulfill({ status: 503, json: { error: { message: "Synthetic cart connection issue" } } }));
  await line.getByRole("button", { name: /Increase quantity/ }).click();
  const toast = page.getByRole("alert").filter({ hasText: "Synthetic cart connection issue" });
  await expect(toast).toBeVisible();
  await page.clock.fastForward(8000);
  await expect(toast).toBeVisible();
  const edit = line.getByRole("button", { name: /Edit quantity/ });
  await edit.focus();
  const scroll = await page.evaluate(() => scrollY);
  const box = (await toast.boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 30); await page.mouse.down();
  await page.mouse.move(box.x + 240, box.y + 32, { steps: 6 }); await page.mouse.up();
  await expect(toast).toHaveCount(0);
  await expect(line.getByRole("button", { name: /Edit quantity/ })).toHaveText("1");
  await expect(edit).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(scroll);
});

test("routine success notices expire without stealing focus or changing the current screen", async ({ page }) => {
  const nav = await open(page, "9900882003");
  await nav.getByRole("button", { name: "Support", exact: true }).click();
  await page.getByLabel("Subject", { exact: true }).fill("Timed notice fixture");
  await page.getByLabel("Details", { exact: true }).fill("Synthetic notification timing request");
  await page.clock.install();
  const submit = page.getByRole("button", { name: "Submit Ticket" });
  await submit.click();
  await expect(page.getByRole("region", { name: "Notifications" })).toBeVisible();
  expect(await page.getByRole("region", { name: "Notifications" }).evaluate(node => node.contains(document.activeElement))).toBe(false);
  await expect(page.getByRole("heading", { name: "Support & payment help" })).toBeVisible();
  await page.clock.fastForward(8000);
  await expect(page.getByRole("region", { name: "Notifications" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Support & payment help" })).toBeVisible();
});

test("dismissing a payment notice never releases the checkout hold and recovery stays available", async ({ page }) => {
  let checkouts = 0;
  await page.route("**/api/miniapp/bootstrap", async route => {
    const response = await route.fetch(), body = await response.json();
    await route.fulfill({ response, json: { ...body, flags: { ...body.flags, livePaymentsEnabled: true, canDevSimulatePayment: false } } });
  });
  await page.route("**/api/miniapp/checkout", async route => {
    checkouts++; await route.fulfill({ json: { paymentMode: "live_invoice", invoiceUrl: "https://t.me/$toast-fixture", order: { id: "toast-held", orderNumber: "TV-TOAST", totalXtr: route.request().postDataJSON().expectedTotalXtr } } });
  });
  await page.route("**/api/miniapp/orders/toast-held/status", route => route.fulfill({ json: { order: { id: "toast-held", orderNumber: "TV-TOAST", status: "AWAITING_PAYMENT", paidAt: null, paymentPending: true } } }));
  const nav = await open(page, "9900882002", true);
  await nav.getByRole("button", { name: "Catalog", exact: true }).click();
  await page.getByRole("article", { name: "JetBrains All Products Pack — 1 Month Voucher" }).getByRole("button", { name: /Add .* to cart/ }).click();
  await nav.getByRole("button", { name: /^Cart/ }).click();
  await page.getByRole("button", { name: /^Checkout/ }).click();
  const region = page.getByRole("region", { name: "Notifications" });
  await expect(region.getByText(/awaiting confirmation/)).toBeVisible();
  await region.getByRole("button", { name: "Dismiss notification" }).click();
  await nav.getByRole("button", { name: /^Cart/ }).click();
  await expect(page.getByRole("button", { name: /^Checkout/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Check payment status", exact: true })).toBeVisible();
  expect(checkouts).toBe(1);
});
