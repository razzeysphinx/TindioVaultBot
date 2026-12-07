import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  createSupplierAdapter,
  getEnv,
  reconcileOrderWithSupplier,
  recordAuditLog,
  redactString,
  syncCatalogFromSupplier
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { readBoundedText } from "@/lib/server-auth";

const mockWebhookSchema = z.object({
  supplierOrderId: z.string().optional(),
  idempotencyKey: z.string().optional(),
  orderId: z.string().optional()
});

const liveWebhookSchema = z.object({
  event_id: z.string().optional(),
  event_type: z.string().optional(),
  timestamp: z.number().optional(),
  product_id: z.string().optional(),
  order_id: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional()
});

export async function POST(req: NextRequest) {
  const env = getEnv();
  const adapter = createSupplierAdapter();
  const rawRead = await readBoundedText(req, 256 * 1024);
  if (!rawRead.ok) return rawRead.error;
  const rawBody = rawRead.text;

  if (env.SUPPLIER_ADAPTER_MODE === "http") {
    if (!env.SUPPLIER_API_DOCS_VERIFIED || !env.SUPPLIER_LIVE_CONTRACT_CONFIRMED) {
      return NextResponse.json(
        { ok: false, error: "Supplier live contract not yet confirmed" },
        { status: 503 }
      );
    }

    const sig = req.headers.get("x-webhook-signature");
    const ts = req.headers.get("x-webhook-timestamp");
    if (!adapter.verifyWebhookSignature(rawBody, sig, ts)) {
      return NextResponse.json({ ok: false, error: "Invalid supplier signature" }, { status: 401 });
    }

    try {
      const parsed = liveWebhookSchema.parse(JSON.parse(rawBody));
      const eventType = req.headers.get("x-event-type") ?? parsed.event_type ?? "";
      const prisma = getPrisma();

      if (eventType === "order.completed") {
        const supplierOrderId =
          typeof parsed.data?.order_id === "string" ? parsed.data.order_id : parsed.order_id;
        if (supplierOrderId) {
          const order = await prisma.order.findFirst({
            where: { supplierOrderId }
          });
          if (order) {
            const result = await reconcileOrderWithSupplier(prisma, adapter, order.id);
            await recordAuditLog(prisma, {
              actorType: "WEBHOOK",
              actorId: "stock-lara-webhook",
              action: "SUPPLIER_WEBHOOK_RECONCILED",
              targetType: "Order",
              targetId: order.id,
              details: { eventId: parsed.event_id ?? null, ...result }
            });
            return NextResponse.json({ ok: true, result });
          }
        }
        return NextResponse.json({ ok: true, ignored: true });
      }

      if (eventType.startsWith("stock.") || eventType.startsWith("product.")) {
        if (env.QUEUE_MODE === "bullmq") {
          const { getSupplierSyncQueue } = await import("@tindiovault/worker");
          await getSupplierSyncQueue().add(
            "catalog-sync",
            { type: "catalog-sync" },
            { jobId: `webhook-sync-${Math.floor(Date.now() / 5000)}` }
          );
        } else {
          await syncCatalogFromSupplier(prisma, adapter, {
            actorType: "SYSTEM",
            actorId: "stock-lara-webhook"
          });
        }
        await recordAuditLog(prisma, {
          actorType: "WEBHOOK",
          actorId: "stock-lara-webhook",
          action: "SUPPLIER_WEBHOOK_CATALOG_EVENT",
          targetType: "Product",
          targetId: parsed.product_id ?? "catalog",
          details: { eventId: parsed.event_id ?? null, eventType }
        });
        return NextResponse.json({ ok: true, handled: eventType });
      }

      return NextResponse.json({ ok: true, ignored: true });
    } catch (err) {
      console.error(
        "Supplier webhook error:",
        redactString(err instanceof Error ? err.message : String(err))
      );
      return NextResponse.json({ ok: false, error: "Webhook payload invalid" }, { status: 400 });
    }
  }

  const signature = req.headers.get("x-supplier-signature");
  if (!adapter.verifyWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ ok: false, error: "Invalid supplier signature" }, { status: 401 });
  }

  try {
    const parsed = mockWebhookSchema.parse(JSON.parse(rawBody));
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
