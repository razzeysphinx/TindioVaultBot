-- CreateEnum
CREATE TYPE "DeliveryMode" AS ENUM ('UNKNOWN', 'INSTANT', 'MANUAL');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "RefundStatus" ADD VALUE 'PROCESSING';
ALTER TYPE "RefundStatus" ADD VALUE 'UNCERTAIN';

-- AlterTable
ALTER TABLE "BusinessSetting" ALTER COLUMN "termsVersion" SET DEFAULT '2026-12-02';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "acceptedTermsVersion" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "deliveryModeSnapshot" "DeliveryMode" NOT NULL DEFAULT 'UNKNOWN';

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "deliveryMode" "DeliveryMode" NOT NULL DEFAULT 'UNKNOWN',
ADD COLUMN     "supplierDeleted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "supplierSource" TEXT NOT NULL DEFAULT 'unknown',
ADD COLUMN     "supplierStockUnlimited" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "RefundRequest" ADD COLUMN     "attemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "externalRefundError" TEXT,
ADD COLUMN     "idempotencyKey" TEXT;

-- AlterTable
ALTER TABLE "SupplierOrderAttempt" ADD COLUMN     "acceptedCostUsd" DECIMAL(12,4);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "acceptedTermsVersion" TEXT;

-- CreateTable
CREATE TABLE "SupplierSyncCursor" (
    "id" TEXT NOT NULL,
    "cursor" BIGINT NOT NULL DEFAULT 0,
    "lastPolledAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierSyncCursor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FulfillmentOutbox" (
    "orderId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispatchedAt" TIMESTAMP(3),

    CONSTRAINT "FulfillmentOutbox_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "DeliveryNotification" (
    "orderId" TEXT NOT NULL,
    "telegramId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryNotification_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "DuplicatePaymentReview" (
    "telegramChargeId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "telegramId" TEXT NOT NULL,
    "amountXtr" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,

    CONSTRAINT "DuplicatePaymentReview_pkey" PRIMARY KEY ("telegramChargeId")
);

-- CreateTable
CREATE TABLE "WorkerHeartbeat" (
    "id" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadataJson" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkerHeartbeat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FulfillmentOutbox_dispatchedAt_createdAt_idx" ON "FulfillmentOutbox"("dispatchedAt", "createdAt");

-- CreateIndex
CREATE INDEX "DeliveryNotification_sentAt_nextAttemptAt_idx" ON "DeliveryNotification"("sentAt", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "DuplicatePaymentReview_resolvedAt_createdAt_idx" ON "DuplicatePaymentReview"("resolvedAt", "createdAt");

-- CreateIndex
CREATE INDEX "Product_supplierSource_supplierDeleted_isActive_resaleAutho_idx" ON "Product"("supplierSource", "supplierDeleted", "isActive", "resaleAuthorized");

-- CreateIndex
CREATE UNIQUE INDEX "RefundRequest_idempotencyKey_key" ON "RefundRequest"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierOrderAttempt_orderId_attemptNumber_key" ON "SupplierOrderAttempt"("orderId", "attemptNumber");

