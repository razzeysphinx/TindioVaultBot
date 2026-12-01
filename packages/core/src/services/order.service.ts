import { randomBytes } from "node:crypto";
import type { OrderSource, PrismaClient } from "@tindiovault/db";
import { roundMoney } from "../pricing/pricing-engine.js";
import { recordAuditLog } from "./audit.service.js";

export interface TelegramProfileInput {
  telegramId: string;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  languageCode?: string | null;
}

export async function upsertTelegramUser(
  prisma: PrismaClient,
  profile: TelegramProfileInput
) {
  return prisma.user.upsert({
    where: { telegramId: profile.telegramId },
    update: {
      username: profile.username ?? undefined,
      firstName: profile.firstName ?? undefined,
      lastName: profile.lastName ?? undefined,
      languageCode: profile.languageCode ?? undefined
    },
    create: {
      telegramId: profile.telegramId,
      username: profile.username ?? null,
      firstName: profile.firstName ?? null,
      lastName: profile.lastName ?? null,
      languageCode: profile.languageCode ?? "en"
    }
  });
}

export async function acceptUserTerms(prisma: PrismaClient, userId: string) {
  return prisma.user.update({
    where: { id: userId },
    data: { acceptedTermsAt: new Date() }
  });
}

export class CheckoutValidationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface CreateCheckoutOrderInput {
  userId: string;
  items: Array<{ productId: string; quantity: number }>;
  source: OrderSource;
  idempotencyKey?: string;
}

function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = randomBytes(3).toString("hex").toUpperCase();
  return `TV-${datePart}-${rand}`;
}

export async function createCheckoutOrder(
  prisma: PrismaClient,
  input: CreateCheckoutOrderInput
) {
  if (!input.items.length) {
    throw new CheckoutValidationError("EMPTY_CART", "At least one product item is required");
  }

  for (const item of input.items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      throw new CheckoutValidationError(
        "INVALID_QUANTITY",
        "Item quantity must be an integer between 1 and 20"
      );
    }
  }

  // Merge duplicate productIds in one request
  const mergedQty = new Map<string, number>();
  for (const item of input.items) {
    mergedQty.set(item.productId, (mergedQty.get(item.productId) ?? 0) + item.quantity);
  }

  const idemKey = input.idempotencyKey ?? `chk-${randomBytes(16).toString("hex")}`;

  return prisma.$transaction(async (tx) => {
    const existingByIdem = await tx.order.findUnique({
      where: { idempotencyKey: idemKey },
      include: { items: true }
    });
    if (existingByIdem) {
      return existingByIdem;
    }

    const user = await tx.user.findUnique({ where: { id: input.userId } });
    if (!user) {
      throw new CheckoutValidationError("USER_NOT_FOUND", "Customer account not found");
    }
    if (user.isBlocked) {
      throw new CheckoutValidationError(
        "USER_BLOCKED",
        user.blockReason ?? "Customer account is suspended"
      );
    }

    const settings = await tx.businessSetting.findUnique({ where: { id: "default" } });
    const xtrRate = Number(settings?.xtrUsdPayoutRate ?? 0.013);
    const fxToUsd = Number(settings?.supplierFxToUsd ?? 1.0);

    const productIds = Array.from(mergedQty.keys());
    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
      include: { category: true }
    });
    const productMap = new Map(products.map((p) => [p.id, p]));

    let totalXtr = 0;
    let estimatedSupplierCostUsd = 0;

    const orderItemsData: Array<{
      productId: string;
      productTitleSnapshot: string;
      skuSnapshot: string;
      quantity: number;
      unitPriceXtr: number;
      unitSupplierCostUsd: number;
      lineTotalXtr: number;
    }> = [];

    for (const [productId, quantity] of mergedQty.entries()) {
      const product = productMap.get(productId);
      if (!product) {
        throw new CheckoutValidationError("PRODUCT_NOT_FOUND", "Product not found");
      }
      if (!product.resaleAuthorized || !product.isActive || !product.category.isActive) {
        throw new CheckoutValidationError(
          "PRODUCT_UNAUTHORIZED",
          `Product ${product.title} does not have active resale authorization`
        );
      }
      if (product.supplierStock < quantity) {
        throw new CheckoutValidationError(
          "OUT_OF_STOCK",
          `Insufficient stock for ${product.title} (${product.supplierStock} available)`
        );
      }
      if (product.sellingPriceXtr < 1) {
        throw new CheckoutValidationError("INVALID_PRICE", "Product price must be >= 1 XTR");
      }

      const lineTotalXtr = product.sellingPriceXtr * quantity;
      const unitSupplierCostUsd = roundMoney(Number(product.supplierCostDecimal) * fxToUsd, 4);

      totalXtr += lineTotalXtr;
      estimatedSupplierCostUsd += roundMoney(unitSupplierCostUsd * quantity, 4);

      orderItemsData.push({
        productId: product.id,
        productTitleSnapshot: product.title,
        skuSnapshot: product.sku,
        quantity,
        unitPriceXtr: product.sellingPriceXtr,
        unitSupplierCostUsd,
        lineTotalXtr
      });
    }

    const estimatedGrossUsd = roundMoney(totalXtr * xtrRate, 4);
    const estimatedProfitUsd = roundMoney(estimatedGrossUsd - estimatedSupplierCostUsd, 4);
    const invoicePayload = `tv_inv_${randomBytes(12).toString("hex")}`;

    const order = await tx.order.create({
      data: {
        orderNumber: generateOrderNumber(),
        userId: user.id,
        status: "AWAITING_PAYMENT",
        source: input.source,
        totalXtr,
        xtrUsdPayoutRate: xtrRate,
        estimatedGrossUsd,
        estimatedSupplierCostUsd: roundMoney(estimatedSupplierCostUsd, 4),
        estimatedProfitUsd,
        invoicePayload,
        idempotencyKey: idemKey,
        items: {
          create: orderItemsData
        }
      },
      include: {
        items: true,
        user: true
      }
    });

    await recordAuditLog(tx, {
      actorType: input.source === "BOT" ? "BOT" : "SYSTEM",
      actorId: user.id,
      action: "CHECKOUT_ORDER_CREATED",
      targetType: "Order",
      targetId: order.id,
      details: {
        orderNumber: order.orderNumber,
        totalXtr: order.totalXtr,
        itemCount: orderItemsData.length
      }
    });

    return order;
  });
}

export async function listUserOrders(prisma: PrismaClient, userId: string, limit = 20) {
  return prisma.order.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: Math.min(50, Math.max(1, limit)),
    include: {
      items: true,
      delivery: {
        select: {
          id: true,
          deliverySummary: true,
          deliveredAt: true,
          viewedByCustomerAt: true
        }
      },
      refundRequests: {
        orderBy: { createdAt: "desc" },
        take: 1
      }
    }
  });
}
