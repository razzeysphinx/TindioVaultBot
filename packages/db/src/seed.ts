import { createHash, randomBytes, scryptSync } from "node:crypto";
import { pathToFileURL } from "node:url";
import type { PrismaClient } from "@prisma/client";
import { getPrisma } from "./client.js";

export function hashAdminPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export const DEFAULT_TERMS_TEXT = [
  "TindioVault Digital Goods Terms of Service (v2026-12-01)",
  "1. Digital Delivery: Verified license keys and account credentials are delivered digitally via Telegram Bot and Mini App immediately after Telegram Stars (XTR) payment verification.",
  "2. Authorized Products Only: TindioVault only sells digital goods with verified supplier resale authorization.",
  "3. Refunds & Support: If a delivery fails, arrives invalid, or cannot be fulfilled by the supplier, contact /paysupport or request a refund from your Order History. Approved refunds are returned in Telegram Stars (XTR).",
  "4. Acceptable Use: Credentials must not be resold or shared in violation of the issuer's terms."
].join("\n\n");

export interface SeedResult {
  adminEmail: string;
  categoriesCount: number;
  productsCount: number;
  authorizedCount: number;
}

export async function seedDatabase(prisma: PrismaClient = getPrisma()): Promise<SeedResult> {
  const adminEmail = process.env.ADMIN_SEED_EMAIL ?? "admin@tindiovault.local";
  const adminPassword = process.env.ADMIN_SEED_PASSWORD ?? "ChangeMe!DevOnly123";

  await prisma.businessSetting.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      brandName: process.env.APP_BRAND_NAME ?? "TindioVault",
      supportHandle: process.env.APP_SUPPORT_HANDLE ?? "@TindioVaultSupport",
      termsVersion: "2026-12-01",
      termsText: DEFAULT_TERMS_TEXT,
      xtrUsdPayoutRate: Number(process.env.DEFAULT_XTR_USD_PAYOUT_RATE ?? "0.013"),
      supplierFxToUsd: Number(process.env.DEFAULT_SUPPLIER_FX_TO_USD ?? "1.0"),
      defaultMarkupType: "PERCENTAGE",
      defaultMarkupPercentage: 35,
      defaultMarkupFixedXtr: 0,
      minProfitMarginPct: 12,
      maxAutoPriceSwingPct: 25,
      monthlyHostingCostUsd: Number(process.env.DEFAULT_MONTHLY_HOSTING_COST_USD ?? "25.00"),
      lowSupplierBalanceUsd: Number(process.env.DEFAULT_LOW_SUPPLIER_BALANCE_USD ?? "50.00"),
      livePaymentsEnabled: false,
      liveSupplierPurchasesEnabled: false
    }
  });

  await prisma.adminUser.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      email: adminEmail,
      name: "Vault Super Admin",
      passwordHash: hashAdminPassword(adminPassword),
      role: "SUPER_ADMIN",
      isActive: true
    }
  });

  // Non-privileged support & analyst demo accounts in non-production environments only
  if (process.env.NODE_ENV !== "production") {
    const devSeedPasswordHash = hashAdminPassword(
      createHash("sha256").update(adminPassword + ":support").digest("hex").slice(0, 16) + "!"
    );
    await prisma.adminUser.upsert({
      where: { email: "analyst@tindiovault.local" },
      update: {},
      create: {
        email: "analyst@tindiovault.local",
        name: "Vault Analyst",
        passwordHash: devSeedPasswordHash,
        role: "ANALYST",
        isActive: true
      }
    });
  }

  const categories = [
    {
      slug: "developer-tools",
      name: "Developer Tools",
      description: "IDE licenses, API credits, and cloud utility passes.",
      icon: "terminal",
      sortOrder: 1
    },
    {
      slug: "streaming-media",
      name: "Media & Creative",
      description: "Design, audio, and productivity software vouchers.",
      icon: "sparkles",
      sortOrder: 2
    },
    {
      slug: "security-vpn",
      name: "Security & Privacy",
      description: "Encrypted VPN passes and password vault keys.",
      icon: "shield",
      sortOrder: 3
    },
    {
      slug: "gift-vouchers",
      name: "Digital Vouchers",
      description: "Verified multi-region prepaid digital gift codes.",
      icon: "ticket",
      sortOrder: 4
    }
  ];

  const categoryBySlug = new Map<string, string>();
  for (const cat of categories) {
    const row = await prisma.category.upsert({
      where: { slug: cat.slug },
      update: { name: cat.name, description: cat.description, icon: cat.icon, sortOrder: cat.sortOrder },
      create: cat
    });
    categoryBySlug.set(cat.slug, row.id);
  }

  const products = [
    {
      sku: "TV-DEV-JETBRAINS-1M",
      supplierProductId: "MOCK-SL-101",
      categorySlug: "developer-tools",
      title: "JetBrains All Products Pack — 1 Month Voucher",
      slug: "jetbrains-all-products-1m",
      shortDescription: "Official 30-day activation voucher for JetBrains desktop IDEs.",
      description:
        "Instant digital activation code redeemable on your personal JetBrains account. Valid worldwide with 30-day replacement warranty.",
      deliveryInstructions: "Redeem at account.jetbrains.com/voucher within 7 days of delivery.",
      warrantyTerms: "30-day warranty against invalid or already-redeemed voucher codes.",
      supplierCostDecimal: 8.5,
      supplierStock: 42,
      sellingPriceXtr: 900,
      markupType: "PERCENTAGE" as const,
      markupPercentage: 37.65,
      markupFixedXtr: 0,
      resaleAuthorized: true,
      isActive: true,
      isFeatured: true,
      authorizationNote: "Verified authorized digital voucher distribution (Mock Catalog)"
    },
    {
      sku: "TV-SEC-PROTON-3M",
      supplierProductId: "MOCK-SL-102",
      categorySlug: "security-vpn",
      title: "Privacy Shield VPN Plus — 3 Month Key",
      slug: "privacy-shield-vpn-3m",
      shortDescription: "Multi-device WireGuard VPN voucher for up to 10 devices.",
      description:
        "Redeemable subscription voucher providing high-speed encrypted routing across 65+ regions without logging.",
      deliveryInstructions: "Apply code under Billing > Gift Voucher in your account settings.",
      warrantyTerms: "Full 90-day replacement guarantee via TindioVault /paysupport.",
      supplierCostDecimal: 6.2,
      supplierStock: 28,
      sellingPriceXtr: 660,
      markupType: "PERCENTAGE" as const,
      markupPercentage: 38.39,
      markupFixedXtr: 0,
      resaleAuthorized: true,
      isActive: true,
      isFeatured: true,
      authorizationNote: "Verified authorized digital voucher distribution (Mock Catalog)"
    },
    {
      sku: "TV-MED-DESIGNPRO-1M",
      supplierProductId: "MOCK-SL-103",
      categorySlug: "streaming-media",
      title: "Studio Vector Pro — 1 Month Seat Code",
      slug: "studio-vector-pro-1m",
      shortDescription: "Commercial vector and UI prototyping workspace pass.",
      description:
        "Single-seat 30-day activation key for cloud design collaboration and SVG asset export.",
      deliveryInstructions: "Paste activation token in Workspace Plan > Redeem License.",
      warrantyTerms: "30-day guarantee on unused license activation.",
      supplierCostDecimal: 5.0,
      supplierStock: 16,
      sellingPriceXtr: 540,
      markupType: "HYBRID" as const,
      markupPercentage: 30,
      markupFixedXtr: 40,
      resaleAuthorized: true,
      isActive: true,
      isFeatured: false,
      authorizationNote: "Verified authorized digital voucher distribution (Mock Catalog)"
    },
    {
      sku: "TV-GFT-CLOUDCREDIT-10",
      supplierProductId: "MOCK-SL-104",
      categorySlug: "gift-vouchers",
      title: "Cloud Sandbox $10 Starter Voucher",
      slug: "cloud-sandbox-10-voucher",
      shortDescription: "Instant $10 developer sandbox credit code.",
      description:
        "Prepaid digital voucher adding $10 compute credit to eligible developer accounts.",
      deliveryInstructions: "Enter promo voucher in Billing > Credits.",
      warrantyTerms: "Guaranteed valid on issuance.",
      supplierCostDecimal: 7.4,
      supplierStock: 0,
      sellingPriceXtr: 780,
      markupType: "FIXED_XTR" as const,
      markupPercentage: 0,
      markupFixedXtr: 210,
      resaleAuthorized: true,
      isActive: true,
      isFeatured: false,
      authorizationNote: "Verified authorized voucher (currently out of stock for edge-case testing)"
    },
    {
      sku: "TV-UNAUTH-GRAY-KEY",
      supplierProductId: "MOCK-SL-999",
      categorySlug: "developer-tools",
      title: "Unverified Supplier SKU (Pending Resale Auth)",
      slug: "unverified-supplier-sku-999",
      shortDescription: "Held back until supplier resale authorization is verified.",
      description:
        "Synced from supplier catalog without verified resale authorization. Hidden from storefront and blocked at checkout.",
      deliveryInstructions: null,
      warrantyTerms: null,
      supplierCostDecimal: 4.0,
      supplierStock: 50,
      sellingPriceXtr: 450,
      markupType: "PERCENTAGE" as const,
      markupPercentage: 45,
      markupFixedXtr: 0,
      resaleAuthorized: false,
      isActive: false,
      isFeatured: false,
      authorizationNote: "Awaiting supplier resale verification"
    }
  ];

  let authorizedCount = 0;
  for (const p of products) {
    const categoryId = categoryBySlug.get(p.categorySlug);
    if (!categoryId) continue;
    if (p.resaleAuthorized) authorizedCount += 1;

    await prisma.product.upsert({
      where: { supplierProductId: p.supplierProductId },
      update: {},
      create: {
        sku: p.sku,
        supplierProductId: p.supplierProductId,
        categoryId,
        title: p.title,
        slug: p.slug,
        shortDescription: p.shortDescription,
        description: p.description,
        deliveryInstructions: p.deliveryInstructions,
        warrantyTerms: p.warrantyTerms,
        supplierCostDecimal: p.supplierCostDecimal,
        supplierCurrency: "USD",
        supplierStock: p.supplierStock,
        sellingPriceXtr: p.sellingPriceXtr,
        markupType: p.markupType,
        markupPercentage: p.markupPercentage,
        markupFixedXtr: p.markupFixedXtr,
        resaleAuthorized: p.resaleAuthorized,
        authorizedAt: p.resaleAuthorized ? new Date() : null,
        authorizationNote: p.authorizationNote,
        isActive: p.isActive,
        isFeatured: p.isFeatured,
        lastSyncedAt: new Date()
      }
    });
  }

  return {
    adminEmail,
    categoriesCount: categories.length,
    productsCount: products.length,
    authorizedCount
  };
}

const isMainEntry =
  typeof process !== "undefined" &&
  Boolean(process.argv[1]) &&
  pathToFileURL(process.argv[1]!).href === import.meta.url;

if (isMainEntry) {
  const prisma = getPrisma();
  seedDatabase(prisma)
    .then((res) => {
      console.log("Seeded TindioVault database:", res);
    })
    .catch((err) => {
      console.error("Failed seeding database:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
