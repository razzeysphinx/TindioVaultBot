ALTER TABLE "RefundRequest"
  ADD COLUMN "preRefundOrderStatus" "OrderStatus",
  ADD COLUMN "refundClaimedAt" TIMESTAMP(3),
  ADD COLUMN "externalConfirmedAt" TIMESTAMP(3),
  ADD COLUMN "externalEvidenceSource" TEXT,
  ADD COLUMN "reconciledByAdminId" TEXT;
ALTER TABLE "DuplicatePaymentReview"
  ADD COLUMN "externalConfirmedAt" TIMESTAMP(3),
  ADD COLUMN "externalEvidenceSource" TEXT,
  ADD COLUMN "resolvedByAdminId" TEXT;
