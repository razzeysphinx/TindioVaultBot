import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  createSupplierAdapter,
  getEnv,
  reconcileOrderWithSupplier,
  recordAuditLog,
  redactString
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";

const webhookSchema = z.object({
  supplierOrderId: z.string().optional(),
  idempotencyKey: z.string().optional(),
  orderId: z.string().optional()
});

export async function POST(req: NextRequest) {
  if (getEnv().SUPPLIER_ADAPTER_MODE === "http") {
    return NextResponse.json(
      { ok: false, error: "Supplier webhooks disabled; polling active" },
      { status: 503 }
    );
  }

  const adapter = createSupplierAdapter();
  const rawBody = await req.text();
  const signature = req.headers.get("x-supplier-signature");

  if (!adapter.verifyWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ ok: false, error: "Invalid supplier signature" }, { status: 401 });
  }

  try {
    const parsed = webhookSchema.parse(JSON.parse(rawBody));
    const prisma = getPrisma();

    const order = await prisma.order.findFirst({
      where: parsed.orderId
        ? { id: parsed.orderId }
        : parsed.supplierOrderId
          ? { supplierOrderId: parsed.supplierOrderId }
          : parsed.idempotencyKey
            ? { idempotencyKey: parsed.idempotencyKey }
            : { id: "__none__" }
    });

    if (!order) {
      return NextResponse.json({ ok: false, error: "Order not found" }, { status: 404 });
    }

    const result = await reconcileOrderWithSupplier(prisma, adapter, order.id);
    await recordAuditLog(prisma, {
      actorType: "WEBHOOK",
      actorId: "supplier-webhook",
      action: "SUPPLIER_WEBHOOK_RECONCILED",
      targetType: "Order",
      targetId: order.id,
      details: result
    });

    return NextResponse.json({ ok: true, result });
  } catch (err) {
    console.error(
      "Supplier webhook error:",
      redactString(err instanceof Error ? err.message : String(err))
    );
    return NextResponse.json({ ok: false, error: "Webhook payload invalid" }, { status: 400 });
  }
}
