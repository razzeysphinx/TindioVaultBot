import { expect, test, type Page } from "@playwright/test";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";

async function login(page: Page, email = "admin@tindiovault.local", password = "ChangeMe!DevOnly123") {
  await page.goto("/admin/login");
  await page.getByLabel("Operator Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign In to Console/i }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

test("desktop navigation groups retain all existing destinations", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  const nav = page.getByRole("navigation", { name: "Admin sidebar" });
  await expect(nav.getByRole("button")).toHaveCount(12);
  for (const name of ["Workspace", "Commerce", "Finance", "Administration"]) await expect(nav.getByRole("region", { name, exact: true })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await nav.getByRole("button", { name: "Catalog & Pricing" }).click();
  await expect(nav.getByRole("button", { name: "Catalog & Pricing" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 1, name: "Catalog & Pricing" })).toBeVisible();
});

test("mobile navigation is modal and restores focus on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const opener = page.getByRole("button", { name: "Open navigation menu" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "TindioVault Admin" });
  await expect(dialog).toBeVisible();
  await expect(page.locator('button[aria-label="Open navigation menu"]')).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await dialog.getByRole("button", { name: "Orders & Review" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Orders & Review" })).toBeVisible();
});

test("overview handles HTTP failures and retries without invalid data rendering", async ({ page }) => {
  let fail = true;
  await page.route("**/api/admin/overview?*", async route => {
    if (fail) return route.fulfill({ status: 503, json: { error: { message: "fixture" } } });
    await route.continue();
  });
  try {
    await login(page);
    await expect(page.getByRole("alert").filter({ hasText: "Unable to load the overview" })).toBeVisible();
    fail = false;
    await page.getByRole("button", { name: "Retry overview" }).click();
    await expect(page.getByText("Profitability Ledger")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry overview" })).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("period selection requests real data and marks stale same-period refresh", async ({ page }) => {
  try {
    await login(page);
    await expect(page.getByText("Profitability Ledger")).toBeVisible();
    const seven = page.getByRole("button", { name: "7 days", exact: true });
    const response = page.waitForResponse(r => r.url().includes("/api/admin/overview?days=7") && r.ok());
    await seven.click();
    const data = await (await response).json();
    expect(data.analytics.periodDays).toBe(7);
    await expect(seven).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Profitability Ledger")).toBeVisible();
    await page.route("**/api/admin/overview?days=7", route => route.fulfill({ status: 503, json: {} }));
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByText(/Showing previously loaded data/)).toBeVisible();
    await expect(page.getByText("Profitability Ledger")).toBeVisible();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("configured flags never substitute for effective readiness", async ({ page }) => {
  await page.route("**/api/admin/overview?*", async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, safetyPosture: { ...body.safetyPosture, livePaymentsEnabled: true, livePaymentsReady: false } } });
  });
  try {
    await login(page);
    await expect(page.getByText("Configured — not ready", { exact: true })).toBeVisible();
    await expect(page.getByText("Payment gates passed", { exact: true })).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("overview recent orders expose only selected fields", async ({ page }) => {
  await login(page);
  const response = await page.request.get("/api/admin/overview?days=7");
  expect(response.ok()).toBe(true);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const body = await response.json();
  expect(Array.isArray(body.recentOrders)).toBe(true);
  for (const order of body.recentOrders) expect(Object.keys(order).sort()).toEqual(["createdAt", "id", "orderNumber", "status", "totalXtr", "user"]);
});

test("isolated SUPPORT_AGENT role hides restricted links and rejects unauthorized APIs", async ({ browser, playwright }) => {
  const adminReq = await playwright.request.newContext({ baseURL: "http://127.0.0.1:3100" });
  let createdUserId: string | null = null;
  const email = `support-agent-${Date.now()}@tindiovault.local`;
  const password = "SupportTest!Password123";
  let agentCtx;

  try {
    const superLogin = await adminReq.post("/api/admin/auth/login", {
      data: { email: "admin@tindiovault.local", password: "ChangeMe!DevOnly123" }
    });
    expect(superLogin.ok()).toBe(true);
    const created = await adminReq.post("/api/admin/users", {
      data: { email, name: "Support Fixture", password, role: "SUPPORT_AGENT" }
    });
    expect(created.ok()).toBe(true);
    createdUserId = ((await created.json()) as { user: { id: string } }).user.id;

    agentCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await agentCtx.newPage();
    await login(page, email, password);
    const nav = page.getByRole("navigation", { name: "Admin sidebar" });
    await expect(nav.getByRole("button")).toHaveCount(8);
    for (const hidden of ["Supplier Status", "Sales Reports", "Audit Logs", "RBAC Users"]) {
      await expect(nav.getByRole("button", { name: hidden })).toHaveCount(0);
    }

    expect((await page.request.patch("/api/admin/settings", { data: { brandName: "Unauth" } })).status()).toBe(403);
    expect((await page.request.get("/api/admin/audit-logs")).status()).toBe(403);
    expect((await page.request.get("/api/admin/users")).status()).toBe(403);
    expect((await page.request.post("/api/admin/refunds/nonexistent/process", { data: { action: "APPROVE" } })).status()).toBe(403);
  } finally {
    if (agentCtx) await agentCtx.close();
    if (createdUserId) {
      await adminReq.patch("/api/admin/users", { data: { userId: createdUserId, isActive: false } });
    }
    await adminReq.dispose();
  }
});

test("overview interactions are read-only, period switches isolate data, alerts show support/empty states, and nonempty recentOrders stays minimized", async ({ page, request }) => {
  // Seed a real order fixture so recentOrders projection is verified on nonempty data
  const devRes = await request.post("/api/miniapp/dev-session", {
    data: { telegramId: "9900778801", username: "admin_overview_fixture" }
  });
  expect(devRes.ok()).toBe(true);
  const { initData } = (await devRes.json()) as { initData: string };
  const headers = { "X-Telegram-Init-Data": initData };
  expect((await acceptFixtureTermsHttp(request, headers)).ok()).toBe(true);
  const prodRes = await request.get("/api/miniapp/products?inStock=true", { headers });
  const { items } = (await prodRes.json()) as { items: Array<{ id: string; sellingPriceXtr: number; stockUnlimited: boolean }> };
  const target = items.find((i) => i.stockUnlimited) ?? items[0]!;
  const checkoutRes = await request.post("/api/miniapp/checkout", {
    headers,
    data: {
      items: [{ productId: target.id, quantity: 1 }],
      expectedTotalXtr: target.sellingPriceXtr,
      idempotencyKey: "phase07-recent-order-fixture-01"
    }
  });
  expect(checkoutRes.ok()).toBe(true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  const realRes = await page.request.get("/api/admin/overview?days=7");
  expect(realRes.ok()).toBe(true);
  const realJson = (await realRes.json()) as {
    recentOrders: Array<Record<string, unknown> & { user: Record<string, unknown> }>;
  };
  expect(realJson.recentOrders.length).toBeGreaterThan(0);
  for (const row of realJson.recentOrders) {
    expect(Object.keys(row).sort()).toEqual(["createdAt", "id", "orderNumber", "status", "totalXtr", "user"]);
    expect(Object.keys(row.user).sort()).toEqual(["firstName", "telegramId", "username"]);
    for (const forbidden of ["items", "invoicePayload", "idempotencyKey", "estimatedSupplierCostUsd", "estimatedProfitUsd", "failureReason"]) {
      expect(row).not.toHaveProperty(forbidden);
    }
  }

  const writes: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/admin/") && !["GET", "HEAD"].includes(req.method())) {
      writes.push(`${req.method()} ${req.url()}`);
    }
  });

  await page.route("**/api/admin/overview?*", async (route) => {
    const url = new URL(route.request().url());
    const days = url.searchParams.get("days");
    const response = await route.fetch();
    const body = await response.json();
    if (days === "90") {
      await new Promise((r) => setTimeout(r, 250));
      await route.fulfill({
        response,
        json: {
          ...body,
          analytics: {
            ...body.analytics,
            alerts: {
              pendingRefundsCount: 0,
              openTicketsCount: 0,
              reviewOrdersCount: 0,
              manualPendingCount: 0,
              uncertainCount: 0,
              lowStockCount: 0,
              duplicatePaymentsCount: 0
            }
          }
        }
      });
      return;
    }
    await route.fulfill({
      response,
      json: {
        ...body,
        analytics: {
          ...body.analytics,
          alerts: {
            pendingRefundsCount: 0,
            openTicketsCount: 2,
            reviewOrdersCount: 0,
            manualPendingCount: 0,
            uncertainCount: 0,
            lowStockCount: 0,
            duplicatePaymentsCount: 0
          }
        }
      }
    });
  });

  try {
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByText("Open support tickets")).toBeVisible();
    await expect(page.getByRole("button", { name: "Open support" })).toBeVisible();

    await page.getByRole("button", { name: "90 days", exact: true }).click();
    // Previous 30-day period content must stay hidden while 90-day period is loading
    await expect(page.getByText("Profitability Ledger")).toHaveCount(0);
    await expect(page.getByText("No outstanding items in these monitored categories.")).toBeVisible();
    await expect(page.getByText("Profitability Ledger")).toBeVisible();
    expect(writes).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("mobile drawer traps Tab focus, closes on desktop resize, fits all 8 widths, and handles desktop/mobile/failed logout", async ({ page }) => {
  // Desktop login & sign-out
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/admin\/login/);

  // Mobile login, Tab focus containment, desktop resize close, 8 widths, failed logout & recovery
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await expect(page.getByText("Profitability Ledger")).toBeVisible();

  const opener = page.getByRole("button", { name: "Open navigation menu" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "TindioVault Admin" });
  await expect(dialog).toBeVisible();

  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("Tab");
    const insideDialog = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
    expect(insideDialog).toBe(true);
  }

  // Resizing to desktop while dialog is open automatically closes the mobile modal drawer
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(dialog).toHaveCount(0);

  const widths = [320, 375, 390, 430, 768, 1024, 1280, 1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }

  // Failed logout stays on /admin with actionable error, then clean logout succeeds
  await page.setViewportSize({ width: 390, height: 844 });
  await opener.click();
  await page.route("**/api/admin/auth/logout", route => route.fulfill({ status: 500, json: { error: { message: "fixture logout error" } } }));
  try {
    await dialog.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Sign-out could not be confirmed. Try again." })).toBeVisible();
    await expect(page).toHaveURL(/\/admin$/);
    await page.unroute("**/api/admin/auth/logout");
    await opener.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/admin\/login/);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});
