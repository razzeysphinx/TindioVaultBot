import { expect, test } from "@playwright/test";

for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440]) {
  test(`public landing page layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Digital access.");
    const openStore = page.getByRole("link", { name: "Open store on Telegram" });
    await expect(openStore).toHaveAttribute("href", "https://t.me/tindiovault_test_bot");
    expect((await openStore.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(page.getByText("SAFE MODE · MOCK SUPPLIER")).toHaveCount(0);
    await expect(page.getByText("Payment Invariant")).toHaveCount(0);
    await page.getByRole("link", { name: "How it works", exact: true }).click();
    await expect(page).toHaveURL(/#how-it-works$/);
    await expect(page.getByRole("heading", { name: "Three steps to your purchase" })).toBeVisible();
    await page.getByRole("link", { name: "Help", exact: true }).click();
    const faq = page.getByText("How do payments work?", { exact: true });
    await faq.click();
    await expect(page.getByText(/Eligible digital purchases inside the Telegram store/)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("operator sign-in remains authenticated", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Operator sign in" }).click();
  await expect(page).toHaveURL(/\/admin\/login/);
});
