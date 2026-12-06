import type { MiniAppOrder } from "./types";
export type OrderTone = "neutral" | "accent" | "verified" | "stars" | "danger";
const states: Record<string, { label: string; detail: string; tone: OrderTone }> = {
  AWAITING_PAYMENT: { label: "Awaiting payment", detail: "Payment has not been verified. Check your payment status before trying again.", tone: "neutral" },
  EXPIRED: { label: "Expired", detail: "This invoice is no longer payable. Check support if you believe you were charged.", tone: "neutral" },
  PAID_VERIFIED: { label: "Payment verified", detail: "Your payment is recorded. Delivery is being prepared.", tone: "accent" },
  FULFILLMENT_QUEUED: { label: "Preparing delivery", detail: "Your order is queued for processing.", tone: "accent" },
  SUPPLIER_PROCESSING: { label: "Processing delivery", detail: "Additional processing is required. Refresh this order or contact support for updates.", tone: "stars" },
  FULFILLED: { label: "Delivered", detail: "Your purchase has been fulfilled. Use the delivery button when available.", tone: "verified" },
  UNCERTAIN: { label: "Under review", detail: "We are checking this order. Do not pay again while it is unresolved.", tone: "stars" },
  FAILED: { label: "Delivery issue", detail: "This order needs attention. Contact support for assistance.", tone: "danger" },
  REFUND_REQUESTED: { label: "Refund requested", detail: "Your request is awaiting review. A refund is not yet confirmed.", tone: "stars" },
  REFUNDED: { label: "Refunded", detail: "The order is marked refunded by the store.", tone: "neutral" }
};
export function describeOrder(order: MiniAppOrder) {
  return states[order.status] ?? { label: "Status unavailable", detail: "Refresh the order or contact support.", tone: "neutral" as const };
}
export function refundLabel(status: string): string {
  const labels: Record<string, string> = { PENDING: "Pending review", PROCESSING: "Processing", APPROVED: "Approved", PROCESSED: "Processed", REJECTED: "Declined", FAILED: "Needs attention", UNCERTAIN: "Under review" };
  return labels[status] ?? "Status unavailable";
}
export function canRequestRefund(order: MiniAppOrder): boolean {
  return Boolean(order.paidAt) && ["FULFILLED", "FAILED", "UNCERTAIN", "PAID_VERIFIED", "SUPPLIER_PROCESSING"].includes(order.status) && order.refundRequests.length === 0;
}
