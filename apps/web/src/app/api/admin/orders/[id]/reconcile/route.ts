import { NextResponse, type NextRequest } from "next/server";
import { createSupplierAdapter, getEnv, reconcileOrderWithSupplier } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, jsonError, requireAdminSession } from "@/lib/server-auth";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminSession(req, "orders:reconcile");
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const prisma = getPrisma();
    const env = getEnv();
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) {
      return jsonError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    if (env.SUPPLIER_ADAPTER_MODE === "http" && !order.supplierOrderId) {
      return NextResponse.json({
        ok: true,
        result: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          previousStatus: order.status,
          newStatus: order.status,
          reconciled: false,
          message: "No supplier reference provided; review directly in supplier portal."
        }
      }, { headers: NO_STORE_HEADERS });
    }

    const result = await reconcileOrderWithSupplier(prisma, createSupplierAdapter(), id);
    return NextResponse.json({ ok: true, result }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(
      400,
      "RECONCILE_ERROR",
      err instanceof Error ? err.message : "Reconciliation failed"
    );
  }
}
