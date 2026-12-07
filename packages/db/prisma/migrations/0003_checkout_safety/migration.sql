ALTER TABLE "Order" ADD COLUMN "preCheckoutQueryId" TEXT,
  ADD COLUMN "preCheckoutApprovedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Order_preCheckoutQueryId_key" ON "Order"("preCheckoutQueryId");
CREATE INDEX "Order_userId_status_expiresAt_idx" ON "Order"("userId", "status", "expiresAt");
CREATE TABLE "CheckoutRequestAlias" (
  "key" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "source" "OrderSource" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CheckoutRequestAlias_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "CheckoutRequestAlias_orderId_idx" ON "CheckoutRequestAlias"("orderId");
ALTER TABLE "CheckoutRequestAlias" ADD CONSTRAINT "CheckoutRequestAlias_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
