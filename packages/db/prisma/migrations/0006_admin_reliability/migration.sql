ALTER TABLE "AdminUser" ADD COLUMN "sessionEpoch" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BusinessSetting" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "AdminSession" (
  "tokenHash" TEXT NOT NULL,
  "adminId" TEXT NOT NULL,
  "authEpoch" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("tokenHash"),
  CONSTRAINT "AdminSession_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AdminSession_adminId_createdAt_idx" ON "AdminSession"("adminId", "createdAt");
CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");
-- Every role, password or activation change irreversibly invalidates existing sessions.
CREATE FUNCTION p08_admin_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."role" IS DISTINCT FROM OLD."role" OR NEW."isActive" IS DISTINCT FROM OLD."isActive" OR NEW."passwordHash" IS DISTINCT FROM OLD."passwordHash" THEN
    NEW."sessionEpoch" := OLD."sessionEpoch" + 1;
  ELSIF NEW."sessionEpoch" < OLD."sessionEpoch" THEN
    RAISE EXCEPTION 'Session epoch cannot decrease';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER p08_admin_epoch_trigger BEFORE UPDATE ON "AdminUser" FOR EACH ROW EXECUTE FUNCTION p08_admin_epoch();
-- Database-wide revision, including the existing P04 terms publication transaction.
CREATE FUNCTION p08_settings_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."revision" := OLD."revision" + 1;
  RETURN NEW;
END; $$;
CREATE TRIGGER p08_settings_revision_trigger BEFORE UPDATE ON "BusinessSetting" FOR EACH ROW EXECUTE FUNCTION p08_settings_revision();
