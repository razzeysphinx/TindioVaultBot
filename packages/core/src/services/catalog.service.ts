import type { AdminRole, DeliveryMode, MarkupType, Prisma, PrismaClient } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
import { calculateSellingPriceXtr } from "../pricing/pricing-engine.js";
import { assertPermission } from "../security/rbac.js";
import { redactString } from "../security/redact.js";
import type { SupplierAdapter } from "../supplier/types.js";
import { recordAuditLog } from "./audit.service.js";
import { hasStock } from "./inventory-policy.js";
import { ownerPilotProductFilter } from "./owner-pilot.js";
import { getProductCatalogGroup } from "./catalog-groups.js";

export interface PublicProductFilter {
  categorySlug?: string;
  groupSlug?: string;
  search?: string;
  inStockOnly?: boolean;
  featuredOnly?: boolean;
  sort?: "featured" | "price_asc" | "price_desc" | "newest";
  page?: number;
  pageSize?: number;
}

function getRuntimeSupplierSource(): "mock" | "http" {
  return getEnv().SUPPLIER_ADAPTER_MODE;
}

function publicProductConditions(): Prisma.ProductWhereInput[] {
  return [ownerPilotProductFilter(), { isActive: true }, { resaleAuthorized: true },
    { supplierDeleted: false }, { supplierSource: getRuntimeSupplierSource() },
    { deliveryMode: { not: "UNKNOWN" } }, { category: { isActive: true } }];
}

export async function listPublicProductGroups(prisma: PrismaClient) {
  const products = await prisma.product.findMany({ where: { AND: publicProductConditions() }, select: { title: true } });
  const groups = new Map<string, ReturnType<typeof getProductCatalogGroup> & { productCount: number }>();
  for (const product of products) {
    const group = getProductCatalogGroup(product.title), entry = groups.get(group.slug);
    if (entry) entry.productCount++;
    else groups.set(group.slug, { ...group, productCount: 1 });
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
}

export async function listPublicCategories(prisma: PrismaClient) {
  const source = getRuntimeSupplierSource();
  const categories = await prisma.category.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: {
      _count: {
        select: {
          products: {
            where: {
              isActive: true,
              resaleAuthorized: true,
              supplierDeleted: false,
              supplierSource: source,
              ...ownerPilotProductFilter(),
              deliveryMode: { not: "UNKNOWN" }
            }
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

  const andClauses: Prisma.ProductWhereInput[] = [
    ...publicProductConditions(),
    {
      category: {
        isActive: true,
        ...(filter.categorySlug ? { slug: filter.categorySlug } : {})
      }
    }
  ];

  if (filter.groupSlug) {
    const candidates = await prisma.product.findMany({ where: { AND: andClauses }, select: { id: true, title: true } });
    andClauses.push({ id: { in: candidates.filter(product => getProductCatalogGroup(product.title).slug === filter.groupSlug).map(product => product.id) } });
  }

  if (filter.featuredOnly) {
    andClauses.push({ isFeatured: true });
  }

  if (filter.inStockOnly) {
    andClauses.push({
      OR: [{ supplierStockUnlimited: true }, { supplierStock: { gt: 0 } }]
    });
  }

  if (search) {
    andClauses.push({
      OR: [
        { title: { contains: search, mode: "insensitive" } },
        { shortDescription: { contains: search, mode: "insensitive" } },
        { sku: { contains: search, mode: "insensitive" } }
      ]
    });
  }

  const where: Prisma.ProductWhereInput = { AND: andClauses };

  const orderBy: Prisma.ProductOrderByWithRelationInput[] =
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
      orderBy: [...orderBy, { id: "asc" }],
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
      stockUnlimited: p.supplierStockUnlimited,
      deliveryMode: p.deliveryMode,
      inStock: hasStock(p),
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
  const source = getRuntimeSupplierSource();
  const product = await prisma.product.findFirst({
    where: {
      AND: [
        ownerPilotProductFilter(),
        { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
        { isActive: true, resaleAuthorized: true, supplierDeleted: false },
        { supplierSource: source, deliveryMode: { not: "UNKNOWN" } },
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
    stockUnlimited: product.supplierStockUnlimited,
    deliveryMode: product.deliveryMode,
    inStock: hasStock(product),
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
  const env = getEnv();
  const syncLog = await prisma.supplierSyncLog.create({
    data: {
      adapterMode: adapter.mode,
      status: "RUNNING"
    }
  });

  const fenceId = `catalog-sync-fence:${adapter.mode}`;

  try {
    const fenceRow = await prisma.$queryRaw<Array<{ cursor: bigint }>>`
      INSERT INTO "SupplierSyncCursor" ("id", "cursor", "updatedAt")
      VALUES (${fenceId}, 1, NOW())
      ON CONFLICT ("id") DO UPDATE
      SET "cursor" = "SupplierSyncCursor"."cursor" + 1, "updatedAt" = NOW()
      RETURNING "cursor"
    `;
    const syncEpoch = fenceRow[0]!.cursor;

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

    // Validate complete payload before performing DB mutations
    if (adapter.mode === "http") {
      if (supplierProducts.length === 0) {
        throw new Error("Empty supplier snapshot requires operator review; existing catalog preserved");
      }
      if (!balance || balance.currency !== "USD" || !Number.isFinite(balance.availableBalanceUsd) || balance.availableBalanceUsd < 0) {
        throw new Error("Supplier balance not verified; catalog sync withheld");
      }
      if (env.SUPPLIER_CURRENCY !== "USD" || fxToUsd !== 1) {
        throw new Error("Live sync requires SUPPLIER_CURRENCY=USD and supplierFxToUsd=1");
      }
    }

    const seenSupplierIds = new Set<string>();
    for (const sp of supplierProducts) {
      if (seenSupplierIds.has(sp.supplierProductId)) {
        throw new Error(`Duplicate supplier product ID ${sp.supplierProductId}`);
      }
      seenSupplierIds.add(sp.supplierProductId);

      if (!Number.isFinite(sp.supplierCostDecimal) || sp.supplierCostDecimal < 0) {
        throw new Error(`Invalid supplier cost on ${sp.supplierProductId}`);
      }
      if (adapter.mode === "http") {
        if (sp.supplierCurrency !== "USD") {
          throw new Error(`Unsupported supplier currency ${sp.supplierCurrency}`);
        }
        if (
          sp.deliveryMode !== "INSTANT" &&
          sp.deliveryMode !== "MANUAL" &&
          sp.deliveryMode !== "UNKNOWN"
        ) {
          throw new Error(`Unknown delivery mode for ${sp.supplierProductId}`);
        }
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const lockedFence = await tx.$queryRaw<Array<{ cursor: bigint }>>`
        SELECT "cursor" FROM "SupplierSyncCursor"
        WHERE "id" = ${fenceId}
        FOR UPDATE
      `;
      if (!lockedFence[0] || lockedFence[0].cursor !== syncEpoch) {
        throw new Error("Stale supplier catalog sync preempted by a newer sync");
      }

      let productsCreated = 0;
      let productsUpdated = 0;
      const lowStockProducts: Array<{ id: string; sku: string; title: string; stock: number }> = [];

      for (const sp of supplierProducts) {
        const category = await tx.category.upsert({
          where: { slug: sp.categorySlug },
          update: {},
          create: {
            slug: sp.categorySlug,
            name: sp.categoryName,
            sortOrder: 50,
            isActive: true
          }
        });

        const existing = await tx.product.findUnique({
          where: { supplierProductId: sp.supplierProductId }
        });

        const nextDeliveryMode: DeliveryMode =
          sp.deliveryMode ?? (adapter.mode === "mock" ? "INSTANT" : "UNKNOWN");
        const nextUnlimited = sp.stockUnlimited ?? false;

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

          const created = await tx.product.create({
            data: {
              sku: sp.skuHint,
              supplierProductId: sp.supplierProductId,
              supplierSource: adapter.mode,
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
              supplierStockUnlimited: nextUnlimited,
              deliveryMode: nextDeliveryMode,
              supplierDeleted: false,
              sellingPriceXtr: calc.sellingPriceXtr,
              markupType: defaultMarkupType,
              markupPercentage: defaultMarkupPct,
              markupFixedXtr: defaultMarkupFixed,
              // Newly synced products NEVER auto-authorize or publish
              resaleAuthorized: false,
              isActive: false,
              authorizationNote:
                sp.authorizationNoteHint ?? "Pending operator resale authorization review",
              lastSyncedAt: new Date()
            }
          });
          productsCreated += 1;
          if (
            !created.supplierStockUnlimited &&
            created.supplierStock <= created.lowStockThreshold &&
            created.resaleAuthorized
          ) {
            lowStockProducts.push({
              id: created.id,
              sku: created.sku,
              title: created.title,
              stock: created.supplierStock
            });
          }
        } else {
          if (existing.supplierSource !== adapter.mode) {
            throw new Error(
              `Provenance mismatch for ${sp.supplierProductId}: expected ${adapter.mode}, found ${existing.supplierSource}`
            );
          }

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

          const deliveryChanged =
            existing.deliveryMode !== "UNKNOWN" && existing.deliveryMode !== nextDeliveryMode;
          const grossAtCurrentPrice = existing.sellingPriceXtr * xtrRate;
          const currentMarginPct = grossAtCurrentPrice > 0
            ? ((grossAtCurrentPrice - sp.supplierCostDecimal * fxToUsd) / grossAtCurrentPrice) * 100
            : -Infinity;
          const marginTooLow =
            calc?.belowMinMarginWarning ??
            (adapter.mode === "http" && currentMarginPct < minMarginPct);
          const swingRequiresReview = Boolean(calc?.swingCapped && marginTooLow);
          const forceDisable =
            nextDeliveryMode === "UNKNOWN" ||
            deliveryChanged ||
            marginTooLow ||
            swingRequiresReview ||
            existing.supplierDeleted;

          const reviewNote = existing.supplierDeleted
            ? "Supplier product returned after deletion; operator re-approval required"
            : deliveryChanged
              ? `Delivery mode changed (${existing.deliveryMode} -> ${nextDeliveryMode}); operator review required`
              : marginTooLow
                ? "Auto-disabled: margin fell below minimum floor after supplier cost change"
                : existing.authorizationNote;

          const updated = await tx.product.update({
            where: { id: existing.id },
            data: {
              title: sp.title,
              shortDescription: sp.shortDescription,
              description: sp.description,
              supplierCostDecimal: sp.supplierCostDecimal,
              supplierCurrency: sp.supplierCurrency,
              ...(existing.autoSyncStock
                ? { supplierStock: sp.stock, supplierStockUnlimited: nextUnlimited }
                : {}),
              deliveryMode: nextDeliveryMode,
              supplierDeleted: false,
              ...(calc ? { sellingPriceXtr: calc.sellingPriceXtr } : {}),
              ...(forceDisable ? { isActive: false, authorizationNote: reviewNote } : {}),
              lastSyncedAt: new Date()
            }
          });
          productsUpdated += 1;
          if (
            updated.isActive &&
            updated.resaleAuthorized &&
            !updated.supplierStockUnlimited &&
            updated.supplierStock <= updated.lowStockThreshold
          ) {
            lowStockProducts.push({
              id: updated.id,
              sku: updated.sku,
              title: updated.title,
              stock: updated.supplierStock
            });
          }
        }
      }

      if (adapter.mode === "http" && env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED) {
        await tx.product.updateMany({
          where: {
            supplierSource: "http",
            supplierProductId: { notIn: supplierProducts.map((p) => p.supplierProductId) }
          },
          data: {
            supplierDeleted: true,
            isActive: false,
            supplierStock: 0,
            supplierStockUnlimited: false
          }
        });
      }

      const availableBalanceUsd = balance ? balance.availableBalanceUsd : null;
      const lowSupplierBalanceAlert =
        availableBalanceUsd !== null && availableBalanceUsd < lowBalanceThreshold;

      await tx.supplierSyncLog.update({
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

      await recordAuditLog(tx, {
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
    });

    return result;
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : "Unknown catalog sync error";
    const message = redactString(rawMessage);
    await prisma.supplierSyncLog.update({
      where: { id: syncLog.id },
      data: {
        status: "FAILED",
        errorMessage: message.slice(0, 500),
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
  const existing = await prisma.product.findUniqueOrThrow({ where: { id: params.productId } });
  const expectedSource = getRuntimeSupplierSource();

  if (params.resaleAuthorized || params.isActive) {
    if (existing.supplierSource !== expectedSource) {
      throw new Error(
        `Cannot authorize/publish product with source=${existing.supplierSource} while runtime mode is ${expectedSource}`
      );
    }
    if (existing.supplierDeleted) {
      throw new Error("Cannot activate a deleted supplier product");
    }
    if (existing.deliveryMode === "UNKNOWN") {
      throw new Error("Cannot authorize a product with UNKNOWN delivery mode");
    }
  }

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
  const env = getEnv();

  const [existing, settings] = await Promise.all([
    prisma.product.findUniqueOrThrow({ where: { id: params.productId } }),
    prisma.businessSetting.findUnique({ where: { id: "default" } })
  ]);

  if (
    env.SUPPLIER_ADAPTER_MODE === "http" &&
    params.supplierStock !== undefined &&
    params.supplierStock !== existing.supplierStock
  ) {
    throw new Error("Authoritative supplier stock cannot be edited manually in live mode");
  }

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
      ...(env.SUPPLIER_ADAPTER_MODE !== "http" && params.supplierStock !== undefined
        ? { supplierStock: params.supplierStock }
        : {}),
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
