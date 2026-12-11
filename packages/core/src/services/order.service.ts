import { createHash, randomBytes } from "node:crypto";
import { Prisma, type DeliveryMode, type OrderSource, type PrismaClient } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
import { roundMoney } from "../pricing/pricing-engine.js";
import { recordAuditLog } from "./audit.service.js";
import { lockCheckoutCustomer, pendingCheckoutWhere } from "./checkout-safety.js";
import { hasStock } from "./inventory-policy.js";
import { requireCurrentAcceptance, TermsError } from "./terms.service.js";
import { ownerPilotBudgetUsed, ownerPilotOrderAllowed } from "./owner-pilot.js";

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
  const env = getEnv();
  if (env.TINDIOVAULT_OWNER_PILOT && profile.telegramId !== env.PILOT_OWNER_TELEGRAM_ID) {
    throw new CheckoutValidationError("PILOT_ACCESS_DENIED", "Private owner pilot");
  }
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
  expectedTotalXtr?: number;
}

function assertExpectedTotal(expected: number | undefined, actual: number): void {
  if (expected !== undefined && (!Number.isSafeInteger(expected) || expected < 1 || expected !== actual)) {
    throw new CheckoutValidationError("PRICE_CHANGED", "The price changed. Review your updated total before paying.");
  }
}

function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = randomBytes(3).toString("hex").toUpperCase();
  return `TV-${datePart}-${rand}`;
}

function canonicalItems(entries: Array<[string, number]>): string {
  return JSON.stringify([...entries].sort(([a], [b]) => a.localeCompare(b)));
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

  const env = getEnv();
  if (
    env.SUPPLIER_ADAPTER_MODE === "http" &&
    (mergedQty.size !== 1 || Array.from(mergedQty.values())[0] !== 1)
  ) {
    throw new CheckoutValidationError(
      "SINGLE_ITEM_ONLY",
      "Please buy one item per order during the initial release"
    );
  }
  if ([...mergedQty.values()].some((q) => q > 20)) {
    throw new CheckoutValidationError(
      "INVALID_QUANTITY",
      "Combined quantity exceeds the allowed limit"
    );
  }

  const requestKey = input.idempotencyKey ?? randomBytes(16).toString("hex");
  const idemKey =
    "chk-" +
    createHash("sha256").update(JSON.stringify([input.userId, requestKey])).digest("hex");
  const requestFingerprint = canonicalItems([...mergedQty.entries()]);

  const runCreate = () =>
    prisma.$transaction(async (tx) => {
      if (!(await lockCheckoutCustomer(tx, input.userId))) {
        throw new CheckoutValidationError("USER_NOT_FOUND", "Customer account not found");
      }
      const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId } });
      if (env.TINDIOVAULT_OWNER_PILOT && user.telegramId !== env.PILOT_OWNER_TELEGRAM_ID) {
        throw new CheckoutValidationError("PILOT_ACCESS_DENIED", "Private owner pilot");
      }
      if (user.isBlocked) {
        throw new CheckoutValidationError("USER_BLOCKED", "Customer account is suspended");
      }

      const alias = await tx.checkoutRequestAlias.findUnique({
        where: { key: idemKey },
        include: { order: { include: { items: true, user: true } } }
      });
      const original = alias
        ? null
        : await tx.order.findUnique({
            where: { idempotencyKey: idemKey },
            include: { items: true, user: true }
          });
      const existing = alias?.order ?? original;
      if (existing) {
        const fingerprint = canonicalItems(existing.items.map((i) => [i.productId, i.quantity]));
        if (
          existing.userId !== input.userId ||
          (alias?.source ?? existing.source) !== input.source ||
          fingerprint !== requestFingerprint
        ) {
          throw new CheckoutValidationError(
            "IDEMPOTENCY_CONFLICT",
            "Checkout request does not match existing order"
          );
        }
        assertExpectedTotal(input.expectedTotalXtr, existing.totalXtr);
        if (existing.status === "AWAITING_PAYMENT" && !existing.preCheckoutApprovedAt && !existing.paidAt) {
          const { revision, receipt } = await requireCurrentAcceptance(tx, user.id);
          if (existing.termsAcceptanceId !== receipt.id || existing.acceptedTermsVersion !== revision.version) {
            throw new TermsError("INVOICE_TERMS_OUTDATED", "Abandon the old unpaid invoice before creating a new checkout.");
          }
        }
        return existing;
      }

      if (await ownerPilotBudgetUsed(tx)) {
        throw new CheckoutValidationError("PILOT_BUDGET_USED", "The pilot sale has already been reserved. Check My Orders.");
      }
      if (env.SUPPLIER_ADAPTER_MODE === "http" && !user.username?.trim()) {
        throw new CheckoutValidationError(
          "USERNAME_REQUIRED",
          "A Telegram @username is required for live supplier delivery"
        );
      }

      const { revision, receipt } = await requireCurrentAcceptance(tx, user.id);
      const settings = await tx.businessSetting.findUnique({ where: { id: "default" } });
      const xtrRate = Number(settings?.xtrUsdPayoutRate ?? 0.013);
      const fxToUsd = Number(settings?.supplierFxToUsd ?? 1.0);
      if (env.SUPPLIER_ADAPTER_MODE === "http" && fxToUsd !== 1) {
        throw new CheckoutValidationError(
          "CURRENCY_NOT_CONFIRMED",
          "Live mode requires verified USD supplier currency"
        );
      }

      const now = new Date();
      await tx.order.updateMany({
        where: {
          userId: user.id,
          status: "AWAITING_PAYMENT",
          preCheckoutApprovedAt: null,
          expiresAt: { lte: now }
        },
        data: { status: "EXPIRED" }
      });
      const pending = await tx.order.findMany({
        where: pendingCheckoutWhere(user.id, now),
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 2,
        include: { items: true, user: true }
      });
      if (pending.length > 1) {
        throw new CheckoutValidationError(
          "CHECKOUT_REVIEW_REQUIRED",
          "Multiple unresolved orders require support review before another purchase."
        );
      }
      const prior = pending[0];
      if (prior) {
        if (prior.preCheckoutApprovedAt) {
          throw new CheckoutValidationError(
            "PAYMENT_PENDING",
            "An approved payment is awaiting confirmation. Check My Orders or contact support. Do not pay again."
          );
        }
        if (prior.termsAcceptanceId !== receipt.id || prior.acceptedTermsVersion !== revision.version) {
          throw new TermsError("INVOICE_TERMS_OUTDATED", "Abandon the old unpaid invoice before creating a new checkout.");
        }
        if (canonicalItems(prior.items.map((i) => [i.productId, i.quantity])) !== requestFingerprint) {
          throw new CheckoutValidationError(
            "PENDING_CHECKOUT_EXISTS",
            "Resume or abandon your existing unpaid order before starting another checkout."
          );
        }
        assertExpectedTotal(input.expectedTotalXtr, prior.totalXtr);
        await tx.checkoutRequestAlias.create({
          data: { key: idemKey, orderId: prior.id, source: input.source }
        });
        return prior;
      }

      const productIds = Array.from(mergedQty.keys()).sort();
      for (const productId of productIds) {
        await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
      }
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
        deliveryModeSnapshot: DeliveryMode;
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
        if (
          !product.resaleAuthorized ||
          !product.isActive ||
          product.supplierDeleted ||
          product.supplierSource !== env.SUPPLIER_ADAPTER_MODE ||
          product.deliveryMode === "UNKNOWN" ||
          !product.category.isActive
        ) {
          throw new CheckoutValidationError(
            "PRODUCT_UNAUTHORIZED",
            `Product ${product.title} does not have active resale authorization`
          );
        }
        if (env.SUPPLIER_ADAPTER_MODE === "http" && product.supplierCurrency !== "USD") {
          throw new CheckoutValidationError(
            "CURRENCY_MISMATCH",
            `Product ${product.title} supplier currency is not confirmed USD`
          );
        }

        // Check active non-expired invoice reservations for finite-stock SKUs
        if (!product.supplierStockUnlimited) {
          const activeReserved = await tx.orderItem.aggregate({
            where: {
              productId: product.id,
              order: {
                status: "AWAITING_PAYMENT",
                OR: [{ preCheckoutApprovedAt: { not: null } }, { expiresAt: null }, { expiresAt: { gt: now } }]
              }
            },
            _sum: { quantity: true }
          });
          const reservedQty = activeReserved._sum.quantity ?? 0;
          const effectiveRemaining = Math.max(0, product.supplierStock - reservedQty);
          if (!hasStock({ ...product, supplierStock: effectiveRemaining }, quantity)) {
            throw new CheckoutValidationError(
              "OUT_OF_STOCK",
              `Insufficient available stock for ${product.title}`
            );
          }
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
          deliveryModeSnapshot: product.deliveryMode,
          quantity,
          unitPriceXtr: product.sellingPriceXtr,
          unitSupplierCostUsd,
          lineTotalXtr
        });
      }

      assertExpectedTotal(input.expectedTotalXtr, totalXtr);
      if (!ownerPilotOrderAllowed({ telegramId: user.telegramId, totalXtr, items: orderItemsData.map(i => ({ quantity: i.quantity, supplierProductId: productMap.get(i.productId)!.supplierProductId, deliveryMode: i.deliveryModeSnapshot, supplierCostUsd: i.unitSupplierCostUsd })) }, env)) {
        throw new CheckoutValidationError("PILOT_ORDER_REJECTED", "Pilot checkout is unavailable for this product, amount or time.");
      }
      const estimatedGrossUsd = roundMoney(totalXtr * xtrRate, 4);
      const estimatedProfitUsd = roundMoney(estimatedGrossUsd - estimatedSupplierCostUsd, 4);
      const invoicePayload = `tv_inv_${randomBytes(12).toString("hex")}`;
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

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
          acceptedTermsVersion: revision.version,
          termsAcceptanceId: receipt.id,
          expiresAt,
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

  try {
    return await runCreate();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(err.code)) {
      // Database-only retry; same request key. No Telegram/supplier call here.
      return await runCreate();
    }
    throw err;
  }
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
