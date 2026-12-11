import type { PrismaClient } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
import { hasStock } from "./inventory-policy.js";
import { ownerPilotOrderAllowed, ownerPilotProductFilter } from "./owner-pilot.js";

export async function getCart(prisma: PrismaClient, userId: string) {
  const source = getEnv().SUPPLIER_ADAPTER_MODE;
  const rows = await prisma.cartItem.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    include: {
      product: {
        include: { category: true }
      }
    }
  });

  const items = rows.map((row) => {
    const available =
      row.product.isActive &&
      row.product.resaleAuthorized &&
      !row.product.supplierDeleted &&
      row.product.supplierSource === source &&
      row.product.deliveryMode !== "UNKNOWN" &&
      row.product.category.isActive &&
      hasStock(row.product, row.quantity);

    return {
      id: row.id,
      productId: row.productId,
      quantity: row.quantity,
      unitPriceXtr: row.product.sellingPriceXtr,
      lineTotalXtr: row.product.sellingPriceXtr * row.quantity,
      available: available && ownerPilotOrderAllowed({ telegramId: getEnv().PILOT_OWNER_TELEGRAM_ID, totalXtr: row.product.sellingPriceXtr * row.quantity, items: [{ quantity: row.quantity, supplierProductId: row.product.supplierProductId, deliveryMode: row.product.deliveryMode, supplierCostUsd: Number(row.product.supplierCostDecimal) }] }),
      stock: row.product.supplierStock,
      stockUnlimited: row.product.supplierStockUnlimited,
      deliveryMode: row.product.deliveryMode,
      product: {
        id: row.product.id,
        sku: row.product.sku,
        slug: row.product.slug,
        title: row.product.title,
        shortDescription: row.product.shortDescription,
        sellingPriceXtr: row.product.sellingPriceXtr,
        categoryName: row.product.category.name
      }
    };
  });

  const totalXtr = items.reduce((sum, item) => sum + item.lineTotalXtr, 0);
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const hasUnavailable = items.some((item) => !item.available);

  return { items, totalXtr, totalQuantity, hasUnavailable };
}

export async function setCartItemQuantity(
  prisma: PrismaClient,
  params: { userId: string; productId: string; quantity: number }
) {
  const env = getEnv();
  if (!Number.isInteger(params.quantity) || params.quantity < 0 || params.quantity > 20) {
    throw new Error("Quantity must be an integer between 0 and 20");
  }

  if (params.quantity === 0) {
    await prisma.cartItem.deleteMany({
      where: { userId: params.userId, productId: params.productId }
    });
    return getCart(prisma, params.userId);
  }

  if (env.SUPPLIER_ADAPTER_MODE === "http" && params.quantity !== 1) {
    throw new Error("Live mode supports one unit per order during initial release");
  }

  const product = await prisma.product.findFirst({
    where: {
      id: params.productId,
      isActive: true,
      resaleAuthorized: true,
      supplierDeleted: false,
      supplierSource: env.SUPPLIER_ADAPTER_MODE,
      ...ownerPilotProductFilter(),
      deliveryMode: { not: "UNKNOWN" },
      category: { isActive: true }
    }
  });
  if (!product) {
    throw new Error("Product is unavailable or lacks verified resale authorization");
  }
  if (!hasStock(product, params.quantity)) {
    throw new Error(`Insufficient stock (${product.supplierStock} available)`);
  }

  await prisma.cartItem.upsert({
    where: {
      userId_productId: { userId: params.userId, productId: params.productId }
    },
    update: { quantity: params.quantity },
    create: {
      userId: params.userId,
      productId: params.productId,
      quantity: params.quantity
    }
  });

  return getCart(prisma, params.userId);
}

export async function clearCart(prisma: PrismaClient, userId: string) {
  await prisma.cartItem.deleteMany({ where: { userId } });
}
