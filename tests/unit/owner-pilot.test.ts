import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { POST as login } from "@/app/api/admin/auth/login/route";
import { POST as logout } from "@/app/api/admin/auth/logout/route";
import { POST as supplierWebhook } from "@/app/api/supplier/webhook/route";
import {
  OWNER_PILOT_PRODUCT_ID, OWNER_PILOT_MAX_XTR, isHostedTester, parseEnv,
  ownerPilotOrderAllowed, resetEnvCache
} from "@tindiovault/core";

export function pilotConfig() {
  return {
    TINDIOVAULT_OWNER_PILOT: "true", PILOT_OWNER_TELEGRAM_ID: "990001",
    PILOT_EXPIRES_AT: new Date(Date.now() + 60 * 60 * 1000).toISOString(), BOT_MODE: "webhook",
    SUPPLIER_ADAPTER_MODE: "http", QUEUE_MODE: "bullmq",
    SUPPLIER_API_BASE_URL: "https://larastock.store/api/test-only",
    SUPPLIER_API_KEY: "synthetic-test-key", SUPPLIER_CURRENCY: "USD",
    SUPPLIER_BALANCE_JSON_PATH: "balance", SUPPLIER_API_DOCS_VERIFIED: "true",
    SUPPLIER_LIVE_CONTRACT_CONFIRMED: "true", SUPPLIER_CATALOG_COMPLETE_CONFIRMED: "true",
    ENABLE_LIVE_PAYMENTS: "true", ENABLE_LIVE_SUPPLIER_PURCHASES: "true"
  };
}

describe("owner sale pilot policy", () => {
  afterEach(() => { vi.unstubAllEnvs(); resetEnvCache(); });
  it("defaults off and rejects incomplete or conflicting private live modes", () => {
    expect(parseEnv({}).TINDIOVAULT_OWNER_PILOT).toBe(false);
    for (const patch of [
      { PILOT_OWNER_TELEGRAM_ID: "" }, { PILOT_OWNER_TELEGRAM_ID: "990001,990002" },
      { PILOT_EXPIRES_AT: "tomorrow" }, { PILOT_EXPIRES_AT: "" },
      { PILOT_EXPIRES_AT: "2099-01-01T00:00:00Z" },
      { TINDIOVAULT_HOSTED_TEST: "true" }, { TINDIOVAULT_MOCK_STAGING: "true" },
      { SUPPLIER_ADAPTER_MODE: "mock" }, { QUEUE_MODE: "inline" },
      { ALLOW_DEV_INITDATA_BYPASS: "true" }, { BOT_MODE: "polling" }
    ]) expect(() => parseEnv({ ...pilotConfig(), ...patch })).toThrow();
  });
  it("admits only the owner but retains owner access after sale expiry", () => {
    const env = parseEnv(pilotConfig());
    expect(isHostedTester("990001", env)).toBe(true);
    expect(isHostedTester("990002", env)).toBe(false);
    expect(isHostedTester("990001", { ...env, PILOT_EXPIRES_AT: "2000-01-01T00:00:00Z" })).toBe(true);
  });
  it("enforces owner, SKU, quantity, price, instant delivery and expiry together", () => {
    const env = parseEnv(pilotConfig());
    const order = { telegramId: "990001", totalXtr: 78, items: [{ quantity: 1, supplierProductId: OWNER_PILOT_PRODUCT_ID, deliveryMode: "INSTANT", supplierCostUsd: 0.75 }] };
    expect(OWNER_PILOT_MAX_XTR).toBe(78);
    expect(ownerPilotOrderAllowed(order, env)).toBe(true);
    for (const patch of [
      { telegramId: "990002" }, { totalXtr: 79 }, { totalXtr: 0 }, { totalXtr: 1.5 },
      { items: [] }, { items: [...order.items, ...order.items] },
      { items: [{ ...order.items[0]!, quantity: 2 }] },
      { items: [{ ...order.items[0]!, supplierCostUsd: 0.76 }] },
      { items: [{ ...order.items[0]!, supplierCostUsd: NaN }] },
      { items: [{ ...order.items[0]!, supplierProductId: "other" }] },
      { items: [{ ...order.items[0]!, deliveryMode: "MANUAL" }] }
    ]) expect(ownerPilotOrderAllowed({ ...order, ...patch }, env)).toBe(false);
    expect(ownerPilotOrderAllowed(order, { ...env, PILOT_EXPIRES_AT: "2000-01-01T00:00:00Z" })).toBe(false);
  });
  it("keeps admin and supplier webhook blocked without relying on hosted mock mode", async () => {
    for (const [key, value] of Object.entries(pilotConfig())) vi.stubEnv(key, value);
    resetEnvCache();
    expect(middleware(new NextRequest("https://test.example/admin" )).status).toBe(404);
    expect(middleware(new NextRequest("https://test.example/miniapp" )).headers.get("X-Robots-Tag")).toContain("noindex");
    for (const handler of [login, logout, supplierWebhook]) {
      expect((await handler(new NextRequest("https://test.example/api/private", { method: "POST" }))).status).toBe(404);
    }
  });
});
