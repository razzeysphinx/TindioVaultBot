import { expect, test, type Page } from "@playwright/test";

const productName = "JetBrains All Products Pack — 1 Month Voucher";

async function openCart(page: Page, telegramId: string, invoiceOutcome?: string) {
  const signed = await page.request.post("/api/miniapp/dev-session", { data: { telegramId, username: `cart_${telegramId}` } });
  expect(signed.ok()).toBe(true);
  const { initData } = await signed.json() as { initData: string };
  await page.route("https://telegram.org/js/telegram-web-app.js*", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.Telegram = { WebApp: { initData: ${JSON.stringify(initData)}, colorScheme: 'light', ready() {}, expand() {}, ${invoiceOutcome ? `openInvoice(url, cb) { cb(${JSON.stringify(invoiceOutcome)}); }` : ""} } };`
  }));
  await page.goto("/miniapp");
  const nav = page.getByRole("navigation", { name: "Storefront navigation" });
  await nav.getByRole("button", { name: "Catalog" }).click();
  await page.getByRole("article", { name: productName }).getByRole("button", { name: /Add .* to cart/ }).click();
  await nav.getByRole("button", { name: /^Cart/ }).click();
  await expect(page.getByRole("heading", { name: "Order summary" })).toBeVisible();
  return nav;
}

for (const [width, telegramId] of [[390, "9900778801"], [1280, "9900778802"]] as const) {
  test(`quantity editor commits once on Enter and keeps cart layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const nav = await openCart(page, telegramId);
    const article = page.getByRole("article").filter({ hasText: productName });
    const heading = page.getByRole("heading", { name: "Shopping Cart" });
    const beforeY = (await heading.boundingBox())!.y;
    const unitText = await article.getByText(/XTR each/).innerText();
    const unitPrice = Number(unitText.match(/[\d,]+/)![0]!.replaceAll(",", ""));
    let writes = 0;
    await page.route("**/api/miniapp/cart", async route => {
      if (route.request().method() === "PUT") writes++;
      await route.continue();
    });
    const edit = article.getByRole("button", { name: `Edit quantity for ${productName}` });
    await edit.click();
    const input = article.getByRole("textbox", { name: `Quantity for ${productName}` });
    await expect(input).toBeFocused();
    await expect(input).toHaveJSProperty("selectionStart", 0);
    await expect(input).toHaveJSProperty("selectionEnd", 1);
    await expect(input).toHaveAttribute("inputmode", "numeric");
    await input.fill("3");
    expect(writes).toBe(0);
    await input.press("Enter");
    await expect(article.getByRole("button", { name: `Edit quantity for ${productName}` })).toHaveText("3");
    await expect(edit).toBeFocused();
    await expect(nav.getByRole("button", { name: "Cart (3)" })).toBeVisible();
    await expect(article.getByText(`${(unitPrice * 3).toLocaleString("en-US")} XTR`, { exact: true })).toBeVisible();
    expect(writes).toBe(1);
    await expect(page.getByText("Cart updated")).toHaveCount(0);
    expect((await heading.boundingBox())!.y).toBe(beforeY);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

test("plus, minus, blur, Escape and invalid entry preserve confirmed quantities", async ({ page }) => {
  await openCart(page, "9900778803");
  const article = page.getByRole("article").filter({ hasText: productName });
  let writes = 0;
  await page.route("**/api/miniapp/cart", async route => {
    if (route.request().method() === "PUT") writes++;
    await route.continue();
  });
  const edit = () => article.getByRole("button", { name: `Edit quantity for ${productName}` });
  const input = () => article.getByRole("textbox", { name: `Quantity for ${productName}` });
  await article.getByRole("button", { name: `Increase quantity for ${productName}` }).click();
  await expect(edit()).toHaveText("2");
  await article.getByRole("button", { name: `Decrease quantity for ${productName}` }).click();
  await expect(edit()).toHaveText("1");
  await edit().click();
  await input().fill("2");
  await input().press("Escape");
  await expect(edit()).toHaveText("1");
  for (const bad of ["", "0", "-1", "1.5", "abc", "21"]) {
    await edit().click();
    await input().fill(bad);
    await input().press("Enter");
    await expect(article.getByRole("alert")).toBeVisible();
    await input().press("Escape");
  }
  expect(writes).toBe(2);
  await edit().click();
  await input().fill("");
  await input().blur();
  await expect(edit()).toHaveText("1");
  await expect(article.getByRole("alert")).toBeVisible();
  expect(writes).toBe(2);
  await edit().click();
  await input().fill("3");
  await input().blur();
  await expect(edit()).toHaveText("3");
  expect(writes).toBe(3);
});

for (const [label, stock, unlimited, liveSupplier, invalid] of [
  ["stock", 2, false, false, "3"],
  ["maximum 20", 30, true, false, "21"],
  ["live single unit", 30, true, true, "2"]
] as const) {
  test(`${label} cap rejects direct entry without a mutation`, async ({ page }) => {
    await openCart(page, `99007789${stock}${liveSupplier ? 1 : 0}`);
    const confirmedQty = liveSupplier ? 1 : label === "stock" ? 2 : 20;
    await page.route("**/api/miniapp/bootstrap", async route => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: {
        ...body,
        flags: { ...body.flags, isLiveSupplierMode: liveSupplier },
        cart: {
          ...body.cart, totalQuantity: confirmedQty,
          totalXtr: body.cart.items[0].unitPriceXtr * confirmedQty,
          items: body.cart.items.map((item: { unitPriceXtr: number }) => ({
            ...item, stock, stockUnlimited: unlimited, quantity: confirmedQty, lineTotalXtr: item.unitPriceXtr * confirmedQty
          }))
        }
      } });
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const article = page.getByRole("article").filter({ hasText: productName });
    const plus = article.getByRole("button", { name: `Increase quantity for ${productName}` });
    await expect(plus).toBeDisabled();
    let writes = 0;
    await page.route("**/api/miniapp/cart", async route => {
      if (route.request().method() === "PUT") writes++;
      await route.continue();
    });
    await article.getByRole("button", { name: `Edit quantity for ${productName}` }).click();
    const input = article.getByRole("textbox", { name: `Quantity for ${productName}` });
    await expect(input).toHaveValue(String(confirmedQty));
    await input.fill(invalid);
    await input.press("Enter");
    await expect(article.getByRole("alert")).toBeVisible();
    expect(writes).toBe(0);
    await input.press("Escape");
    await expect(article.getByRole("button", { name: `Edit quantity for ${productName}` })).toHaveText(String(confirmedQty));
  });
}

test("failed quantity request restores server quantity without moving the cart", async ({ page }) => {
  const nav = await openCart(page, "9900778804");
  const article = page.getByRole("article").filter({ hasText: productName });
  const heading = page.getByRole("heading", { name: "Shopping Cart" });
  const beforeY = (await heading.boundingBox())!.y;
  await page.route("**/api/miniapp/cart", route => route.fulfill({
    status: 503, json: { error: { message: "Cart temporarily unavailable" } }
  }));
  await article.getByRole("button", { name: `Edit quantity for ${productName}` }).click();
  const input = article.getByRole("textbox", { name: `Quantity for ${productName}` });
  await input.fill("2");
  await input.press("Enter");
  await expect(article.getByRole("button", { name: `Edit quantity for ${productName}` })).toHaveText("1");
  await expect(nav.getByRole("button", { name: "Cart (1)" })).toBeVisible();
  await expect(page.getByText("Cart temporarily unavailable")).toBeVisible();
  expect((await heading.boundingBox())!.y).toBe(beforeY);
});

test("late bootstrap refresh cannot replace a confirmed quantity", async ({ page }) => {
  const nav = await openCart(page, "9900778805");
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const requested = new Promise<void>(resolve => { started = resolve; });
  await page.route("**/api/miniapp/bootstrap", async route => {
    const response = await route.fetch();
    const stale = await response.json();
    started();
    await held;
    await route.fulfill({ response, json: stale }).catch(() => undefined);
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await requested;
  const article = page.getByRole("article").filter({ hasText: productName });
  await article.getByRole("button", { name: `Increase quantity for ${productName}` }).click();
  await expect(nav.getByRole("button", { name: "Cart (2)" })).toBeVisible();
  release();
  await page.waitForTimeout(200);
  await expect(nav.getByRole("button", { name: "Cart (2)" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("held checkout disables quantity editing and step controls", async ({ page }) => {
  await page.route("**/api/miniapp/bootstrap", async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, flags: { ...body.flags, livePaymentsEnabled: true, canDevSimulatePayment: false } } });
  });
  await page.route("**/api/miniapp/checkout", route => {
    const review = route.request().postDataJSON();
    return route.fulfill({ json: {
      ok: true, paymentMode: "live_invoice", invoiceUrl: "https://t.me/$fixture",
      order: { id: "held-fixture", orderNumber: "TV-HELD", totalXtr: review.expectedTotalXtr, status: "AWAITING_PAYMENT" }
    } });
  });
  await page.route("**/api/miniapp/orders/held-fixture/status", route => route.fulfill({ json: {
    ok: true, order: { id: "held-fixture", orderNumber: "TV-HELD", status: "AWAITING_PAYMENT", paidAt: null, totalXtr: 900 }
  } }));
  const nav = await openCart(page, "9900778806", "pending");
  const accept = page.getByRole("button", { name: "Accept Terms" });
  if (await accept.isVisible()) await accept.click();
  await page.getByRole("button", { name: /^Checkout/ }).click();
  await expect(nav.getByRole("button", { name: "Orders" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("button", { name: /^Cart/ }).click();
  const article = page.getByRole("article").filter({ hasText: productName });
  await expect(article.getByRole("button", { name: `Edit quantity for ${productName}` })).toBeDisabled();
  await expect(article.getByRole("button", { name: `Increase quantity for ${productName}` })).toBeDisabled();
  await expect(article.getByRole("button", { name: `Decrease quantity for ${productName}` })).toBeDisabled();
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
