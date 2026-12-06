import { expect, test, type Page } from "@playwright/test";

async function mockSdk(page: Page) {
  await page.route("https://telegram.org/js/telegram-web-app.js*", (route) => route.abort());
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Storefront navigation" });

test("bootstrap does not depend on orders or support; failed orders can be retried", async ({ page }) => {
  await mockSdk(page);
  let orderRequests = 0;
  let ticketRequests = 0;
  await page.route("**/api/miniapp/orders", async (route) => {
    orderRequests++;
    if (orderRequests === 1) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "fixture unavailable" } }) });
    await route.continue();
  });
  await page.route("**/api/miniapp/support", async (route) => {
    if (route.request().method() === "GET") ticketRequests++;
    await route.continue();
  });
  await page.goto("/miniapp");
  await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
  expect(orderRequests).toBe(0);
  expect(ticketRequests).toBe(0);
  await nav(page).getByRole("button", { name: "Orders" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Unable to load orders." })).toBeVisible();
  await expect(nav(page)).toBeVisible();
  await page.getByRole("button", { name: "Retry orders" }).click();
  await expect(page.getByRole("button", { name: "Retry orders" })).toHaveCount(0);
  await expect.poll(() => orderRequests).toBe(2);
  await nav(page).getByRole("button", { name: "Support" }).click();
  await expect.poll(() => ticketRequests).toBe(1);
});

test("failed initial session can be retried without reloading page", async ({ page }) => {
  await mockSdk(page);
  let attempts = 0;
  await page.route("**/api/miniapp/dev-session", async (route) => {
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 503, body: "unavailable" });
    await route.continue();
  });
  await page.goto("/miniapp");
  await expect(page.getByRole("heading", { name: "Unable to Open Storefront" })).toBeVisible();
  await page.getByRole("button", { name: "Retry Connection" }).click();
  await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
  expect(attempts).toBe(2);
});

test("delayed Telegram SDK supplies signed initData before bootstrap", async ({ page, request }) => {
  // Obtain real signed data from the test-only server, not a production bypass.
  const fixture = await request.post("/api/miniapp/dev-session", { data: {} });
  expect(fixture.ok()).toBe(true);
  const { initData } = await fixture.json() as { initData: string };
  let browserDevRequests = 0;
  let bootstrapRequests = 0;
  await page.route("**/api/miniapp/dev-session", async (route) => { browserDevRequests++; await route.continue(); });
  await page.route("**/api/miniapp/bootstrap", async (route) => {
    bootstrapRequests++;
    expect(route.request().headers()["x-telegram-init-data"]).toBe(initData);
    await route.continue();
  });
  await page.route("https://telegram.org/js/telegram-web-app.js*", async (route) => {
    // Simulate SDK arriving after the shell mounts.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.fulfill({ contentType: "application/javascript", body: `window.Telegram = { WebApp: { initData: ${JSON.stringify(initData)}, colorScheme: 'light', ready() {}, expand() {} } };` });
  });
  await page.goto("/miniapp");
  await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
  expect(browserDevRequests).toBe(0);
  expect(bootstrapRequests).toBe(1);
  await nav(page).getByRole("button", { name: "Catalog" }).click();
  await nav(page).getByRole("button", { name: "Home" }).click();
  expect(bootstrapRequests).toBe(1);
});
