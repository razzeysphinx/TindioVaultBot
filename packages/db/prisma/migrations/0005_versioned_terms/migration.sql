CREATE TABLE "TermsRevision" (
  "id" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "publishedAt" TIMESTAMP(3),
  "publishedByAdminId" TEXT,
  "publicationReason" TEXT,
  CONSTRAINT "TermsRevision_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TermsRevision_version_key" ON "TermsRevision"("version");
CREATE TABLE "TermsAcceptance" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "revisionId" TEXT NOT NULL,
  "source" "OrderSource" NOT NULL,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TermsAcceptance_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TermsAcceptance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TermsAcceptance_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "TermsRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TermsAcceptance_userId_revisionId_key" ON "TermsAcceptance"("userId", "revisionId");
CREATE INDEX "TermsAcceptance_revisionId_idx" ON "TermsAcceptance"("revisionId");
ALTER TABLE "Order" ADD COLUMN "termsAcceptanceId" TEXT;
CREATE INDEX "Order_termsAcceptanceId_idx" ON "Order"("termsAcceptanceId");
ALTER TABLE "Order" ADD CONSTRAINT "Order_termsAcceptanceId_fkey" FOREIGN KEY ("termsAcceptanceId") REFERENCES "TermsAcceptance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
INSERT INTO "TermsRevision" ("id", "version", "text", "publicationReason")
SELECT 'legacy-baseline', "termsVersion", "termsText", 'Existing settings archived at migration; original publication date unknown'
FROM "BusinessSetting" WHERE "id" = 'default';
