// Render only: this module never connects to a database or reads environment credentials.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, URL } from 'node:url';

const approved = [
  ['0001_init', 'd2204f7bf0634b3bc7ade50da4be552cf803b9dd2534eba71c03bedb2448dd36'],
  ['0002_stock_lara_phase2', 'a75a570b5ce453ebc41092e61afda9efdc52e5d0af877d53ad4a30d37bcdf5c3'],
  ['0003_checkout_safety', '61dbc13fa9d3646c327bbfefbad65d9e7926b537d46a46d5cf5f532c3542bdee'],
  ['0004_financial_reconciliation', 'b19b31e71bb3a20bcf6cbb951dfa80f1aaf9b488242b70ca6e781505a0597da3'],
  ['0005_versioned_terms', '2e1053bbe7e09e22c10d5d1b9e5a0bac03548472220fbe28c40f6a4d3385979d'],
  ['0006_admin_reliability', 'b3bbfe6b8d0549c2d7f9ef9abfcee61a3914693002fec785543f4b4865c301de'],
];

export function approvedP08Migrations() {
  return approved.map(([name, checksum]) => {
    // Git checks out CRLF on some Windows hosts; approved blobs use LF.
    const sql = readFileSync(new URL(`../packages/db/prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    if (createHash('sha256').update(sql).digest('hex') !== checksum) throw Error('P08_MIGRATION_FILE_MISMATCH');
    return { name, checksum, sql };
  });
}

export function buildP08MigrationTransaction(databaseName) {
  if (databaseName !== 'tindiovault_staging' && !/^tindiovault_p08_restore_[a-z0-9_]{1,32}$/.test(databaseName)) {
    throw Error('P08_INVALID_DATABASE');
  }
  const migrations = approvedP08Migrations();
  const expected = migrations.slice(0, 5).map(({ name, checksum }) => `('${name}', '${checksum}')`).join(',\n');
  return `BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL idle_in_transaction_session_timeout = '30s';
SET LOCAL search_path = public, pg_catalog;
SELECT pg_advisory_xact_lock(7840606);
-- Writers must already be stopped for maintenance; locks hold the guard state
-- and retained rows stable until commit. They time out instead of waiting forever.
LOCK TABLE "_prisma_migrations", "User", "CartItem", "Product", "AdminUser", "BusinessSetting", "PaymentTransaction", "DuplicatePaymentReview", "RefundRequest", "SupplierOrderAttempt", "Order", "SupplierSyncLog" IN SHARE ROW EXCLUSIVE MODE;
DO $p08$
BEGIN
  IF current_database() <> '${databaseName}' OR current_setting('server_version_num')::int / 10000 <> 16 THEN
    RAISE EXCEPTION 'P08_DATABASE_MISMATCH';
  END IF;
  IF (SELECT count(*) FROM "_prisma_migrations") <> 5 OR
     EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) OR
     EXISTS (SELECT 1 FROM (VALUES ${expected}) AS expected(name, hash)
             WHERE NOT EXISTS (SELECT 1 FROM "_prisma_migrations" m WHERE m.migration_name = expected.name AND m.checksum = expected.hash)) THEN
    RAISE EXCEPTION 'P08_BASELINE_MISMATCH';
  END IF;
  IF to_regclass('public."AdminSession"') IS NOT NULL OR
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND
       ((table_name = 'AdminUser' AND column_name = 'sessionEpoch') OR (table_name = 'BusinessSetting' AND column_name = 'revision'))) OR
     to_regprocedure('public.p08_admin_epoch()') IS NOT NULL OR to_regprocedure('public.p08_settings_revision()') IS NOT NULL THEN
    RAISE EXCEPTION 'P08_SCHEMA_ALREADY_PRESENT';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "BusinessSetting" WHERE id = 'default') OR
     EXISTS (SELECT 1 FROM "BusinessSetting" WHERE "livePaymentsEnabled" OR "liveSupplierPurchasesEnabled") OR
     EXISTS (SELECT 1 FROM "Product" WHERE "supplierSource" IS DISTINCT FROM 'mock') OR
     EXISTS (SELECT 1 FROM "PaymentTransaction" WHERE "telegramPaymentChargeId" NOT LIKE 'DEV-SIM-%') OR
     EXISTS (SELECT 1 FROM "DuplicatePaymentReview" WHERE "telegramChargeId" NOT LIKE 'DEV-SIM-%') OR
     EXISTS (SELECT 1 FROM "RefundRequest" WHERE "telegramChargeId" IS NOT NULL AND "telegramChargeId" NOT LIKE 'DEV-SIM-%') OR
     EXISTS (SELECT 1 FROM "SupplierOrderAttempt" WHERE "supplierOrderId" IS NOT NULL AND "supplierOrderId" NOT LIKE 'MOCK-ORD-%') OR
     EXISTS (SELECT 1 FROM "Order" WHERE "supplierOrderId" IS NOT NULL AND "supplierOrderId" NOT LIKE 'MOCK-ORD-%') OR
     EXISTS (SELECT 1 FROM "SupplierSyncLog" WHERE "adapterMode" IS DISTINCT FROM 'mock') THEN
    RAISE EXCEPTION 'P08_NOT_PRIVATE_MOCK';
  END IF;
END; $p08$;
CREATE TEMP TABLE p08_retained_counts ON COMMIT DROP AS
SELECT (SELECT count(*) FROM "User") AS users, (SELECT count(*) FROM "CartItem") AS carts,
       (SELECT count(*) FROM "Product") AS products, (SELECT count(*) FROM "AdminUser") AS admins,
       (SELECT count(*) FROM "BusinessSetting") AS settings;
${migrations[5].sql}
DO $p08$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM p08_retained_counts WHERE
      users = (SELECT count(*) FROM "User") AND carts = (SELECT count(*) FROM "CartItem") AND
      products = (SELECT count(*) FROM "Product") AND admins = (SELECT count(*) FROM "AdminUser") AND
      settings = (SELECT count(*) FROM "BusinessSetting")) THEN
    RAISE EXCEPTION 'P08_RETAINED_COUNTS_CHANGED';
  END IF;
  IF (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'AdminSession') <> 3 OR
     (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('p08_admin_epoch_trigger', 'p08_settings_revision_trigger')) <> 2 THEN
    RAISE EXCEPTION 'P08_SCHEMA_INCOMPLETE';
  END IF;
END; $p08$;
COMMIT;
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.length !== 4 || process.argv[2] !== '--database') throw Error('Usage: node scripts/p08-transactional-migration.mjs --database tindiovault_staging');
  process.stdout.write(buildP08MigrationTransaction(process.argv[3]));
}
