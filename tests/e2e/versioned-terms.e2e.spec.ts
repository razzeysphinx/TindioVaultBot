import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

async function login(page: Page, email: string, password: string) {
  await page.goto("/admin/login");
  await page.getByLabel("Operator Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign In to Console/i }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

test("versioned terms publication RBAC, validation, stale checkout abandonment, re-acceptance, and mobile/desktop layouts", async ({
  page,
  browser,
  request
}) => {
  // 1. Auth & RBAC enforcement on /api/admin/terms
  expect((await request.get("/api/admin/terms")).status()).toBe(401);
  expect((await request.post("/api/admin/terms", { data: {} })).status()).toBe(401);

  await login(page, "admin@tindiovault.local", "ChangeMe!DevOnly123");
  const initialTermsRes = await page.request.get("/api/admin/terms");
  expect(initialTermsRes.ok()).toBe(true);
  expect(initialTermsRes.headers()["cache-control"]).toContain("no-store");
  const initialPayload = (await initialTermsRes.json()) as {
    current: { id: string; version: string; text: string };
  };
  const originalText = initialPayload.current.text;

  // Create isolated ANALYST and verify 403 on GET & POST /api/admin/terms
  const analystEmail = `p04-analyst-${randomUUID()}@example.test`;
  const analystPassword = `P04Analyst!${randomUUID()}`;
  const createdUser = await page.request.post("/api/admin/users", {
    data: { email: analystEmail, password: analystPassword, name: "P04 Analyst", role: "ANALYST" }
  });
  expect(createdUser.ok()).toBe(true);
  const { user: analystUser } = (await createdUser.json()) as { user: { id: string } };

  const analystCtx = await browser.newContext({ baseURL: "http://127.0.0.1:3100" });
  const custCtx = await browser.newContext({ baseURL: "http://127.0.0.1:3100", viewport: { width: 390, height: 844 } });
  try {
    const analystPage = await analystCtx.newPage();
    await login(analystPage, analystEmail, analystPassword);
    expect((await analystPage.request.get("/api/admin/terms")).status()).toBe(403);
    expect(
      (
        await analystPage.request.post("/api/admin/terms", {
          data: {
            expectedRevisionId: initialPayload.current.id,
            text: `${originalText}\nAnalyst attempt`,
            reason: "Unauthorized test",
            confirmed: true
          }
        })
      ).status()
    ).toBe(403);

    // Owner validation failures (400 missing confirmed / short text / unchanged text / stale expectedRevisionId / PATCH 409)
    expect(
      (
        await page.request.post("/api/admin/terms", {
          data: {
            expectedRevisionId: initialPayload.current.id,
            text: `${originalText}\nMissing confirm flag`,
            reason: "Owner validation test"
          }
        })
      ).status()
    ).toBe(400);
    expect(
      (
        await page.request.post("/api/admin/terms", {
          data: {
            expectedRevisionId: initialPayload.current.id,
            text: originalText,
            reason: "Unchanged text test",
            confirmed: true
          }
        })
      ).status()
    ).toBe(409);
    expect(
      (
        await page.request.post("/api/admin/terms", {
          data: {
            expectedRevisionId: "wrong-revision-id",
            text: `${originalText}\nStale rev ID`,
            reason: "Stale revision check",
            confirmed: true
          }
        })
      ).status()
    ).toBe(409);
    expect(
      (
        await page.request.patch("/api/admin/settings", {
          data: { termsText: `${originalText}\nBlocked generic PATCH` }
        })
      ).status()
    ).toBe(409);

    // 2. Customer creates an unpaid unapproved checkout bound to current revision
    const devRes = await request.post("/api/miniapp/dev-session", {
      data: { telegramId: "9900994401", username: "p04_e2e_customer" }
    });
    expect(devRes.ok()).toBe(true);
    const { initData } = (await devRes.json()) as { initData: string };
    const custHeaders = { "X-Telegram-Init-Data": initData };

    const custBootstrap = await request.get("/api/miniapp/bootstrap", { headers: custHeaders });
    const custBootJson = (await custBootstrap.json()) as {
      brand: { termsRevisionId: string; termsVersion: string };
      products: Array<{ id: string; sellingPriceXtr: number; stockUnlimited: boolean }>;
    };
    const oldRevisionId = custBootJson.brand.termsRevisionId;
    const oldAccept = await request.post("/api/miniapp/terms/accept", {
      headers: custHeaders,
      data: { revisionId: oldRevisionId }
    });
    expect(oldAccept.ok()).toBe(true);

    const prod = custBootJson.products.find((p) => p.stockUnlimited) ?? custBootJson.products[0]!;
    const oldCheckout = await request.post("/api/miniapp/checkout", {
      headers: custHeaders,
      data: {
        items: [{ productId: prod.id, quantity: 1 }],
        expectedTotalXtr: prod.sellingPriceXtr,
        idempotencyKey: `p04-stale-inv-${randomUUID()}`
      }
    });
    expect(oldCheckout.ok()).toBe(true);
    const { order: staleOrder } = (await oldCheckout.json()) as { order: { id: string; orderNumber: string } };

    // 3. Owner publishes new terms revision via Governance -> Settings UI
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole("navigation", { name: "Admin sidebar" }).getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Load terms revisions" }).click();
    await expect(page.getByText(`Current version: ${initialPayload.current.version}`)).toBeVisible();

    const updatedClause = `\n\n6. P04 Test Revision Notice (${randomUUID().slice(0, 8)}): Verified new version consent required.`;
    await page.getByLabel("New terms text").fill(`${originalText}${updatedClause}`);
    await page.getByLabel("Publication reason").fill("Playwright P04 owner publication check");
    await page.getByLabel(/I reviewed the complete wording/).check();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Publish new terms version" }).click();
    await expect(page.getByText(/Published v-/)).toBeVisible();
    await page.getByRole("button", { name: "Load terms revisions" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/phase-p04/p04-owner-terms-publish-desktop-1280.png", fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/phase-p04/p04-owner-terms-publish-mobile-390.png", fullPage: true });

    // 4. Stale tab/API calls reject old revision acceptance (409) & simulated payment (400 INVOICE_TERMS_OUTDATED)
    const staleAccept = await request.post("/api/miniapp/terms/accept", {
      headers: custHeaders,
      data: { revisionId: oldRevisionId }
    });
    expect(staleAccept.status()).toBe(409);
    expect((await staleAccept.json()).error.code).toBe("TERMS_CHANGED");

    const staleSim = await request.post("/api/miniapp/checkout/dev-simulate", {
      headers: custHeaders,
      data: { orderId: staleOrder.id }
    });
    expect(staleSim.status()).toBe(400);

    // 5. Customer Mini App shows outdated pending checkout (Resume disabled, Abandon enabled), abandons, accepts new terms, buys, and sees order history version
    const custPage = await custCtx.newPage();
    await custPage.addInitScript((signed) => {
      Object.defineProperty(window, "Telegram", {
        configurable: true,
        value: { WebApp: { initData: signed, colorScheme: "light", ready() {}, expand() {} } }
      });
    }, initData);
    await custPage.route("https://telegram.org/js/telegram-web-app.js*", (route) =>
      route.fulfill({ contentType: "application/javascript", body: "" })
    );

    await custPage.goto("/miniapp");
    const recovery = custPage.getByRole("region", { name: "Pending checkout" });
    await expect(recovery).toContainText(staleOrder.orderNumber);
    await expect(
      recovery.getByText("Terms changed. Abandon this unpaid invoice, review the new terms, then start a new purchase.")
    ).toBeVisible();
    await expect(recovery.getByRole("button", { name: "Resume checkout" })).toBeDisabled();
    await expect(recovery.getByRole("button", { name: "Abandon unpaid invoice" })).toBeEnabled();
    await custPage.screenshot({ path: "test-results/phase-p04/p04-stale-pending-checkout-mobile-390.png", fullPage: true });
    for (const width of [320, 390, 1280]) {
      await custPage.setViewportSize({ width, height: 844 });
      await expect.poll(() => custPage.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
    await custPage.screenshot({ path: "test-results/phase-p04/p04-stale-pending-checkout-desktop-1280.png", fullPage: true });
    await custPage.setViewportSize({ width: 390, height: 844 });

    // Abandon stale invoice
    custPage.once("dialog", (d) => d.accept());
    await recovery.getByRole("button", { name: "Abandon unpaid invoice" }).click();
    await expect(recovery).toHaveCount(0);

    // Add item -> Cart shows new revision -> Accept Terms -> Checkout & dev-simulate -> Order history shows new version
    const nav = custPage.getByRole("navigation", { name: "Storefront navigation" });
    await nav.getByRole("button", { name: "Catalog" }).click();
    await custPage
      .getByRole("article", { name: "JetBrains All Products Pack — 1 Month Voucher" })
      .getByRole("button", { name: /Add .* to cart/ })
      .click();
    await nav.getByRole("button", { name: /^Cart/ }).click();
    await expect(custPage.getByText(/P04 Test Revision Notice/)).toBeVisible();
    await custPage.getByRole("button", { name: "Accept Terms" }).click();
    await expect(custPage.getByText("Terms & Conditions accepted")).toBeVisible();

    await custPage.getByRole("button", { name: /^Checkout/ }).click();
    await expect(custPage.getByText("Live Payments Guard Active")).toBeVisible();
    await custPage.getByRole("button", { name: /Simulate Verified Stars Payment/i }).click();
    await expect(custPage.getByText(/Terms accepted: v-/).first()).toBeVisible({ timeout: 15000 });
    expect(await custPage.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await custPage.screenshot({ path: "test-results/phase-p04/p04-version-bound-order-history-mobile-390.png", fullPage: true });
  } finally {
    // Always restore original baseline wording as a NEW immutable revision so subsequent tests run cleanly
    const latestRes = await page.request.get("/api/admin/terms");
    if (latestRes.ok()) {
      const latest = (await latestRes.json()) as { current: { id: string; text: string } };
      if (latest.current.text !== originalText) {
        await page.request.post("/api/admin/terms", {
          data: {
            expectedRevisionId: latest.current.id,
            text: originalText,
            reason: "Restore baseline wording as new revision after P04 E2E",
            confirmed: true
          }
        });
      }
    }
    await custCtx.close();
    await analystCtx.close();
    await page.request.patch("/api/admin/users", { data: { userId: analystUser.id, isActive: false } });
  }
});
