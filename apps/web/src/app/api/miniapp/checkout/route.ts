import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  CheckoutValidationError,
  createCheckoutOrder,
  getCart,
  getEnv,
  isLivePaymentsEnabled
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, enforceRateLimit, jsonError, readBoundedJson, requireMiniAppUser } from "@/lib/server-auth";

const checkoutSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().int().min(1).max(20)
      })
    )
    .optional(),
  idempotencyKey: z.string().min(8).max(120).optional(),
  expectedTotalXtr: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional()
});

export async function POST(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const limited = await enforceRateLimit(`checkout:${auth.user.id}`, 15, 60_000);
  if (limited) return limited;

  const prisma = getPrisma();
  const env = getEnv();
  const settings = await prisma.businessSetting.findUnique({
    where: { id: "default" },
    select: { termsVersion: true }
  });

  if (
    !auth.user.acceptedTermsAt ||
    (settings?.termsVersion && auth.user.acceptedTermsVersion !== settings.termsVersion)
  ) {
    return jsonError(400, "TERMS_NOT_ACCEPTED", "Accept current Terms & Conditions before checkout");
  }

  try {
    const rawBody = await readBoundedJson(req, 32 * 1024, { allowEmpty: true });
    if (!rawBody.ok) return rawBody.error;
    const body = checkoutSchema.parse(rawBody.data ?? {});
    let items = body.items;
    if (!items || items.length === 0) {
      const cart = await getCart(prisma, auth.user.id);
      items = cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity }));
    }

    const order = await createCheckoutOrder(prisma, {
      userId: auth.user.id,
      items,
      source: "MINIAPP",
      idempotencyKey: body.idempotencyKey,
      expectedTotalXtr: body.expectedTotalXtr
    });

    if (order.status !== "AWAITING_PAYMENT" || (order.expiresAt && order.expiresAt.getTime() <= Date.now())) {
      return jsonError(409, "ORDER_NOT_PAYABLE", "This order can no longer be paid. Check My Orders before starting another purchase.");
    }

    const livePayments = await isLivePaymentsEnabled(prisma);

    if (!livePayments) {
      return NextResponse.json({
        ok: true,
        paymentMode:
          env.NODE_ENV !== "production" && env.SUPPLIER_ADAPTER_MODE === "mock"
            ? "dev_preview"
            : "disabled",
        invoiceUrl: null,
        message:
          "Live Telegram Stars payments are currently disabled until integration tests pass and owner activates live mode.",
        order: {
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          totalXtr: order.totalXtr,
          items: order.items.map(i => ({
            id: i.id, productId: i.productId, productTitleSnapshot: i.productTitleSnapshot,
            skuSnapshot: i.skuSnapshot, deliveryModeSnapshot: i.deliveryModeSnapshot,
            quantity: i.quantity, unitPriceXtr: i.unitPriceXtr, lineTotalXtr: i.lineTotalXtr
          }))
        }
      }, { headers: NO_STORE_HEADERS });
    }

    // Telegram Stars invoice requires exactly one combined price line
    const title =
      order.items.length === 1
        ? order.items[0]!.productTitleSnapshot.slice(0, 32)
        : `TindioVault Order (${order.items.length} items)`;

    const tgRes = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/createInvoiceLink`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        description: `Order ${order.orderNumber} via TindioVault`,
        payload: order.invoicePayload,
        provider_token: "",
        currency: "XTR",
        prices: [{ label: "TindioVault Order", amount: order.totalXtr }]
      }),
      signal: AbortSignal.timeout(8000)
    });

    const tgJson = (await tgRes.json()) as { ok: boolean; result?: string; description?: string };
    if (!tgRes.ok || !tgJson.ok || !tgJson.result) {
      return jsonError(
        502,
        "TELEGRAM_INVOICE_FAILED",
        "Unable to create Telegram Stars invoice link"
      );
    }

    return NextResponse.json({
      ok: true,
      paymentMode: "live_invoice",
      invoiceUrl: tgJson.result,
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        totalXtr: order.totalXtr,
        items: order.items.map(i => ({
          id: i.id, productId: i.productId, productTitleSnapshot: i.productTitleSnapshot,
          skuSnapshot: i.skuSnapshot, deliveryModeSnapshot: i.deliveryModeSnapshot,
          quantity: i.quantity, unitPriceXtr: i.unitPriceXtr, lineTotalXtr: i.lineTotalXtr
        }))
      }
    }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    if (err instanceof CheckoutValidationError) {
      return jsonError(400, err.code, err.message);
    }
    return jsonError(400, "CHECKOUT_ERROR", "Unable to prepare checkout. Check My Orders before trying again.");
  }
}
