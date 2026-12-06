import { expect, test } from "@playwright/test";

const widths = [320, 375, 390, 430, 768, 1024, 1280, 1440];

test("admin overview fits all supported viewport widths without clipping", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/login");
  await page.getByLabel("Operator Email").fill("admin@tindiovault.local");
  await page.getByLabel("Password").fill("ChangeMe!DevOnly123");
  await page.getByRole("button", { name: /Sign In to Console/i }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByText("Profitability Ledger")).toBeVisible();

  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(async () => {
      return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    }, { message: `Admin document overflow at ${width}px` }).toBeLessThanOrEqual(1);
    await expect(page.getByText("Profitability Ledger")).toBeVisible();
  }
});
