import { describe, expect, it } from "vitest";
import {
  HttpStockLaraAdapter,
  UnverifiedSupplierSpecError,
  calculateProfitabilitySummary,
  calculateSellingPriceXtr,
  hasPermission,
  parseEnv,
  redactSecrets,
  signAdminSessionToken,
  signTelegramInitDataForTest,
  verifyAdminSessionToken,
  verifyTelegramInitData
} from "@tindiovault/core";
import { decryptDeliveryData, encryptDeliveryData } from "@tindiovault/db";

describe("Environment safety gates & secret redaction", () => {
  it("defaults to safe non-live flags and blocks production bypasses", () => {
    const devEnv = parseEnv({});
    expect(devEnv.ENABLE_LIVE_PAYMENTS).toBe(false);
    expect(devEnv.ENABLE_LIVE_SUPPLIER_PURCHASES).toBe(false);
    expect(devEnv.SUPPLIER_ADAPTER_MODE).toBe("mock");

    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        ALLOW_DEV_INITDATA_BYPASS: "true",
        DELIVERY_ENCRYPTION_KEY: "a".repeat(64),
        ADMIN_SESSION_SECRET: "super-strong-prod-session-secret-00000001"
      })
    ).toThrow(/ALLOW_DEV_INITDATA_BYPASS/);

    expect(() =>
      parseEnv({
        ENABLE_LIVE_SUPPLIER_PURCHASES: "true",
        SUPPLIER_API_DOCS_VERIFIED: "false"
      })
    ).toThrow(/SUPPLIER_API_DOCS_VERIFIED/);
  });

  it("redacts tokens, URL credentials, and license payloads", () => {
    const clean = redactSecrets({
      botToken: "123456789:ABCDEFghijklmnopqrstuvwxyz1234567",
      databaseUrl: "postgresql://postgres:supersecret@db.host:5432/app",
      nested: { licenseKey: "SECRET-KEY-999", okField: "TV-SKU-1" },
      header: "Bearer my-secret-jwt-token"
    });
    expect(clean.botToken).toBe("[REDACTED]");
    expect(clean.databaseUrl).toBe("postgresql://[REDACTED]:[REDACTED]@db.host:5432/app");
    expect(clean.nested.licenseKey).toBe("[REDACTED]");
    expect(clean.nested.okField).toBe("TV-SKU-1");
    expect(clean.header).toBe("Bearer [REDACTED]");
  });
});

describe("Telegram initData HMAC verification & delivery AES-256-GCM", () => {
  const botToken = "7123456789:AAH_test_bot_token_for_hmac_verification";

  it("verifies valid signed initData and rejects tampered or expired initData", () => {
    const now = Math.floor(Date.now() / 1000);
    const signed = signTelegramInitDataForTest(
      { id: "424242", username: "buyer_one", first_name: "Buyer" },
      botToken,
      now
    );

    const verified = verifyTelegramInitData(signed, botToken, { nowSeconds: now + 30 });
    expect(verified.telegramId).toBe("424242");
    expect(verified.username).toBe("buyer_one");

    const tampered = signed.replace("buyer_one", "attacker");
    expect(() => verifyTelegramInitData(tampered, botToken, { nowSeconds: now + 30 })).toThrow();

    expect(() =>
      verifyTelegramInitData(signed, botToken, { nowSeconds: now + 7200, maxAgeSeconds: 3600 })
    ).toThrow(/expired/i);
  });

  it("encrypts and decrypts delivery credentials with AES-256-GCM", () => {
    const key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const encrypted = encryptDeliveryData({ keys: ["KEY-AAA-111", "KEY-BBB-222"] }, key);
    expect(encrypted.encryptedPayload).not.toContain("KEY-AAA-111");
    const decrypted = JSON.parse(decryptDeliveryData(encrypted, key)) as { keys: string[] };
    expect(decrypted.keys).toEqual(["KEY-AAA-111", "KEY-BBB-222"]);
  });
});

describe("Pricing, profitability & RBAC", () => {
  it("calculates percentage, fixed, margin floor, and price swing caps", () => {
    const pct = calculateSellingPriceXtr({
      supplierCostDecimal: 10,
      supplierFxToUsd: 1,
      xtrUsdPayoutRate: 0.013,
      markupType: "PERCENTAGE",
      markupPercentage: 30,
      markupFixedXtr: 0,
      minProfitMarginPct: 12
    });
    expect(pct.sellingPriceXtr).toBe(1000);
    expect(pct.estimatedProfitUsd).toBe(3);

    const capped = calculateSellingPriceXtr({
      supplierCostDecimal: 20,
      supplierFxToUsd: 1,
      xtrUsdPayoutRate: 0.013,
      markupType: "PERCENTAGE",
      markupPercentage: 30,
      markupFixedXtr: 0,
      minProfitMarginPct: 12,
      currentSellingPriceXtr: 1000,
      maxAutoPriceSwingPct: 20,
      respectPriceSwingGuard: true
    });
    expect(capped.swingCapped).toBe(true);
    expect(capped.sellingPriceXtr).toBe(1200);
  });

  it("accounts for supplier costs, refunds, and hosting costs in profitability", () => {
    const summary = calculateProfitabilitySummary({
      periodDays: 30,
      monthlyHostingCostUsd: 25,
      orders: [
        {
          status: "FULFILLED",
          totalXtr: 1000,
          xtrUsdPayoutRate: 0.013,
          estimatedGrossUsd: 13,
          estimatedSupplierCostUsd: 8,
          estimatedProfitUsd: 5,
          realizedRevenueUsd: 13,
          realizedSupplierCostUsd: 8,
          realizedRefundUsd: 0,
          realizedProfitUsd: 5
        },
        {
          status: "REFUNDED",
          totalXtr: 1000,
          xtrUsdPayoutRate: 0.013,
          estimatedGrossUsd: 13,
          estimatedSupplierCostUsd: 8,
          estimatedProfitUsd: 5,
          realizedRevenueUsd: 13,
          realizedSupplierCostUsd: 0,
          realizedRefundUsd: 13,
          realizedProfitUsd: 0
        }
      ]
    });
    expect(summary.grossXtr).toBe(2000);
    expect(summary.refundedXtr).toBe(1000);
    expect(summary.hostingAllocationUsd).toBe(25);
    // 5 realized profit from fulfilled order + 0 from refunded order - 25 hosting = -20
    expect(summary.realizedProfitUsd).toBe(-20);
  });

  it("enforces admin RBAC and signed session tokens", () => {
    expect(hasPermission("SUPER_ADMIN", "settings:write")).toBe(true);
    expect(hasPermission("ANALYST", "settings:write")).toBe(false);
    expect(hasPermission("ANALYST", "refunds:process")).toBe(false);
    expect(hasPermission("SUPPORT_AGENT", "resale_auth:toggle")).toBe(false);

    const secret = "unit-test-admin-session-secret-0123456789abcdef";
    const token = signAdminSessionToken(
      { id: "adm_1", email: "ops@test.local", name: "Ops", role: "OPS_MANAGER" },
      secret
    );
    const verified = verifyAdminSessionToken(token, secret);
    expect(verified?.role).toBe("OPS_MANAGER");
    expect(verifyAdminSessionToken(token + "tamper", secret)).toBeNull();
  });

  it("blocks HttpStockLaraAdapter when official supplier docs are unverified", async () => {
    const httpAdapter = new HttpStockLaraAdapter({
      baseUrl: "https://supplier.invalid",
      apiKey: "key",
      webhookSecret: "secret-123456789012",
      rateLimitRps: 5,
      timeoutMs: 2000,
      docsVerified: false,
      livePurchasesEnabled: false
    });
    await expect(httpAdapter.listProducts()).rejects.toThrow(UnverifiedSupplierSpecError);
  });
});
