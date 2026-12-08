#!/usr/bin/env bash
# Called by the existing guarded CI drill; never against a hosted DB.
set -euo pipefail
set +x
umask 077
[[ "${CI:-}" == true && "${P08_DISPOSABLE_CI_DRILL:-}" == true && "${DATABASE_URL:-}" == 'postgresql://postgres:postgres@127.0.0.1:5432/tindiovault?schema=public' ]] || exit 1
[[ "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGUSER:-}" == postgres && "${PGPASSWORD:-}" == postgres ]] || exit 1
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir "$scratch/migrations"
cp packages/db/prisma/schema.prisma "$scratch/schema.prisma"
cp packages/db/prisma/migrations/migration_lock.toml "$scratch/migrations/"
for name in 0001_init 0002_stock_lara_phase2 0003_checkout_safety 0004_financial_reconciliation 0005_versioned_terms; do cp -R "packages/db/prisma/migrations/$name" "$scratch/migrations/"; done
source_db=tindiovault_p08_fixture_p07_ci
restore_db=tindiovault_p08_restore_p07_ci
createdb -w "$source_db"
createdb -w "$restore_db"
export P08_BACKUP_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/$source_db?schema=public"
export P08_RESTORE_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/$restore_db?schema=public"
DATABASE_URL="$P08_BACKUP_DATABASE_URL" DIRECT_URL="$P08_BACKUP_DATABASE_URL" pnpm --filter @tindiovault/db exec prisma migrate deploy --schema "$scratch/schema.prisma"
# Minimal P07 data with real tracked migrations (not P08 schema simulated by dropping columns).
psql -X -w -v ON_ERROR_STOP=1 -d "$source_db" <<'SQL'
INSERT INTO "BusinessSetting" (id,"termsText","updatedAt") VALUES ('default','Synthetic P07 terms',now());
INSERT INTO "User" (id,"telegramId","updatedAt") VALUES ('p07-ci-user','990070000001',now());
SQL
export P08_OPERATION_APPROVAL=BACKUP P08_BACKUP_DIR="$scratch/archives"
# Prove an exported snapshot remains stable across a committed concurrent write,
# and a second connection imports the very same snapshot.
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {pgEnv} from './scripts/p08-backup-common.mjs';
import {withSnapshot,captureEvidence} from './scripts/p08-snapshot-evidence.mjs';
const pg=pgEnv(process.env.P08_BACKUP_DATABASE_URL,'backup');
assert.equal(pg.db,'tindiovault_p08_fixture_p07_ci');assert.equal(pg.host,'127.0.0.1');
const psql=(sql)=>execFileSync('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-c',sql],{env:pg.env,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
await withSnapshot(pg,async({sql,snapshot})=>{
  const before=await captureEvidence(sql);
  assert.equal(before.counts.User,'1');
  psql(`INSERT INTO "User" (id,"telegramId","updatedAt") VALUES ('p07-ci-concurrent','990070000003',now())`);
  assert.equal(psql('SELECT count(*) FROM "User"'),'2');
  assert.deepEqual(await captureEvidence(sql),before);
  assert.equal(psql(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET TRANSACTION SNAPSHOT '${snapshot}'; SELECT count(*) FROM "User"; ROLLBACK;`),'1');
});
console.log('P08_EXPORTED_SNAPSHOT_CONCURRENCY_OK');
JS
age-keygen -o "$scratch/identity.txt" >/dev/null 2>&1
export P08_AGE_RECIPIENT=$(age-keygen -y "$scratch/identity.txt")
node scripts/p08-backup.mjs
archives=("$P08_BACKUP_DIR"/*.dump.age)
[[ ${#archives[@]} -eq 1 && -f "${archives[0]}" ]]
# A later write must not change the evidence for the prior snapshot.
psql -X -w -v ON_ERROR_STOP=1 -d "$source_db" -c 'INSERT INTO "User" (id,"telegramId","updatedAt") VALUES ('"'p07-ci-later','990070000002'"',now())'
export P08_RESTORE_ARCHIVE="${archives[0]}" P08_AGE_IDENTITY_FILE="$scratch/identity.txt" P08_OPERATION_APPROVAL=RESTORE_DISPOSABLE
node scripts/p08-restore.mjs
[[ "$(psql -X -w -At -d "$restore_db" -c 'SELECT count(*) FROM "User"')" == 2 ]]
[[ "$(psql -X -w -At -d "$restore_db" -c 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')" == 5 ]]
set +e
node scripts/p08-restore-verify.mjs
rc=$?
set -e
[[ $rc == 2 ]]
echo P08_P07_SCHEMA_RECOVERY_OK
