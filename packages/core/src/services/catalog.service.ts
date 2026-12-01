import type { AdminRole, MarkupType, PrismaClient } from "@tindiovault/db";
import { calculateSellingPriceXtr } from "../pricing/pricing-engine.js";
import { assertPermission } from "../security/rbac.js";
import type { SupplierAdapter } from "../supplier/types.js";
import { recordAuditLog } from "./audit.service.js";

export interface PublicProductFilter {
  categorySlug?: string;
  search?: string;
  inStockOnly?: boolean;
  featuredOnly?: boolean;
  sort?: "featured" | "price_asc" | "price_desc" | "newest";
  page?: number;
  pageSize?: number;
}

export async function listPublicCategories(prisma: PrismaClient) {
  const categories = await prisma.category.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: {
      _count: {
        select: {
          products: {
            where: { isActive: true, resaleAuthorized: true }
          }
        }
      }
    }
  });

  return categories.map((cat) => ({
    id: cat.id,
    slug: cat.slug,
    name: cat.name,
    description: cat.description,
    icon: cat.icon,
    sortOrder: cat.sortOrder,
    productCount: cat._count.products
  }));
}

export async function listPublicProducts(
  prisma: PrismaClient,
  filter: PublicProductFilter = {}
) {
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, filter.pageSize ?? 12));
  const search = filter.search?.trim();

  const where = {
    isActive: true,
    resaleAuthorized: true, // Hard Resale Authorization Gate
    category: { isActive: true, ...(filter.categorySlug ? { slug: filter.categorySlug } : {}) },
    ...(filter.featuredOnly ? { isFeatured: true } : {}),
    ...(filter.inStockOnly ? { supplierStock: { gt: 0 } } : {}),
    ...(search
      ? {
          OR: [
            { title: { contains: search, mode: "insensitive" as const } },
            { shortDescription: { contains: search, mode: "insensitive" as const } },
            { sku: { contains: search, mode: "insensitive" as const } }
          ]
        }
      : {})
  };

  const orderBy =
    filter.sort === "price_asc"
      ? [{ sellingPriceXtr: "asc" as const }]
      : filter.sort === "price_desc"
        ? [{ sellingPriceXtr: "desc" as const }]
        : filter.sort === "newest"
          ? [{ createdAt: "desc" as const }]
          : [{ isFeatured: "desc" as const }, { sellingPriceXtr: "asc" as const }];

  const [total, items] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { category: true }
    })
  ]);

  return {
    items: items.map((p) => ({
      id: p.id,
      sku: p.sku,
      slug: p.slug,
      title: p.title,
      shortDescription: p.shortDescription,
      description: p.description,
      deliveryInstructions: p.deliveryInstructions,
      warrantyTerms: p.warrantyTerms,
      sellingPriceXtr: p.sellingPriceXtr,
      stock: p.supplierStock,
      inStock: p.supplierStock > 0,
      isFeatured: p.isFeatured,
      category: {
        id: p.category.id,
        slug: p.category.slug,
        name: p.category.name,
        icon: p.category.icon
      }
    })),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize))
  };
}

export async function getPublicProduct(prisma: PrismaClient, idOrSlug: string) {
  const product = await prisma.product.findFirst({
    where: {
      AND: [
        { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
        { isActive: true, resaleAuthorized: true },
        { category: { isActive: true } }
      ]
    },
    include: { category: true }
  });

  if (!product) return null;

  return {
    id: product.id,
    sku: product.sku,
    slug: product.slug,
    title: product.title,
    shortDescription: product.shortDescription,
    description: product.description,
    deliveryInstructions: product.deliveryInstructions,
    warrantyTerms: product.warrantyTerms,
    sellingPriceXtr: product.sellingPriceXtr,
    stock: product.supplierStock,
    inStock: product.supplierStock > 0,
    isFeatured: product.isFeatured,
    category: {
      id: product.category.id,
      slug: product.category.slug,
      name: product.category.name,
      icon: product.category.icon
    }
  };
}

export interface SyncCatalogResult {
  syncLogId: string;
  productsSynced: number;
  productsCreated: number;
  productsUpdated: number;
  stockAlertsTriggered: number;
  lowStockProducts: Array<{ id: string; sku: string; title: string; stock: number }>;
  supplierBalanceUsd: number | null;
  lowSupplierBalanceAlert: boolean;
}

export async function syncCatalogFromSupplier(
  prisma: PrismaClient,
  adapter: SupplierAdapter,
  actor: { actorType: "ADMIN" | "SYSTEM"; actorId: string; actorRole?: string }
): Promise<SyncCatalogResult> {
  const syncLog = await prisma.supplierSyncLog.create({
    data: {
      adapterMode: adapter.mode,
      status: "RUNNING"
    }
  });

  try {
    const [settings, supplierProducts, balance] = await Promise.all([
      prisma.businessSetting.findUnique({ where: { id: "default" } }),
      adapter.listProducts(),
      adapter.getBalance().catch(() => null)
    ]);

    const xtrRate = Number(settings?.xtrUsdPayoutRate ?? 0.013);
    const fxToUsd = Number(settings?.supplierFxToUsd ?? 1.0);
    const defaultMarkupType = settings?.defaultMarkupType ?? "PERCENTAGE";
    const defaultMarkupPct = Number(settings?.defaultMarkupPercentage ?? 35);
    const defaultMarkupFixed = settings?.defaultMarkupFixedXtr ?? 0;
    const minMarginPct = Number(settings?.minProfitMarginPct ?? 12);
    const maxSwingPct = Number(settings?.maxAutoPriceSwingPct ?? 25);
    const lowBalanceThreshold = Number(settings?.lowSupplierBalanceUsd ?? 50);

    let productsCreated = 0;
    let productsUpdated = 0;
    const lowStockProducts: Array<{ id: string; sku: string; title: string; stock: number }> = [];

    for (const sp of supplierProducts) {
      const category = await prisma.category.upsert({
        where: { slug: sp.categorySlug },
        update: {},
        create: {
          slug: sp.categorySlug,
          name: sp.categoryName,
          sortOrder: 50,
          isActive: true
        }
      });

      const existing = await prisma.product.findUnique({
        where: { supplierProductId: sp.supplierProductId }
      });

      if (!existing) {
        const calc = calculateSellingPriceXtr({
          supplierCostDecimal: sp.supplierCostDecimal,
          supplierFxToUsd: fxToUsd,
          xtrUsdPayoutRate: xtrRate,
          markupType: defaultMarkupType,
          markupPercentage: defaultMarkupPct,
          markupFixedXtr: defaultMarkupFixed,
          minProfitMarginPct: minMarginPct
        });

        const baseSlug = sp.skuHint
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");

        const created = await prisma.product.create({
          data: {
            sku: sp.skuHint,
            supplierProductId: sp.supplierProductId,
            categoryId: category.id,
            title: sp.title,
            slug: `${baseSlug}-${sp.supplierProductId.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
            shortDescription: sp.shortDescription,
            description: sp.description,
            deliveryInstructions: sp.deliveryInstructions ?? null,
            warrantyTerms: sp.warrantyTerms ?? null,
            supplierCostDecimal: sp.supplierCostDecimal,
            supplierCurrency: sp.supplierCurrency,
            supplierStock: sp.stock,
            sellingPriceXtr: calc.sellingPriceXtr,
            markupType: defaultMarkupType,
            markupPercentage: defaultMarkupPct,
            markupFixedXtr: defaultMarkupFixed,
            // CRITICAL: Newly synced supplier products ALWAYS start unauthorized and inactive
            resaleAuthorized: false,
            isActive: false,
            authorizationNote: "Pending operator resale authorization review",
            lastSyncedAt: new Date()
          }
        });
        productsCreated += 1;
        if (created.supplierStock <= created.lowStockThreshold && created.resaleAuthorized) {
          lowStockProducts.push({
            id: created.id,
            sku: created.sku,
            title: created.title,
            stock: created.supplierStock
          });
        }
      } else {
        const calc = existing.autoSyncPrice
          ? calculateSellingPriceXtr({
              supplierCostDecimal: sp.supplierCostDecimal,
              supplierFxToUsd: fxToUsd,
              xtrUsdPayoutRate: xtrRate,
              markupType: existing.markupType,
              markupPercentage: Number(existing.markupPercentage),
              markupFixedXtr: existing.markupFixedXtr,
              minProfitMarginPct: minMarginPct,
              currentSellingPriceXtr: existing.sellingPriceXtr,
              maxAutoPriceSwingPct: maxSwingPct,
              respectPriceSwingGuard: true
            })
          : null;

        const updated = await prisma.product.update({
          where: { id: existing.id },
          data: {
            supplierCostDecimal: sp.supplierCostDecimal,
            supplierCurrency: sp.supplierCurrency,
            ...(existing.autoSyncStock ? { supplierStock: sp.stock } : {}),
            ...(calc ? { sellingPriceXtr: calc.sellingPriceXtr } : {}),
            lastSyncedAt: new Date()
          }
        });
        productsUpdated += 1;
        if (updated.isActive && updated.resaleAuthorized && updated.supplierStock <= updated.lowStockThreshold) {
          lowStockProducts.push({
            id: updated.id,
            sku: updated.sku,
            title: updated.title,
            stock: updated.supplierStock
          });
        }
      }
    }

    const availableBalanceUsd = balance ? balance.availableBalanceUsd : null;
    const lowSupplierBalanceAlert =
      availableBalanceUsd !== null && availableBalanceUsd < lowBalanceThreshold;

    await prisma.supplierSyncLog.update({
      where: { id: syncLog.id },
      data: {
        status: "SUCCEEDED",
        productsSynced: supplierProducts.length,
        productsCreated,
        productsUpdated,
        stockAlertsTriggered: lowStockProducts.length,
        supplierBalanceUsd: availableBalanceUsd,
        finishedAt: new Date()
      }
    });

    await recordAuditLog(prisma, {
      actorType: actor.actorType,
      actorId: actor.actorId,
      actorRole: actor.actorRole ?? null,
      action: "SUPPLIER_CATALOG_SYNCED",
      targetType: "SupplierSyncLog",
      targetId: syncLog.id,
      details: {
        adapterMode: adapter.mode,
        productsSynced: supplierProducts.length,
        productsCreated,
        productsUpdated,
        stockAlertsTriggered: lowStockProducts.length,
        lowSupplierBalanceAlert
      }
    });

    return {
      syncLogId: syncLog.id,
      productsSynced: supplierProducts.length,
      productsCreated,
      productsUpdated,
      stockAlertsTriggered: lowStockProducts.length,
      lowStockProducts,
      supplierBalanceUsd: availableBalanceUsd,
      lowSupplierBalanceAlert
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown catalog sync error";
    await prisma.supplierSyncLog.update({
      where: { id: syncLog.id },
      data: {
        status: "FAILED",
        errorMessage: message,
        finishedAt: new Date()
      }
    });
    throw err;
  }
}

export async function adminSetProductAuthorization(
  prisma: PrismaClient,
  params: {
    adminId: string;
    adminRole: AdminRole;
    productId: string;
    resaleAuthorized: boolean;
    isActive: boolean;
    authorizationNote?: string;
  }
) {
  assertPermission(params.adminRole, "resale_auth:toggle");
  const updated = await prisma.product.update({
    where: { id: params.productId },
    data: {
      resaleAuthorized: params.resaleAuthorized,
      isActive: params.resaleAuthorized ? params.isActive : false,
      authorizedByAdminId: params.adminId,
      authorizedAt: params.resaleAuthorized ? new Date() : null,
      authorizationNote: params.authorizationNote ?? null
    }
  });

  await recordAuditLog(prisma, {
    actorType: "ADMIN",
    actorId: params.adminId,
    actorRole: params.adminRole,
    action: "PRODUCT_RESALE_AUTH_UPDATED",
    targetType: "Product",
    targetId: updated.id,
    details: {
      sku: updated.sku,
      resaleAuthorized: updated.resaleAuthorized,
      isActive: updated.isActive,
      authorizationNote: updated.authorizationNote
    }
  });

  return updated;
}

export async function adminUpdateProductPricing(
  prisma: PrismaClient,
  params: {
    adminId: string;
    adminRole: AdminRole;
    productId: string;
    markupType: MarkupType;
    markupPercentage: number;
    markupFixedXtr: number;
    manualSellingPriceXtr?: number;
    isFeatured?: boolean;
    lowStockThreshold?: number;
    supplierStock?: number;
    autoSyncPrice?: boolean;
    autoSyncStock?: boolean;
  }
) {
  assertPermission(params.adminRole, "pricing:write");

  const [existing, settings] = await Promise.all([
    prisma.product.findUniqueOrThrow({ where: { id: params.productId } }),
    prisma.businessSetting.findUnique({ where: { id: "default" } })
  ]);

  const calc = calculateSellingPriceXtr({
    supplierCostDecimal: Number(existing.supplierCostDecimal),
    supplierFxToUsd: Number(settings?.supplierFxToUsd ?? 1.0),
    xtrUsdPayoutRate: Number(settings?.xtrUsdPayoutRate ?? 0.013),
    markupType: params.markupType,
    markupPercentage: params.markupPercentage,
    markupFixedXtr: params.markupFixedXtr,
    minProfitMarginPct: Number(settings?.minProfitMarginPct ?? 12)
  });

  const nextSellingPrice =
    params.manualSellingPriceXtr !== undefined && params.manualSellingPriceXtr > 0
      ? Math.round(params.manualSellingPriceXtr)
      : calc.sellingPriceXtr;

  const updated = await prisma.product.update({
    where: { id: params.productId },
    data: {
      markupType: params.markupType,
      markupPercentage: params.markupPercentage,
      markupFixedXtr: params.markupFixedXtr,
      sellingPriceXtr: nextSellingPrice,
      ...(params.isFeatured !== undefined ? { isFeatured: params.isFeatured } : {}),
      ...(params.lowStockThreshold !== undefined
        ? { lowStockThreshold: params.lowStockThreshold }
        : {}),
      ...(params.supplierStock !== undefined ? { supplierStock: params.supplierStock } : {}),
      ...(params.autoSyncPrice !== undefined ? { autoSyncPrice: params.autoSyncPrice } : {}),
      ...(params.autoSyncStock !== undefined ? { autoSyncStock: params.autoSyncStock } : {})
    }
  });

  await recordAuditLog(prisma, {
    actorType: "ADMIN",
    actorId: params.adminId,
    actorRole: params.adminRole,
    action: "PRODUCT_PRICING_UPDATED",
    targetType: "Product",
    targetId: updated.id,
    details: {
      sku: updated.sku,
      sellingPriceXtr: updated.sellingPriceXtr,
      markupType: updated.markupType,
      markupPercentage: Number(updated.markupPercentage),
      markupFixedXtr: updated.markupFixedXtr
    }
  });

  return updated;
}
