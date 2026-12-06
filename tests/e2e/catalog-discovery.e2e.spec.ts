import { expect, test, type Page } from "@playwright/test";

async function openCatalog(page: Page) {
  await page.route("https://telegram.org/js/telegram-web-app.js*", (route) => route.abort());
  await page.goto("/miniapp");
  await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
  await page.getByRole("navigation", { name: "Storefront navigation" }).getByRole("button", { name: "Catalog" }).click();
}

test("pagination uses API metadata and resets when filters change", async ({ page }) => {
  const requested: URL[] = [];
  let cachedTemplate: Record<string, unknown> | undefined;
  await page.route("**/api/miniapp/products?*", async (route) => {
    const url = new URL(route.request().url());
    requested.push(url);
    const response = await route.fetch();
    const original = await response.json() as { items: Array<Record<string, unknown>> };
    cachedTemplate ??= original.items[0];
    if (!cachedTemplate) return route.fulfill({ response });
    const current = Number(url.searchParams.get("page") ?? "1");
    const items = current === 1 ? Array.from({ length: 24 }, (_, i) => ({ ...cachedTemplate, id: `fixture-page1-${i}`, title: `Fixture page 1 product ${i + 1}` })) : [{ ...cachedTemplate, id: "fixture-page2-1", title: "Fixture page 2 product" }];
    await route.fulfill({ response, json: { ...original, items, total: 25, page: current, pageSize: 24, totalPages: 2 } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openCatalog(page);
  await expect(page.getByText("25 products", { exact: true })).toBeVisible();
  const pagination = page.getByRole("navigation", { name: "Catalog pagination" });
  await expect(pagination.getByRole("button", { name: "Previous" })).toBeDisabled();
  await pagination.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Fixture page 2 product", { exact: true })).toBeVisible();
  await expect(pagination.getByRole("button", { name: "Next" })).toBeDisabled();
  await expect(page.getByText("Fixture page 1 product 1", { exact: true })).toHaveCount(0);
  await page.getByLabel("Sort products").selectOption("price_desc");
  await expect(page.getByText("Fixture page 1 product 1", { exact: true })).toBeVisible();
  expect(requested.at(-1)?.searchParams.get("page")).toBe("1");
  expect(requested.at(-1)?.searchParams.get("sort")).toBe("price_desc");
});

test("catalog failure is isolated and retry preserves filters", async ({ page }) => {
  let fail = true;
  await page.route("**/api/miniapp/products?*", async (route) => {
    if (fail && new URL(route.request().url()).searchParams.get("search") === "JetBrains") {
      fail = false;
      return route.fulfill({ status: 503, json: { error: { message: "test failure" } } });
    }
    await route.continue();
  });
  await openCatalog(page);
  await page.getByLabel("Search products").fill("JetBrains");
  await expect(page.getByRole("alert").filter({ hasText: "Unable to load products." })).toBeVisible();
  await expect(page.getByText("JetBrains All Products Pack — 1 Month Voucher")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry products" }).click();
  await expect(page.getByText("JetBrains All Products Pack — 1 Month Voucher")).toBeVisible();
  await expect(page.getByLabel("Search products")).toHaveValue("JetBrains");
});

test("product detail shows actual delivery facts and fits a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openCatalog(page);
  await page.getByLabel("Search products").fill("JetBrains");
  await page.getByRole("button", { name: "JetBrains All Products Pack — 1 Month Voucher", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "JetBrains All Products Pack — 1 Month Voucher" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Instant delivery", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add to Cart" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await dialog.getByRole("button", { name: "Close modal" }).click();
  await expect(dialog).toHaveCount(0);
});

test("product detail cannot silently accept terms", async ({ page, request }) => {
  const signed = await request.post("/api/miniapp/dev-session", { data: { telegramId: "9900445566", username: "catalog_terms_fixture", firstName: "Catalog" } });
  expect(signed.ok()).toBe(true);
  const { initData } = await signed.json() as { initData: string };
  await page.route("https://telegram.org/js/telegram-web-app.js*", (route) => route.fulfill({ contentType: "application/javascript", body: `window.Telegram = { WebApp: { initData: ${JSON.stringify(initData)}, colorScheme: 'light', ready() {}, expand() {} } };` }));
  let acceptCalls = 0;
  await page.route("**/api/miniapp/terms/accept", async (route) => { acceptCalls++; await route.continue(); });
  await page.goto("/miniapp");
  await page.getByRole("navigation", { name: "Storefront navigation" }).getByRole("button", { name: "Catalog" }).click();
  await page.getByRole("button", { name: "JetBrains All Products Pack — 1 Month Voucher", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "JetBrains All Products Pack — 1 Month Voucher" });
  await expect(dialog.getByRole("button", { name: "Buy with Stars" })).toBeDisabled();
  await expect(dialog.getByText(/explicitly accept the terms/)).toBeVisible();
  expect(acceptCalls).toBe(0);
});
