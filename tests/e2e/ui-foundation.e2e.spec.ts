import { expect, test } from "@playwright/test";

const widths = [320, 375, 390, 430, 768, 1024, 1280, 1440];

// Prevent live external script behavior in deterministic UI tests. The existing
// dev-session endpoint must still authenticate using its signed test initData.
async function useDeterministicTelegram(page: import("@playwright/test").Page, theme: "light" | "dark") {
  await page.route("https://telegram.org/js/telegram-web-app.js*", (route) => route.abort());
  await page.addInitScript((initialTheme) => {
    const handlers = new Set<() => void>();
    const fake = {
      initData: "",
      colorScheme: initialTheme,
      ready() {},
      expand() {},
      onEvent(event: string, callback: () => void) { if (event === "themeChanged") handlers.add(callback); },
      offEvent(event: string, callback: () => void) { if (event === "themeChanged") handlers.delete(callback); },
      setTestTheme(value: "light" | "dark") { this.colorScheme = value; handlers.forEach((fn) => fn()); }
    };
    Object.defineProperty(window, "Telegram", { configurable: true, value: { WebApp: fake } });
  }, theme);
}

for (const width of widths) {
  test(`store layout and navigation at ${width}px`, async ({ page }) => {
    await useDeterministicTelegram(page, "light");
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/miniapp");
    await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Storefront navigation" });
    await expect(nav.getByRole("button", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("button", { name: "Catalog", exact: true }).click();
    await expect(nav.getByRole("button", { name: "Catalog", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("JetBrains All Products Pack — 1 Month Voucher").first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `Horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
    for (const button of await nav.getByRole("button").all()) {
      const rect = await button.boundingBox();
      expect(rect?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(rect?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
}

test("dark theme propagates to Mini App dialogs and follows theme changes", async ({ page }) => {
  await useDeterministicTelegram(page, "dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/miniapp");
  const frame = page.getByTestId("miniapp-frame");
  await expect(frame).toHaveAttribute("data-theme", "dark");
  await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
  await page.getByRole("button", { name: "Open customer profile" }).click();
  const dialog = page.getByRole("dialog", { name: "Customer Profile" });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((node) => Boolean(node.closest(".tv-miniapp-frame")))).toBe(true);
  await expect(dialog).toHaveCSS("background-color", "rgb(20, 33, 43)");
  const close = dialog.getByRole("button", { name: "Close modal" });
  expect((await close.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => {
    const api = (window as unknown as { Telegram: { WebApp: { setTestTheme: (theme: "light" | "dark") => void } } }).Telegram.WebApp;
    api.setTestTheme("light");
  });
  await expect(frame).toHaveAttribute("data-theme", "light");
});

test("safe-area padding reserves space for the fixed nav", async ({ page }) => {
  await useDeterministicTelegram(page, "light");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/miniapp");
  await expect(page.getByText("Authorized Digital Keys & Vouchers")).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--tg-safe-area-inset-bottom", "24px");
    document.documentElement.style.setProperty("--tg-content-safe-area-inset-bottom", "10px");
  });
  await expect(page.locator(".tv-store-nav")).toHaveCSS("padding-bottom", "34px");
  await expect(page.locator(".tv-store-shell")).toHaveCSS("padding-bottom", "118px");
  await page.getByRole("navigation", { name: "Storefront navigation" }).getByRole("button", { name: "Catalog", exact: true }).click();
  const search = page.getByLabel("Search products");
  await search.focus();
  // :focus-visible behavior is checked through keyboard interaction rather than mouse focus.
  await page.keyboard.press("Tab");
  const focusedOutline = await page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && getComputedStyle(el).outlineStyle !== "none";
  });
  expect(focusedOutline).toBe(true);
});
