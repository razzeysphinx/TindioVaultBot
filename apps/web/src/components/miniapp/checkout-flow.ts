export type CheckoutItem = { productId: string; quantity: number };
export type CheckoutReview = { items: CheckoutItem[]; totalXtr: number };
export type CheckoutResponse = {
  paymentMode: "live_invoice" | "dev_preview" | "disabled";
  invoiceUrl: string | null;
  message?: string;
  order: { id: string; orderNumber: string; totalXtr: number; status: string };
};
export type InvoiceOutcome = "paid" | "cancelled" | "failed" | "pending" | "unknown";
export type OrderPaymentStatus = {
  id: string; orderNumber: string; status: string; paidAt: string | null;
  expiresAt: string | null; totalXtr: number; paymentPending?: boolean;
  requiresManualReview?: boolean;
};

export function reviewKey(review: CheckoutReview): string {
  return JSON.stringify([review.totalXtr, [...review.items].sort((a, b) => a.productId.localeCompare(b.productId))]);
}

export function makeCheckoutKey(): string {
  // WebCrypto is supported in secure WebViews. No insecure randomness fallback.
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function openTelegramInvoice(url: string, open: (url: string, cb: (status: string) => void) => void): Promise<InvoiceOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: InvoiceOutcome) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    // Timeout does NOT mean cancellation. The caller must hold unresolved checkout.
    const timer = window.setTimeout(() => finish("unknown"), 120_000);
    try {
      open(url, (status) => finish(status === "paid" || status === "cancelled" || status === "failed" || status === "pending" ? status : "unknown"));
    } catch {
      finish("unknown");
    }
  });
}
