import { expect, test } from "@playwright/test";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";

test("same Telegram customer resumes one checkout across sessions; other customer cannot abandon", async ({
  request,
  browser
}) => {
  async function session(id: string) {
    const r = await request.post("/api/miniapp/dev-session", {
      data: { telegramId: id, username: `p02_${id}` }
    });
    expect(r.ok()).toBe(true);
    const { initData } = (await r.json()) as { initData: string };
    const headers = { "X-Telegram-Init-Data": initData };
    expect((await acceptFixtureTermsHttp(request, headers)).ok()).toBe(true);
    return { initData, headers };
  }

  const first = await session("9900882201");
  const second = await session("9900882201");
  const other = await session("9900882202");

  const catalog = await request.get("/api/miniapp/products?inStock=true", { headers: first.headers });
  expect(catalog.ok()).toBe(true);
  const { items } = (await catalog.json()) as {
    items: Array<{ id: string; sellingPriceXtr: number; stockUnlimited: boolean }>;
  };
  const item = items.find((i) => i.stockUnlimited) ?? items[0]!;
  expect(item).toBeTruthy();

  const body = { items: [{ productId: item.id, quantity: 1 }], expectedTotalXtr: item.sellingPriceXtr };
  const a = await request.post("/api/miniapp/checkout", {
    headers: first.headers,
    data: { ...body, idempotencyKey: "p02-e2e-first" }
  });
  expect(a.ok()).toBe(true);
  const { order } = (await a.json()) as { order: { id: string; orderNumber: string } };

  const b = await request.post("/api/miniapp/checkout", {
    headers: second.headers,
    data: { ...body, idempotencyKey: "p02-e2e-second" }
  });
  expect(b.ok()).toBe(true);
  expect((await b.json()).order.id).toBe(order.id);

  expect(
    (await request.delete("/api/miniapp/checkout", { headers: other.headers, data: { orderId: order.id } })).status()
  ).toBe(404);

  const ctx = await browser.newContext({ baseURL: "http://127.0.0.1:3100", viewport: { width: 390, height: 844 } });
  try {
    const page = await ctx.newPage();
    await page.addInitScript((signed) => {
      Object.defineProperty(window, "Telegram", {
        configurable: true,
        value: { WebApp: { initData: signed, ready() {}, expand() {} } }
      });
    }, second.initData);
    await page.route("https://telegram.org/js/telegram-web-app.js*", (route) =>
      route.fulfill({ contentType: "application/javascript", body: "" })
    );

    await page.goto("/miniapp");
    const recovery = page.getByRole("region", { name: "Pending checkout" });
    await expect(recovery).toContainText(order.orderNumber);
    await page.reload();
    await expect(recovery).toContainText(order.orderNumber);
    await expect(recovery.getByRole("button", { name: "Resume checkout" })).toBeEnabled();

    page.once("dialog", (d) => d.accept());
    await recovery.getByRole("button", { name: "Abandon unpaid invoice" }).click();
    await expect(recovery).toHaveCount(0);

    const old = await request.post("/api/miniapp/checkout", {
      headers: second.headers,
      data: { ...body, idempotencyKey: "p02-e2e-second" }
    });
    expect(old.status()).toBe(409);

    const fresh = await request.post("/api/miniapp/checkout", {
      headers: first.headers,
      data: { ...body, idempotencyKey: "p02-e2e-fresh" }
    });
    expect(fresh.ok()).toBe(true);
    const freshData = (await fresh.json()) as { order: { id: string } };
    expect(freshData.order.id).not.toBe(order.id);
    // Cleanly abandon fixture invoice left open so isolated user state stays tidy
    expect(
      (await request.delete("/api/miniapp/checkout", { headers: first.headers, data: { orderId: freshData.order.id } })).ok()
    ).toBe(true);
  } finally {
    await ctx.close();
  }
});

test("resumes pending checkout via dev simulation, captures responsive recovery views, blocks stale key replay, and prevents blind clearing of held orders", async ({
  request,
  browser
}) => {
  const devRes = await request.post("/api/miniapp/dev-session", {
    data: { telegramId: "9900882203", username: "p02_resume_sim" }
  });
  expect(devRes.ok()).toBe(true);
  const { initData } = (await devRes.json()) as { initData: string };
  const headers = { "X-Telegram-Init-Data": initData };
  expect((await acceptFixtureTermsHttp(request, headers)).ok()).toBe(true);

  const catalog = await request.get("/api/miniapp/products?inStock=true", { headers });
  const { items } = (await catalog.json()) as {
    items: Array<{ id: string; sellingPriceXtr: number; stockUnlimited: boolean }>;
  };
  const item = items.find((i) => i.stockUnlimited) ?? items[0]!;
  const checkoutRes = await request.post("/api/miniapp/checkout", {
    headers,
    data: {
      items: [{ productId: item.id, quantity: 1 }],
      expectedTotalXtr: item.sellingPriceXtr,
      idempotencyKey: "p02-resume-sim-key-01"
    }
  });
  expect(checkoutRes.ok()).toBe(true);
  const { order } = (await checkoutRes.json()) as { order: { id: string; orderNumber: string } };

  const ctx = await browser.newContext({ baseURL: "http://127.0.0.1:3100", viewport: { width: 390, height: 844 } });
  try {
    const page = await ctx.newPage();
    await page.addInitScript((signed) => {
      Object.defineProperty(window, "Telegram", {
        configurable: true,
        value: { WebApp: { initData: signed, ready() {}, expand() {} } }
      });
    }, initData);
    await page.route("https://telegram.org/js/telegram-web-app.js*", (route) =>
      route.fulfill({ contentType: "application/javascript", body: "" })
    );

    await page.goto("/miniapp");
    const recovery = page.getByRole("region", { name: "Pending checkout" });
    await expect(recovery).toContainText(order.orderNumber);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/phase-p02/miniapp-pending-recovery-390.png", fullPage: true });

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(recovery).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/phase-p02/miniapp-pending-recovery-1280.png", fullPage: true });

    await recovery.getByRole("button", { name: "Resume checkout" }).click();
    await expect(page.getByText("Live Payments Guard Active")).toBeVisible();
    await page.getByRole("button", { name: /Simulate Verified Stars Payment/i }).click();
    await expect(page.getByText(`Order ${order.orderNumber} is FULFILLED`)).toBeVisible();
    await expect(recovery).toHaveCount(0);

    // Terminal settled key must not issue a replacement payable checkout
    const replaySettled = await request.post("/api/miniapp/checkout", {
      headers,
      data: {
        items: [{ productId: item.id, quantity: 1 }],
        expectedTotalXtr: item.sellingPriceXtr,
        idempotencyKey: "p02-resume-sim-key-01"
      }
    });
    expect(replaySettled.status()).toBe(409);
  } finally {
    await ctx.close();
  }

  // Admin Mark Reviewed cannot blindly clear a manual-review hold on an UNCERTAIN order
  const adminCtx = await browser.newContext({ baseURL: "http://127.0.0.1:3100", viewport: { width: 1280, height: 800 } });
  try {
    const adminPage = await adminCtx.newPage();
    await adminPage.goto("/admin/login");
    await adminPage.getByLabel("Operator Email").fill("admin@tindiovault.local");
    await adminPage.getByLabel("Password").fill("ChangeMe!DevOnly123");
    await adminPage.getByRole("button", { name: /Sign In to Console/i }).click();
    await expect(adminPage).toHaveURL(/\/admin$/);

    const faultRes = await adminPage.request.post("/api/admin/supplier", {
      data: { action: "set_mock_fault_mode", faultMode: "uncertain_then_reconcile_fulfilled" }
    });
    expect(faultRes.ok()).toBe(true);

    try {
      const heldDev = await request.post("/api/miniapp/dev-session", {
        data: { telegramId: "9900882204", username: "p02_held_review" }
      });
      const heldInit = ((await heldDev.json()) as { initData: string }).initData;
      const heldHeaders = { "X-Telegram-Init-Data": heldInit };
      expect((await acceptFixtureTermsHttp(request, heldHeaders)).ok()).toBe(true);

      const heldCheckout = await request.post("/api/miniapp/checkout", {
        headers: heldHeaders,
        data: {
          items: [{ productId: item.id, quantity: 1 }],
          expectedTotalXtr: item.sellingPriceXtr,
          idempotencyKey: "p02-held-admin-check-01"
        }
      });
      expect(heldCheckout.ok()).toBe(true);
      const heldOrder = ((await heldCheckout.json()) as { order: { id: string } }).order;

      const simRes = await request.post("/api/miniapp/checkout/dev-simulate", {
        headers: heldHeaders,
        data: { orderId: heldOrder.id }
      });
      expect(simRes.ok()).toBe(true);
      expect(((await simRes.json()) as { order: { status: string } }).order.status).toBe("UNCERTAIN");

      const blindClear = await adminPage.request.patch("/api/admin/orders", {
        data: { orderId: heldOrder.id, reviewNote: "Attempting blind release", clearManualReview: true }
      });
      expect(blindClear.status()).toBe(409);

      const noteOnly = await adminPage.request.patch("/api/admin/orders", {
        data: { orderId: heldOrder.id, reviewNote: "Recorded investigation note safely", clearManualReview: false }
      });
      expect(noteOnly.ok()).toBe(true);
      expect(((await noteOnly.json()) as { order: { requiresManualReview: boolean } }).order.requiresManualReview).toBe(true);
    } finally {
      await adminPage.request.post("/api/admin/supplier", {
        data: { action: "set_mock_fault_mode", faultMode: "normal" }
      });
    }
  } finally {
    await adminCtx.close();
  }
});
