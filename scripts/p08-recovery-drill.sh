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
  -e PGSSLMODE -e PGCONNECT_TIMEOUT -e PGAPPNAME \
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
