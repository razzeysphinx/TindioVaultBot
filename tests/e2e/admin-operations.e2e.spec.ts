import { expect, test, type Browser, type Page } from "@playwright/test";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";

type StorageState = Awaited<ReturnType<Awaited<ReturnType<Browser["newContext"]>>["storageState"]>>;

let superState: StorageState;
let analystState: StorageState;
let analystUserId: string | null = null;
const analystEmail = `analyst-ops-${Date.now()}@tindiovault.local`;
const analystPassword = "AnalystOps!Password123";

test.beforeAll(async ({ browser }) => {
  // Authenticate once as Super Admin (real UI form) and once for an isolated read-only ANALYST user
  const superCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await superCtx.newPage();
  await page.goto("/admin/login");
  await page.getByLabel("Operator Email").fill("admin@tindiovault.local");
  await page.getByLabel("Password").fill("ChangeMe!DevOnly123"); // existing isolated fixture, never production
  await page.getByRole("button", { name: /Sign In to Console/i }).click();
  await expect(page).toHaveURL(/\/admin$/);
  superState = await superCtx.storageState();

  const createRes = await superCtx.request.post("/api/admin/users", {
    data: { email: analystEmail, name: "Ops ReadOnly Analyst", password: analystPassword, role: "ANALYST" }
  });
  expect(createRes.ok()).toBe(true);
  analystUserId = ((await createRes.json()) as { user: { id: string } }).user.id;
  await superCtx.close();

  const analystCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const aPage = await analystCtx.newPage();
  await aPage.goto("/admin/login");
  await aPage.getByLabel("Operator Email").fill(analystEmail);
  await aPage.getByLabel("Password").fill(analystPassword);
  await aPage.getByRole("button", { name: /Sign In to Console/i }).click();
  await expect(aPage).toHaveURL(/\/admin$/);
  analystState = await analystCtx.storageState();
  await analystCtx.close();
});

test.afterAll(async ({ browser }) => {
  if (!analystUserId || !superState) return;
  const ctx = await browser.newContext({ storageState: superState });
  await ctx.request.patch("/api/admin/users", { data: { userId: analystUserId, isActive: false } });
  await ctx.close();
});

async function openAdmin(browser: Browser, state = superState, width = 1280, height = 900) {
  const ctx = await browser.newContext({ storageState: state, viewport: { width, height } });
  const page = await ctx.newPage();
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin$/);
  return { ctx, page };
}

function nav(page: Page, name: string) {
  return page.getByRole("navigation", { name: "Admin sidebar" }).getByRole("button", { name, exact: true });
}

test("catalog read failure is not shown as empty; retry and local filters work", async ({ browser }) => {
  const { ctx, page } = await openAdmin(browser);
  let fail = true;
  await page.route("**/api/admin/products?*", async (route) => {
    if (fail) {
      return route.fulfill({ status: 503, json: { ok: false } });
    }
    await route.continue();
  });
  try {
    await nav(page, "Catalog & Pricing").click();
    await expect(page.getByRole("alert").filter({ hasText: "Unable to load records" })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    fail = false;
    await page.getByRole("button", { name: "Retry records" }).click();
    await expect(page.getByText("TV-UNAUTH-GRAY-KEY")).toBeVisible();
    await page.getByLabel("Product filter").selectOption("AUTHORIZED");
    await expect(page.getByText("TV-UNAUTH-GRAY-KEY")).toHaveCount(0);
    await page.getByLabel("Product filter").selectOption("ALL");
    await expect(page.getByText("TV-UNAUTH-GRAY-KEY")).toBeVisible();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();
  }
});

test("supplier pause confirmation cancellation sends no write", async ({ browser }) => {
  const { ctx, page } = await openAdmin(browser);
  let writes = 0;
  await page.route("**/api/admin/supplier", async (route) => {
    if (route.request().method() === "POST") {
      writes++;
      return route.fulfill({ status: 400, json: { ok: false } });
    }
    await route.continue();
  });
  try {
    await nav(page, "Supplier Status").click();
    const pause = page.getByRole("button", { name: "Pause New Sales" });
    await expect(pause).toBeEnabled();
    const dialog = page.waitForEvent("dialog");
    const click = pause.click();
    const confirm = await dialog;
    expect(confirm.type()).toBe("confirm");
    await confirm.dismiss();
    await click;
    expect(writes).toBe(0);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();
  }
});

test("report period controls use the same days for read and export", async ({ browser }) => {
  const { ctx, page } = await openAdmin(browser);
  try {
    await nav(page, "Sales Reports").click();
    const response = page.waitForResponse(
      (r) => r.url().includes("/api/admin/reports?days=7") && r.request().method() === "GET"
    );
    await page.getByRole("group", { name: "Report period" }).getByRole("button", { name: "7 days" }).click();
    expect((await response).ok()).toBe(true);
    await expect(page.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      "/api/admin/reports?days=7&format=csv"
    );
    await expect(page.getByRole("button", { name: "Save 7d Snapshot" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("all operator destinations handle narrow and full 8 responsive widths with keyboard scroll wrappers", async ({ browser }) => {
  const { ctx, page } = await openAdmin(browser, superState, 320, 844);
  const destinations = [
    "Catalog & Pricing",
    "Orders & Review",
    "Transactions",
    "Refunds",
    "Customers",
    "Support",
    "Supplier Status",
    "Sales Reports",
    "Audit Logs",
    "RBAC Users",
    "Settings"
  ];
  try {
    for (const name of destinations) {
      await page.setViewportSize({ width: 320, height: 844 });
      await page.getByRole("button", { name: "Open navigation menu" }).click();
      await page.getByRole("navigation", { name: "Mobile admin navigation" }).getByRole("button", { name, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
      await expect(page.getByText("Records loaded. Refresh to check for changes.", { exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), {
        message: `Overflow 320: ${name}`
      }).toBeLessThanOrEqual(1);
    }

    // Verify all 8 widths (320/375/390/430/768/1024/1280/1440) and keyboard focus on table scroll region
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Mobile admin navigation" }).getByRole("button", { name: "Orders & Review", exact: true }).click();
    const scrollRegion = page.getByRole("region", { name: "Orders table (scroll horizontally)" });
    await scrollRegion.focus();
    await expect(scrollRegion).toBeFocused();
    for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), {
        message: `Overflow Orders at ${width}px`
      }).toBeLessThanOrEqual(1);
    }
  } finally {
    await ctx.close();
  }
});

test("invalid supplier action does not silently default to sync", async ({ browser }) => {
  const { ctx, page } = await openAdmin(browser);
  try {
    const r = await page.request.post("/api/admin/supplier", {
      headers: { "Content-Type": "application/json" },
      data: "{"
    });
    expect(r.status()).toBe(400);
    expect((await r.json()).error.code).toBe("INVALID_SUPPLIER_ACTION");
  } finally {
    await ctx.close();
  }
});

test("unconditional mock refund workflow updates order/refund DB state, guards pending supplier statuses, and honours confirmation cancel", async ({ browser }) => {
  // 1. Seed a real verified dev-simulated paid & fulfilled order and submit a refund request
  const { ctx, page } = await openAdmin(browser);
  const devRes = await page.request.post("/api/miniapp/dev-session", {
    data: { telegramId: "9900881101", username: "ops_refund_fixture" }
  });
  expect(devRes.ok()).toBe(true);
  const { initData } = (await devRes.json()) as { initData: string };
  const headers = { "X-Telegram-Init-Data": initData };
  expect((await acceptFixtureTermsHttp(page.request, headers)).ok()).toBe(true);
  const catalogRes = await page.request.get("/api/miniapp/products?inStock=true", { headers });
  const { items } = (await catalogRes.json()) as { items: Array<{ id: string; sellingPriceXtr: number; stockUnlimited: boolean }> };
  const item = items.find((i) => i.stockUnlimited) ?? items[0]!;
  const checkoutRes = await page.request.post("/api/miniapp/checkout", {
    headers,
    data: {
      items: [{ productId: item.id, quantity: 1 }],
      expectedTotalXtr: item.sellingPriceXtr,
      idempotencyKey: "phase08-refund-flow-01"
    }
  });
  expect(checkoutRes.ok()).toBe(true);
  const { order } = (await checkoutRes.json()) as { order: { id: string; orderNumber: string } };
  expect((await page.request.post("/api/miniapp/checkout/dev-simulate", { headers, data: { orderId: order.id } })).ok()).toBe(true);
  expect((await page.request.post(`/api/miniapp/orders/${order.id}/refund`, { headers, data: { reason: "Phase 08 unconditional refund verification" } })).ok()).toBe(true);

  try {
    await nav(page, "Refunds").click();
    await expect(page.getByText(order.orderNumber)).toBeVisible();

    // Dismissing confirmation sends no POST
    let postCount = 0;
    const listener = (req: import("@playwright/test").Request) => {
      if (req.url().includes("/api/admin/refunds/") && req.method() === "POST") postCount++;
    };
    page.on("request", listener);
    page.once("dialog", (d) => d.dismiss());
    await page.getByRole("button", { name: "Approve & Refund" }).first().click();
    expect(postCount).toBe(0);
    page.off("request", listener);

    // Accepting confirmation processes the exact refund and reflects PROCESSED / REFUNDED in API/DB
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Approve & Refund" }).first().click();
    await expect(page.getByText("Refund processed")).toBeVisible();

    const refundsApi = await (await page.request.get("/api/admin/refunds")).json() as {
      refunds: Array<{ status: string; order: { orderNumber: string; status: string } }>;
    };
    const verified = refundsApi.refunds.find((r) => r.order.orderNumber === order.orderNumber);
    expect(verified?.status).toBe("PROCESSED");
    expect(verified?.order.status).toBe("REFUNDED");

    // Verify UNCERTAIN / SUPPLIER_PROCESSING order blocks Approve & Refund button cleanly
    await page.route("**/api/admin/refunds", (route) =>
      route.fulfill({
        json: {
          ok: true,
          refunds: [
            {
              id: "fixture-uncertain-ref",
              status: "PENDING",
              requestedXtr: 150,
              reason: "Pending reconciliation guard fixture",
              externalRefundError: null,
              createdAt: "2026-12-06T00:00:00Z",
              order: { orderNumber: "TV-MOCK-UNCERTAIN", status: "UNCERTAIN" },
              user: { telegramId: "990000", username: "mock" }
            }
          ]
        }
      })
    );
    await page.getByRole("button", { name: "Refresh records" }).click();
    await expect(page.getByText(/Reconcile supplier status in Orders before approving a refund/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve & Refund" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Reject" })).toBeEnabled();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();
  }
});

test("catalog separates authorize vs publish, blocks double-click/blank numeric, locks live stock, and prevents stale search overwrite", async ({ browser }) => {
  const { ctx, page } = await openAdmin(browser);
  const patchPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
  let releaseDelayedPatch!: () => void;
  const patchGate = new Promise<void>((r) => { releaseDelayedPatch = r; });

  await page.route("**/api/admin/products?*", async (route) => {
    const url = new URL(route.request().url());
    const q = url.searchParams.get("search") ?? "";
    if (q === "STALE_SLOW") {
      await new Promise((r) => setTimeout(r, 300));
      return route.fulfill({
        json: {
          ok: true,
          products: [
            {
              id: "stale-id", sku: "TV-STALE-OLD", supplierProductId: "s-1", supplierSource: "mock",
              title: "Stale Slow Row", supplierCostDecimal: "1.00", supplierStock: 5,
              supplierStockUnlimited: false, deliveryMode: "INSTANT", supplierDeleted: false,
              lowStockThreshold: 2, sellingPriceXtr: 100, markupType: "PERCENTAGE",
              markupPercentage: "20", markupFixedXtr: 0, resaleAuthorized: false,
              isActive: false, isFeatured: false, authorizationNote: null,
              category: { id: "c1", name: "Cat", slug: "cat" }
            }
          ]
        }
      });
    }
    const response = await route.fetch();
    const body = (await response.json()) as { ok: boolean; products: Array<Record<string, unknown>> };
    if (q === "") {
      body.products.unshift({
        id: "http-live-fixture", sku: "TV-HTTP-LIVE", supplierProductId: "http-1", supplierSource: "http",
        title: "Live HTTP Product Fixture", supplierCostDecimal: "2.00", supplierStock: 8,
        supplierStockUnlimited: false, deliveryMode: "INSTANT", supplierDeleted: false,
        lowStockThreshold: 2, sellingPriceXtr: 200, markupType: "PERCENTAGE",
        markupPercentage: "30", markupFixedXtr: 0, resaleAuthorized: false,
        isActive: false, isFeatured: false, authorizationNote: null,
        category: { id: "c1", name: "Developer Tools", slug: "dev-tools" }
      });
    }
    await route.fulfill({ response, json: body });
  });

  await page.route("**/api/admin/products/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    patchPayloads.push({
      url: route.request().url(),
      body: route.request().postDataJSON() as Record<string, unknown>
    });
    await patchGate;
    await route.fulfill({ json: { ok: true } });
  });

  try {
    await nav(page, "Catalog & Pricing").click();
    await expect(page.getByText("TV-HTTP-LIVE")).toBeVisible();

    // Live HTTP stock input stays read-only & blank number rejected before sending
    await page.getByRole("button", { name: "Edit pricing TV-HTTP-LIVE" }).click();
    await expect(page.getByLabel(/Inventory Stock/)).toBeDisabled();
    await page.getByLabel("Percentage (%)").fill("");
    await page.getByLabel("Percentage (%)").evaluate((el: HTMLInputElement) => el.removeAttribute("required"));
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Save Pricing/ }).click();
    await expect(page.getByText("Enter valid numbers in all pricing and stock fields.")).toBeVisible();
    expect(patchPayloads.length).toBe(0);
    await page.getByRole("button", { name: "Close modal" }).click();

    // Cancel confirmation on Authorize performs zero writes
    const promptThenConfirm = (note: string, confirmAccept: boolean) => {
      const handler = async (d: import("@playwright/test").Dialog) => {
        if (d.type() === "prompt") {
          await d.accept(note);
        } else {
          page.off("dialog", handler);
          if (confirmAccept) await d.accept();
          else await d.dismiss();
        }
      };
      page.on("dialog", handler);
    };

    promptThenConfirm("Valid partner agreement fixture", false);
    await page.getByRole("button", { name: "Authorize TV-UNAUTH-GRAY-KEY" }).click();
    expect(patchPayloads.length).toBe(0);

    // Delayed write with second click while busy sends only 1 PATCH & keeps isActive: false
    promptThenConfirm("Valid partner agreement fixture", true);
    const authBtn = page.getByRole("button", { name: "Authorize TV-UNAUTH-GRAY-KEY" });
    await authBtn.click();
    await expect.poll(() => patchPayloads.length).toBe(1);
    await expect(authBtn).toBeDisabled();
    await authBtn.click({ force: true });
    expect(patchPayloads.length).toBe(1);
    expect(patchPayloads[0]?.body).toEqual({
      resaleAuthorized: true,
      isActive: false,
      authorizationNote: "Valid partner agreement fixture"
    });
    releaseDelayedPatch();
    await expect(page.getByText(/authorized; publish separately when ready/)).toBeVisible();

    // Stale slow search must not overwrite newer fast search
    const search = page.getByLabel("Search catalog");
    const table = page.getByRole("table");
    await search.fill("STALE_SLOW");
    await search.fill("TV-UNAUTH");
    await expect(table.getByText("TV-UNAUTH-GRAY-KEY")).toBeVisible();
    await page.waitForTimeout(350);
    await expect(table.getByText("TV-STALE-OLD")).toHaveCount(0);
    await expect(table.getByText("TV-UNAUTH-GRAY-KEY")).toBeVisible();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();
  }
});

test("operations 403 retry, tab mode reset, confirmation target checks, report day clamping, and ANALYST read-only enforcement", async ({ browser }) => {
  // Super Admin workflow checks
  const { ctx, page } = await openAdmin(browser);
  let orders403 = true;
  await page.route("**/api/admin/orders?*", async (route) => {
    if (orders403) {
      return route.fulfill({ status: 403, json: { ok: false } });
    }
    await route.continue();
  });

  try {
    await nav(page, "Orders & Review").click();
    await expect(page.getByRole("alert").filter({ hasText: "You do not have permission to view these records." })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    orders403 = false;
    await page.getByRole("button", { name: "Retry records" }).click();
    await expect(page.getByText("Records loaded. Refresh to check for changes.")).toBeVisible();

    // Switching tabs resets search query cleanly (key={activeTab})
    await page.getByLabel("Search loaded records").fill("reset-me-query");
    await nav(page, "Support").click();
    await expect(page.getByLabel("Search loaded records")).toHaveValue("");
    await nav(page, "Orders & Review").click();
    await expect(page.getByLabel("Search loaded records")).toHaveValue("");

    // Support reply/resolve & Customer suspend confirmation targets (mocked writes to verify exact target ID)
    await page.route("**/api/admin/support", async (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({
          json: {
            ok: true,
            tickets: [
              {
                id: "tkt-target-1", ticketNumber: "SUP-TARGET-1", category: "PAYMENT",
                subject: "Target check", status: "OPEN",
                user: { telegramId: "88001", username: "target_user" },
                messages: [{ id: "m1", senderType: "CUSTOMER", body: "Hello" }]
              }
            ]
          }
        });
      }
      await route.fulfill({ json: { ok: true, message: { id: "m2" } } });
    });
    await nav(page, "Support").click();
    await expect(page.getByText("SUP-TARGET-1")).toBeVisible();
    await page.getByLabel("Reply to SUP-TARGET-1").fill("Operator response check");
    const resolveDialog = page.waitForEvent("dialog");
    const resolveClick = page.getByRole("button", { name: "Resolve" }).first().click();
    expect((await resolveDialog).message()).toContain("SUP-TARGET-1");
    await (await Promise.resolve(resolveDialog)).dismiss();
    await resolveClick;

    await page.route("**/api/admin/customers", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            json: {
              ok: true,
              customers: [{ id: "cust-target-1", telegramId: "8800999", username: "cust_mock", firstName: "Pat", isBlocked: false, ordersCount: 1, totalSpentXtr: 100 }]
            }
          })
        : route.fulfill({ json: { ok: true } })
    );
    await nav(page, "Customers").click();
    await expect(page.getByText("8800999")).toBeVisible();
    const custDialog = page.waitForEvent("dialog");
    const custClick = page.getByRole("button", { name: "Suspend" }).first().click();
    expect((await custDialog).message()).toContain("8800999");
    await (await Promise.resolve(custDialog)).dismiss();
    await custClick;

    // Report days clamping on real API for both JSON and CSV + private cache headers
    const json365 = await page.request.get("/api/admin/reports?days=999");
    expect(json365.ok()).toBe(true);
    expect(json365.headers()["cache-control"]).toContain("no-store");
    expect(((await json365.json()) as { analytics: { periodDays: number } }).analytics.periodDays).toBe(365);

    const csvClamp = await page.request.get("/api/admin/reports?days=-5&format=csv");
    expect(csvClamp.ok()).toBe(true);
    expect(csvClamp.headers()["cache-control"]).toContain("no-store");
    expect(csvClamp.headers()["content-disposition"]).toContain("tindiovault-sales-30d.csv");
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();
  }

  // Read-only ANALYST operator cannot trigger mutating controls in UI or API
  const { ctx: aCtx, page: aPage } = await openAdmin(browser, analystState);
  try {
    await nav(aPage, "Settings").click();
    await expect(aPage.getByText("Only SUPER_ADMIN may modify business settings.")).toBeVisible();
    await expect(aPage.getByRole("button", { name: "Save Business Settings" })).toHaveCount(0);
    await nav(aPage, "Catalog & Pricing").click();
    await expect(aPage.getByRole("button", { name: "Add Category" })).toHaveCount(0);
    await expect(aPage.getByRole("button", { name: /^Authorize/ })).toHaveCount(0);

    const prodRes = await aPage.request.get("/api/admin/products");
    expect(prodRes.status()).toBe(200);
    const prodData = (await prodRes.json()) as { products: Array<{ id: string }> };
    const existingProductId = prodData.products[0]?.id;
    expect(existingProductId).toBeTruthy();

    expect((await aPage.request.patch("/api/admin/settings", { data: { brandName: "Nope" } })).status()).toBe(403);
    expect((await aPage.request.post("/api/admin/supplier", { data: { action: "sync" } })).status()).toBe(403);
    expect((await aPage.request.post("/api/admin/refunds/none/process", { data: { approve: true } })).status()).toBe(403);
    expect((await aPage.request.patch(`/api/admin/products/${existingProductId}`, { data: { markupPercentage: 10 } })).status()).toBe(403);
  } finally {
    await aCtx.close();
  }
});
