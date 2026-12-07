import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1280, height: 800 }
];

test.describe("TindioVault End-to-End Platform Verification", () => {
  test("blocks unauthenticated admin and Mini App API access and keeps /api/health minimal", async ({
    page,
    request
  }) => {
    const healthRes = await request.get("/api/health");
    expect(healthRes.status()).toBe(200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    expect(healthJson.ok).toBe(true);
    expect(healthJson).not.toHaveProperty("supplierAdapter");
    expect(healthJson).not.toHaveProperty("environment");

    const adminApi = await request.get("/api/admin/overview");
    expect(adminApi.status()).toBe(401);

    const miniApi = await request.get("/api/miniapp/bootstrap");
    expect(miniApi.status()).toBe(401);

    const invalidMiniApi = await request.get("/api/miniapp/bootstrap", {
      headers: { "X-Telegram-Init-Data": "hash=0000&user={}" }
    });
    expect(invalidMiniApi.status()).toBe(401);

    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("completes Mini App browsing, cart, dev Stars checkout, delivery reveal, refund, and support", async ({
    page
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/miniapp");

    // Verify storefront loads, renders delivery badges, and hides unauthorized product
    await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
    await page.getByRole("button", { name: /^Catalog$/i }).click();
    await expect(page.getByText("JetBrains All Products Pack — 1 Month Voucher")).toBeVisible();
    await expect(page.getByText("Instant").first()).toBeVisible();
    await expect(page.getByText("Unverified Supplier SKU")).toHaveCount(0);

    // Search empty state & filter
    await page.getByLabel("Search products").fill("NO_SUCH_PRODUCT_XYZ");
    await expect(page.getByText("No verified products found")).toBeVisible();
    await page.getByLabel("Search products").fill("JetBrains");
    await expect(page.getByText("Privacy Shield VPN Plus — 3 Month Key")).toHaveCount(0);
    await expect(page.getByText("JetBrains All Products Pack — 1 Month Voucher")).toBeVisible();

    // Add to cart -> go to Cart -> Accept Terms -> Checkout
    await page.getByRole("button", { name: "Add" }).first().click();
    await page.getByRole("button", { name: /Cart \(1\)/i }).click();
    await page.getByRole("button", { name: "Accept Terms" }).click();
    await expect(page.getByText("Terms & Conditions accepted")).toBeVisible();

    await page.getByRole("button", { name: /Checkout/i }).click();
    await expect(page.getByText("Live Payments Guard Active")).toBeVisible();
    await page.getByRole("button", { name: /Simulate Verified Stars Payment/i }).click();

    // Verify FULFILLED order and encrypted delivery reveal
    await expect(
      page.getByRole("article", { name: /^Order TV-/ }).filter({ has: page.getByText("Delivered", { exact: true }) }).first()
    ).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: /Reveal Key \/ Delivery/i }).first().click();
    await expect(page.getByText(/MOCK-TV-DEV-JETBRAINS-1M/)).toBeVisible();
    await page.getByLabel("Close modal").click();

    // Request refund
    await page.getByRole("button", { name: "Request Refund" }).first().click();
    await page.getByPlaceholder("Explain the issue with your order or key...").fill("Testing refund UI flow");
    await page.getByRole("button", { name: "Submit Refund Request" }).click();
    await expect(
      page.getByRole("article", { name: /^Order TV-/ }).filter({ has: page.getByText("Refund requested", { exact: true }) }).first()
    ).toBeVisible();

    // Support center ticket
    await page.getByRole("button", { name: /^Support$/i }).click();
    await page.getByPlaceholder("Short summary of your issue").fill("Invoice verification check");
    await page.getByPlaceholder("Include order number if applicable...").fill("Please verify ticket flow");
    await page.getByRole("button", { name: "Submit Ticket" }).click();
    await expect(page.getByText("Invoice verification check")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("authenticates admin, verifies analytics, refunds, supplier sync, and responsive viewports", async ({
    page
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/admin/login");
    await page.getByLabel("Operator Email").fill("admin@tindiovault.local");
    await page.getByLabel("Password").fill("ChangeMe!DevOnly123");
    await page.getByRole("button", { name: /Sign In to Console/i }).click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByText("Profitability Ledger")).toBeVisible();

    // Approve pending refund created in prior test
    await page.getByRole("button", { name: "Refunds", exact: true }).click();
    await expect(page.getByText("Records loaded. Refresh to check for changes.")).toBeVisible();
    const approveBtn = page.getByRole("button", { name: "Approve & Refund" }).first();
    if (await approveBtn.isVisible()) {
      page.once("dialog", (dialog) => dialog.accept());
      await approveBtn.click();
      await expect(page.getByText("Refund processed")).toBeVisible();
    }

    // Verify Catalog shows delivery mode, source tags, and both Authorized and Unverified items
    await page.getByRole("button", { name: "Catalog & Pricing" }).click();
    await expect(page.getByText("TV-UNAUTH-GRAY-KEY")).toBeVisible();
    await expect(page.getByText("INSTANT").first()).toBeVisible();

    // Trigger Supplier Sync
    await page.getByRole("button", { name: "Supplier Status" }).click();
    await expect(page.getByRole("button", { name: "Sync Catalog Now" })).toBeEnabled();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Sync Catalog Now" }).click();
    await expect(page.getByText(/Synced \d+ products/)).toBeVisible();

    // Verify responsive viewports on /admin and /miniapp have zero horizontal overflow
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/miniapp");
      await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
      const miniOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(miniOverflow, `/miniapp overflow at ${vp.name}`).toBe(false);

      await page.goto("/admin");
      await expect(page.getByText("Profitability Ledger")).toBeVisible();
      const adminOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(adminOverflow, `/admin overflow at ${vp.name}`).toBe(false);
    }

    expect(errors).toEqual([]);
  });
});
