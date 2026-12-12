import { NextResponse, type NextRequest } from "next/server";
import { listUserOrders } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { requireMiniAppUser } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;
  const rows = await listUserOrders(getPrisma(), auth.user.id, 30);
  const orders = rows.map(o => ({
    id: o.id, orderNumber: o.orderNumber, status: o.status, source: o.source,
    totalXtr: o.totalXtr, failureReason: null, createdAt: o.createdAt,
    paidAt: o.paidAt, fulfilledAt: o.fulfilledAt,
    requiresManualReview: o.requiresManualReview,
    acceptedTermsVersion: o.acceptedTermsVersion ?? null,
    termsEvidenceRecorded: Boolean(o.termsAcceptanceId),
    items: o.items.map(i => ({ id: i.id, productTitleSnapshot: i.productTitleSnapshot,
      skuSnapshot: i.skuSnapshot, deliveryModeSnapshot: i.deliveryModeSnapshot,
      quantity: i.quantity, unitPriceXtr: i.unitPriceXtr, lineTotalXtr: i.lineTotalXtr })),
    delivery: o.delivery ? { id: o.delivery.id, deliverySummary: o.delivery.deliverySummary, deliveredAt: o.delivery.deliveredAt } : null,
    refundRequests: o.refundRequests.map(r => ({ id: r.id, status: r.status, requestedXtr: r.requestedXtr }))
  }));
  return NextResponse.json({ ok: true, orders }, { headers: { "Cache-Control": "private, no-store" } });
}
