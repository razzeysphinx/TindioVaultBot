#!/usr/bin/env bash
# CI only. PostgreSQL 16 disposable service at loopback, with CI fixture credentials.
set -euo pipefail
set +x
umask 077
[[ "${CI:-}" == true && "${P08_DISPOSABLE_CI_DRILL:-}" == true ]] || { echo 'Refusing non-CI drill'; exit 1; }
[[ "${DATABASE_URL:-}" == 'postgresql://postgres:postgres@127.0.0.1:5432/tindiovault?schema=public' ]] || { echo 'Unexpected CI DB config'; exit 1; }
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
# The runner's default PostgreSQL client may be newer than the PG16 service.
# Use PG16 dump/restore binaries from the already-pulled disposable service image.
mkdir -p "$scratch/pg-client"
for tool in pg_dump pg_restore; do
  cat > "$scratch/pg-client/$tool" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
exec docker run --rm -i --network host \
  -e PGHOST -e PGPORT -e PGDATABASE -e PGUSER -e PGPASSWORD \
  -e PGSSLMODE -e PGCONNECT_TIMEOUT -e PGAPPNAME -e PGOPTIONS \
  postgres:16 "$(basename "$0")" "$@"
EOF
  chmod 700 "$scratch/pg-client/$tool"
done
export PATH="$scratch/pg-client:$PATH"
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres
export ENABLE_LIVE_PAYMENTS=false ENABLE_LIVE_SUPPLIER_PURCHASES=false ENABLE_TELEGRAM_LEDGER_READS=false SUPPLIER_ADAPTER_MODE=mock
export TINDIOVAULT_MOCK_STAGING=false TINDIOVAULT_HOSTED_TEST=false
export P08_PRIVATE_MOCK_ONLY=true P08_OPERATION_APPROVAL=BACKUP
export P08_BACKUP_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_fixture_ci?schema=public'
export P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_ci?schema=public'
export DELIVERY_ENCRYPTION_KEY=$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")
createdb -w tindiovault_p08_fixture_ci
createdb -w tindiovault_p08_restore_ci
DATABASE_URL="$P08_BACKUP_DATABASE_URL" DIRECT_URL="$P08_BACKUP_DATABASE_URL" pnpm --filter @tindiovault/db db:deploy
node scripts/p08-seed-recovery-fixture.mjs
age-keygen -o "$scratch/identity.txt" >/dev/null 2>&1
export P08_AGE_RECIPIENT=$(age-keygen -y "$scratch/identity.txt")
export P08_BACKUP_DIR="$scratch/archives"
node scripts/p08-backup.mjs
archives=("$P08_BACKUP_DIR"/*.dump.age)
[[ ${#archives[@]} -eq 1 && -f "${archives[0]}" ]]
! grep -aFq 'P08-TEST-NOT-A-REAL-KEY' "${archives[0]}"
! grep -aFq "$DELIVERY_ENCRYPTION_KEY" "${archives[0]}"
[[ -z "$(find "$scratch" -type f -name '*.dump' -print -quit)" ]]
echo P08_BACKUP_PLAINTEXT_SCAN_OK
export P08_RESTORE_ARCHIVE="${archives[0]}" P08_AGE_IDENTITY_FILE="$scratch/identity.txt" P08_OPERATION_APPROVAL=RESTORE_DISPOSABLE
node scripts/p08-restore.mjs
node scripts/p08-restore-verify.mjs
# All tables retain exactly the source counts in this quiescent fixture. Verify representative relational data.
for table in User Order OrderItem PaymentTransaction OrderDelivery TermsRevision TermsAcceptance SupportTicket AuditLog AdminUser BusinessSetting _prisma_migrations; do
  source_count=$(psql -X -w -At -v ON_ERROR_STOP=1 -d tindiovault_p08_fixture_ci -c "SELECT count(*) FROM \"$table\"")
  restore_count=$(psql -X -w -At -v ON_ERROR_STOP=1 -d tindiovault_p08_restore_ci -c "SELECT count(*) FROM \"$table\"")
  [[ "$source_count" == "$restore_count" ]]
done
[[ "$(psql -X -w -At -d tindiovault_p08_restore_ci -c 'SELECT count(*) FROM "OrderDelivery"')" == 1 ]]
# Corrupted archive must fail before any restore operation; no destructive retry.
cp "$P08_RESTORE_ARCHIVE" "$scratch/corrupted.dump.age"
cp "$P08_RESTORE_ARCHIVE.json" "$scratch/corrupted.dump.age.json"
printf 'tampered' >> "$scratch/corrupted.dump.age"
if P08_RESTORE_ARCHIVE="$scratch/corrupted.dump.age" node scripts/p08-restore.mjs; then echo 'Corrupted archive was accepted'; exit 1; fi
echo P08_CORRUPTED_ARCHIVE_REJECTED
# A valid-looking manifest cannot make modified age ciphertext decrypt.
createdb -w tindiovault_p08_restore_tamper_ci
node -e "const fs=require('node:fs'),crypto=require('node:crypto');const p=process.argv[1];const m=JSON.parse(fs.readFileSync(p+'.json','utf8'));const b=fs.readFileSync(p);m.bytes=b.length;m.sha256=crypto.createHash('sha256').update(b).digest('hex');fs.writeFileSync(p+'.json',JSON.stringify(m))" "$scratch/corrupted.dump.age"
if P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_tamper_ci?schema=public' P08_RESTORE_ARCHIVE="$scratch/corrupted.dump.age" node scripts/p08-restore.mjs; then echo 'Tampered ciphertext was accepted'; exit 1; fi
echo P08_AGE_AUTHENTICATION_REJECTED_TAMPER
createdb -w tindiovault_p08_restore_wrongkey_ci
age-keygen -o "$scratch/wrong-identity.txt" >/dev/null 2>&1
if P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_wrongkey_ci?schema=public' P08_AGE_IDENTITY_FILE="$scratch/wrong-identity.txt" node scripts/p08-restore.mjs; then echo 'Wrong age identity was accepted'; exit 1; fi
echo P08_WRONG_AGE_IDENTITY_REJECTED
# Wrong key must not decrypt the restored fixture.
if DELIVERY_ENCRYPTION_KEY=$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))") node scripts/p08-restore-verify.mjs; then echo 'Wrong delivery key was accepted'; exit 1; fi
echo P08_WRONG_DELIVERY_KEY_REJECTED
# Restore target already nonempty: repeat restore must fail.
if node scripts/p08-restore.mjs; then echo 'Nonempty restore target accepted'; exit 1; fi
echo P08_ENCRYPTED_BACKUP_RESTORE_DRILL_OK

# Verify snapshot exporter stays alive until pg_dump exits and closes promptly afterward.
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {pgEnv} from './scripts/p08-backup-common.mjs';
import {withSnapshot} from './scripts/p08-snapshot-evidence.mjs';
const pg=pgEnv(process.env.P08_BACKUP_DATABASE_URL,'backup');
const countOpen=()=>execFileSync('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-c',`SELECT count(*) FROM pg_stat_activity WHERE datname='${pg.db}' AND application_name='tindiovault-p08-operator' AND state='idle in transaction' AND backend_xmin IS NOT NULL`],{env:pg.env,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
let exported='';
await withSnapshot(pg,async({snapshot})=>{
  exported=snapshot;
  assert.equal(countOpen(),'1');
  execFileSync('pg_dump',['--format=custom','--no-owner','--no-privileges','--no-password','--lock-wait-timeout=5000','--snapshot='+snapshot],{env:{...pg.env,PGOPTIONS:'-c default_transaction_read_only=on'},stdio:['ignore','pipe','ignore'],maxBuffer:16*1024*1024});
  assert.equal(countOpen(),'1');
});
assert.equal(countOpen(),'0');
assert.throws(()=>execFileSync('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-c',`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET TRANSACTION SNAPSHOT '${exported}'; ROLLBACK;`],{env:pg.env,encoding:'utf8',stdio:['ignore','pipe','ignore']}));
console.log('P08_EXPORTER_LIVENESS_OK');
JS

# Failed backup pipeline must not leave an accepted manifest or partial archive.
mkdir -p "$scratch/failed-backup"
if P08_OPERATION_APPROVAL=BACKUP P08_BACKUP_DIR="$scratch/failed-backup" P08_AGE_RECIPIENT='age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq' node scripts/p08-backup.mjs >"$scratch/failed-backup.out" 2>&1; then echo 'Invalid recipient backup succeeded'; exit 1; fi
[[ -z "$(find "$scratch/failed-backup" -mindepth 1 -print -quit)" ]]
if P08_BACKUP_DIR="$scratch/failed-backup" P08_BACKUP_MAX_AGE_HOURS=8 node scripts/p08-backup-freshness.mjs >"$scratch/failed-freshness.out" 2>&1; then echo 'Empty failed backup dir passed freshness check'; exit 1; fi
echo P08_FAILED_PIPELINE_NO_MANIFEST_OK

# Source evidence tampering (valid archive sha256/bytes, forged evidence counts) must fail verification.
cp "$P08_RESTORE_ARCHIVE" "$scratch/evtamper.dump.age"
node -e "const fs=require('node:fs');const m=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));m.sourceEvidence.counts.Product='999';fs.writeFileSync(process.argv[2],JSON.stringify(m));" "$P08_RESTORE_ARCHIVE.json" "$scratch/evtamper.dump.age.json"
createdb -w tindiovault_p08_restore_evtamper_ci
if P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_evtamper_ci?schema=public' P08_RESTORE_ARCHIVE="$scratch/evtamper.dump.age" node scripts/p08-restore.mjs >"$scratch/evtamper.out" 2>&1; then echo 'Tampered source evidence was accepted'; exit 1; fi
! grep -q 'P08_SNAPSHOT_EVIDENCE_MATCH' "$scratch/evtamper.out"
echo P08_SOURCE_EVIDENCE_TAMPER_REJECTED

# Missing sourceEvidence must reject before restore touches disposable DB.
cp "$P08_RESTORE_ARCHIVE" "$scratch/noev.dump.age"
node -e "const fs=require('node:fs');const m=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));delete m.sourceEvidence;fs.writeFileSync(process.argv[2],JSON.stringify(m));" "$P08_RESTORE_ARCHIVE.json" "$scratch/noev.dump.age.json"
createdb -w tindiovault_p08_restore_noev_ci
if P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_noev_ci?schema=public' P08_RESTORE_ARCHIVE="$scratch/noev.dump.age" node scripts/p08-restore.mjs >"$scratch/noev.out" 2>&1; then echo 'Missing source evidence was accepted'; exit 1; fi
[[ "$(psql -X -w -At -d tindiovault_p08_restore_noev_ci -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" == 0 ]]
echo P08_MISSING_SOURCE_EVIDENCE_REJECTED

# Separate cluster identity rules for staging archives must reject same-cluster and mismatched expectations pre-restore.
actual_sysid=$(psql -X -w -At -v ON_ERROR_STOP=1 -d tindiovault_p08_fixture_ci -c 'SELECT system_identifier::text FROM pg_control_system()')
cp "$P08_RESTORE_ARCHIVE" "$scratch/samecluster.dump.age"
node -e "const fs=require('node:fs');const m=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));m.sourceDatabase='tindiovault_staging';m.sourceSystemId=process.argv[3];fs.writeFileSync(process.argv[2],JSON.stringify(m));" "$P08_RESTORE_ARCHIVE.json" "$scratch/samecluster.dump.age.json" "$actual_sysid"
createdb -w tindiovault_p08_restore_samecluster_ci
if P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_samecluster_ci?schema=public' P08_RESTORE_ARCHIVE="$scratch/samecluster.dump.age" P08_EXPECT_RESTORE_SYSTEM_ID="$actual_sysid" node scripts/p08-restore.mjs >"$scratch/samecluster.out" 2>&1; then echo 'Same-cluster staging restore was accepted'; exit 1; fi
[[ "$(psql -X -w -At -d tindiovault_p08_restore_samecluster_ci -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" == 0 ]]
echo P08_SAME_CLUSTER_SYSTEM_ID_REJECTED

cp "$P08_RESTORE_ARCHIVE" "$scratch/mismatch-sysid.dump.age"
node -e "const fs=require('node:fs');const m=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));m.sourceDatabase='tindiovault_staging';m.sourceSystemId='9999999999999999999';fs.writeFileSync(process.argv[2],JSON.stringify(m));" "$P08_RESTORE_ARCHIVE.json" "$scratch/mismatch-sysid.dump.age.json"
createdb -w tindiovault_p08_restore_mismatch_sysid_ci
if P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_mismatch_sysid_ci?schema=public' P08_RESTORE_ARCHIVE="$scratch/mismatch-sysid.dump.age" P08_EXPECT_RESTORE_SYSTEM_ID='1111111111111111111' node scripts/p08-restore.mjs >"$scratch/mismatch-sysid.out" 2>&1; then echo 'Mismatched restore system ID was accepted'; exit 1; fi
[[ "$(psql -X -w -At -d tindiovault_p08_restore_mismatch_sysid_ci -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" == 0 ]]
echo P08_MISMATCH_RESTORE_SYSTEM_ID_REJECTED

# Also prove compatibility with an actual five-migration P07 schema.
bash scripts/p08-p07-snapshot-drill.sh
