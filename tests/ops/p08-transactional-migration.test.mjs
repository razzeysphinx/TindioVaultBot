import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { pgEnv } from '../../scripts/p08-backup-common.mjs';
import { buildP08MigrationTransaction, approvedP08Migrations } from '../../scripts/p08-transactional-migration.mjs';

test('renders the approved migration in a guarded transaction without altering the tracked SQL', () => {
  const migrations = approvedP08Migrations();
  assert.equal(migrations.length, 6);
  assert.equal(migrations[5].checksum, 'b3bbfe6b8d0549c2d7f9ef9abfcee61a3914693002fec785543f4b4865c301de');
  const sql = buildP08MigrationTransaction('tindiovault_staging');
  assert.match(sql, /^BEGIN;/);
  assert.match(sql, /lock_timeout = '5s'/);
  assert.match(sql, /statement_timeout = '30s'/);
  assert.ok(sql.includes(migrations[5].sql));
  assert.match(sql, /P08_BASELINE_MISMATCH/);
  assert.match(sql, /P08_SCHEMA_ALREADY_PRESENT/);
  assert.match(sql, /P08_RETAINED_COUNTS_CHANGED/);
  assert.match(sql, /COMMIT;\s*$/);
  assert.doesNotMatch(sql, /INSERT INTO\s+"_prisma_migrations"/i);
});

test('PostgreSQL 16 retained-data upgrade: rollback, guards, interrupted history recovery and triggers', {
  skip: process.env.P08_MIGRATION_DRILL_DISPOSABLE !== 'true', timeout: 180_000,
}, () => {
  // Only a freshly created localhost database is writable. Never load the repository .env.
  const base = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname));
  const database = `tindiovault_p08_restore_upgrade_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  base.pathname = `/${database}`;
  const pg = pgEnv(base.href, 'restore');
  const control = { ...pg.env, PGDATABASE: 'postgres' };
  function psql(sql, env = pg.env) {
    return execFileSync('psql', ['-X', '-w', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], {
      input: sql, env, encoding: 'utf8', windowsHide: true, timeout: 45_000, stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  }
  const dir = mkdtempSync(join(tmpdir(), 'tindiovault-p08-migration-'));
  const schema = join(dir, 'schema.prisma');
  const cli = fileURLToPath(new URL('../../packages/db/node_modules/prisma/build/index.js', import.meta.url));
  const env = { ...pg.env, DATABASE_URL: base.href, DIRECT_URL: base.href };
  const migrations = approvedP08Migrations();
  const prisma = (...args) => execFileSync(process.execPath, [cli, 'migrate', ...args, '--schema', schema], {
    env, cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 60_000, stdio: ['pipe', 'pipe', 'pipe'],
  });
  function addMigration(m) {
    const path = join(dir, 'migrations', m.name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'migration.sql'), m.sql);
  }
  let created = false;
  try {
    assert.equal(psql("SELECT current_setting('server_version_num')::int / 10000", control), '16');
    psql(`CREATE DATABASE "${database}"`, control);
    created = true;
    writeFileSync(schema, readFileSync(new URL('../../packages/db/prisma/schema.prisma', import.meta.url)));
    migrations.slice(0, 5).forEach(addMigration);
    writeFileSync(join(dir, 'migrations', 'migration_lock.toml'), 'provider = "postgresql"\n');
    prisma('deploy');
    psql(`
      INSERT INTO "BusinessSetting" (id,"termsText","updatedAt") VALUES ('default','Synthetic retained terms',now());
      INSERT INTO "User" (id,"telegramId","updatedAt") VALUES ('fixture-user','9900000001',now());
      INSERT INTO "AdminUser" (id,email,name,"passwordHash","updatedAt") VALUES ('fixture-admin','fixture@example.invalid','Synthetic','not-a-real-password',now());
      INSERT INTO "Category" (id,slug,name,"updatedAt") VALUES ('fixture-category','fixture','Synthetic',now());
      INSERT INTO "Product" (id,sku,"supplierProductId","categoryId",title,slug,"shortDescription",description,"supplierCostDecimal","sellingPriceXtr","supplierSource","updatedAt")
      VALUES ('fixture-product','fixture','fixture','fixture-category','Synthetic','fixture','fixture','fixture',0.75,78,'mock',now());
      INSERT INTO "CartItem" (id,"userId","productId",quantity,"updatedAt") VALUES ('fixture-cart','fixture-user','fixture-product',2,now());
    `);
    const snapshot = () => psql(`SELECT jsonb_build_object(
      'users',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "User" t),
      'carts',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "CartItem" t),
      'products',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "Product" t),
      'admins',(SELECT jsonb_agg(to_jsonb(t) - 'sessionEpoch' ORDER BY id) FROM "AdminUser" t),
      'settings',(SELECT jsonb_agg(to_jsonb(t) - 'revision' ORDER BY id) FROM "BusinessSetting" t))`);
    const before = snapshot();
    const sql = buildP08MigrationTransaction(database);
    const failsWith = (input, marker) => assert.throws(() => psql(input), (error) => String(error.stderr).includes(marker));
    failsWith(buildP08MigrationTransaction('tindiovault_staging'), 'P08_DATABASE_MISMATCH');
    psql(`UPDATE "_prisma_migrations" SET checksum='wrong' WHERE migration_name='0001_init'`);
    failsWith(sql, 'P08_BASELINE_MISMATCH');
    psql(`UPDATE "_prisma_migrations" SET checksum='${migrations[0].checksum}' WHERE migration_name='0001_init'`);
    failsWith(sql.replace(/COMMIT;\s*$/, "DO $$ BEGIN RAISE EXCEPTION 'P08_INJECTED_FAILURE'; END $$;\nCOMMIT;"), 'P08_INJECTED_FAILURE');
    assert.equal(psql(`SELECT to_regclass('public."AdminSession"') IS NULL`), 't');
    assert.equal(snapshot(), before);
    assert.equal(psql('SELECT count(*) FROM "_prisma_migrations"'), '5');
    psql(`UPDATE "BusinessSetting" SET "livePaymentsEnabled" = true`);
    failsWith(sql, 'P08_NOT_PRIVATE_MOCK');
    psql(`UPDATE "BusinessSetting" SET "livePaymentsEnabled" = false`);
    assert.equal(snapshot(), before);
    psql('ALTER TABLE "AdminUser" ADD COLUMN "sessionEpoch" INTEGER');
    failsWith(sql, 'P08_SCHEMA_ALREADY_PRESENT');
    psql('ALTER TABLE "AdminUser" DROP COLUMN "sessionEpoch"');
    psql(sql);
    assert.equal(snapshot(), before);
    // Simulate interruption after the DDL committed but before Prisma records it.
    assert.equal(psql('SELECT count(*) FROM "_prisma_migrations"'), '5');
    failsWith(sql, 'P08_SCHEMA_ALREADY_PRESENT');
    addMigration(migrations[5]);
    prisma('resolve', '--applied', '0006_admin_reliability');
    assert.equal(psql(`SELECT checksum FROM "_prisma_migrations" WHERE migration_name='0006_admin_reliability' AND finished_at IS NOT NULL`), migrations[5].checksum);
    assert.match(prisma('status'), /up to date/i);
    failsWith(sql, 'P08_BASELINE_MISMATCH');
    assert.equal(snapshot(), before);
    assert.equal(psql('SELECT "sessionEpoch" FROM "AdminUser"'), '0');
    psql(`UPDATE "AdminUser" SET role='OPS_MANAGER'; UPDATE "BusinessSetting" SET "termsText"='Synthetic updated terms';`);
    assert.equal(psql('SELECT "sessionEpoch" FROM "AdminUser"'), '1');
    assert.equal(psql('SELECT revision FROM "BusinessSetting"'), '1');
    psql(`INSERT INTO "AdminSession" ("tokenHash","adminId","authEpoch","expiresAt") VALUES ('synthetic-hash','fixture-admin',1,now()+interval '1 hour'); DELETE FROM "AdminUser" WHERE id='fixture-admin';`);
    assert.equal(psql('SELECT count(*) FROM "AdminSession"'), '0');
    console.log('P08_DISPOSABLE_UPGRADE_OK rollback=pass retainedRows=pass guards=pass historyRecovery=pass triggers=pass cascade=pass');
  } finally {
    if (created) psql(`DROP DATABASE "${database}"`, control);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects unknown, non-staging and injected database names before generating SQL', () => {
  for (const name of ['', 'postgres', 'tindiovault', 'production', 'tindiovault_staging; DROP SCHEMA public', 'tindiovault_p08_restore_']) {
    assert.throws(() => buildP08MigrationTransaction(name));
  }
  assert.match(buildP08MigrationTransaction('tindiovault_p08_restore_upgrade_test'), /tindiovault_p08_restore_upgrade_test/);
});
