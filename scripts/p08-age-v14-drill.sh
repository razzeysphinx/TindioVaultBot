#!/usr/bin/env bash
# CI only. Verifies P08 backup/restore compatibility with age v1.4.0 post-quantum hybrid recipients,
# classic X25519 recipients, legacy age 1.2.1 archive recovery, and malformed recipient rejections.
set -euo pipefail
set +x
umask 077
[[ "${CI:-}" == true && "${P08_DISPOSABLE_CI_DRILL:-}" == true ]] || { echo 'Refusing non-CI drill'; exit 1; }
[[ "${DATABASE_URL:-}" == 'postgresql://postgres:postgres@127.0.0.1:5432/tindiovault?schema=public' ]] || { echo 'Unexpected CI DB config'; exit 1; }
[[ -n "${P08_AGE_V14_BIN_DIR:-}" && -x "$P08_AGE_V14_BIN_DIR/age" && -x "$P08_AGE_V14_BIN_DIR/age-keygen" ]] || { echo 'Missing verified age v1.4.0 binary directory'; exit 1; }
[[ "$("$P08_AGE_V14_BIN_DIR/age" --version)" == 'v1.4.0' ]] || { echo 'Unexpected age v1.4.0 version'; exit 1; }

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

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

base_path="$PATH"
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres
export ENABLE_LIVE_PAYMENTS=false ENABLE_LIVE_SUPPLIER_PURCHASES=false ENABLE_TELEGRAM_LEDGER_READS=false SUPPLIER_ADAPTER_MODE=mock
export TINDIOVAULT_MOCK_STAGING=false TINDIOVAULT_HOSTED_TEST=false
export P08_PRIVATE_MOCK_ONLY=true P08_OPERATION_APPROVAL=BACKUP
export P08_BACKUP_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_fixture_pq_ci?schema=public'
export DELIVERY_ENCRYPTION_KEY=$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")

createdb -w tindiovault_p08_fixture_pq_ci
DATABASE_URL="$P08_BACKUP_DATABASE_URL" DIRECT_URL="$P08_BACKUP_DATABASE_URL" pnpm --filter @tindiovault/db db:deploy
node scripts/p08-seed-recovery-fixture.mjs

# 1. Generate a disposable age v1.4.0 post-quantum hybrid identity and verify default PQ output.
export PATH="$scratch/pg-client:$P08_AGE_V14_BIN_DIR:$base_path"
[[ "$(age --version)" == 'v1.4.0' ]]
age-keygen -o "$scratch/pq-identity.txt" >/dev/null 2>&1
grep -q '^AGE-SECRET-KEY-PQ-1' "$scratch/pq-identity.txt"
export P08_AGE_RECIPIENT=$(age-keygen -y "$scratch/pq-identity.txt")
[[ "$P08_AGE_RECIPIENT" =~ ^age1pq1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{1952}$ ]]
[[ ${#P08_AGE_RECIPIENT} -eq 1959 ]]
echo P08_AGE_V14_PQ_KEYGEN_OK

# 2. Run encrypted backup with generated PQ hybrid recipient and verify no plaintext leakage.
export P08_OPERATION_APPROVAL=BACKUP
export P08_BACKUP_DIR="$scratch/pq-archives"
node scripts/p08-backup.mjs
pq_archives=("$P08_BACKUP_DIR"/*.dump.age)
[[ ${#pq_archives[@]} -eq 1 && -f "${pq_archives[0]}" ]]
! grep -aFq 'P08-TEST-NOT-A-REAL-KEY' "${pq_archives[0]}"
! grep -aFq "$DELIVERY_ENCRYPTION_KEY" "${pq_archives[0]}"
[[ -z "$(find "$P08_BACKUP_DIR" -type f -name '*.dump' -print -quit)" ]]
echo P08_AGE_V14_PQ_BACKUP_OK

# 3. Restore PQ hybrid encrypted backup into isolated empty database and verify delivery key recovery.
createdb -w tindiovault_p08_restore_pq_ci
export P08_OPERATION_APPROVAL=RESTORE_DISPOSABLE
export P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_pq_ci?schema=public'
export P08_RESTORE_ARCHIVE="${pq_archives[0]}"
export P08_AGE_IDENTITY_FILE="$scratch/pq-identity.txt"
node scripts/p08-restore.mjs
node scripts/p08-restore-verify.mjs
[[ "$(psql -X -w -At -d tindiovault_p08_restore_pq_ci -c 'SELECT count(*) FROM "OrderDelivery"')" == 1 ]]
echo P08_AGE_V14_PQ_RESTORE_OK

# 4. Preserve classic X25519 recipient creation and recovery under age v1.4.0 (-pq=false).
age-keygen -pq=false -o "$scratch/classic-v14-identity.txt" >/dev/null 2>&1
grep -q '^AGE-SECRET-KEY-1' "$scratch/classic-v14-identity.txt"
classic_v14_recipient=$(age-keygen -y "$scratch/classic-v14-identity.txt")
[[ "$classic_v14_recipient" =~ ^age1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$ ]]
[[ ${#classic_v14_recipient} -eq 62 ]]
P08_OPERATION_APPROVAL=BACKUP P08_AGE_RECIPIENT="$classic_v14_recipient" P08_BACKUP_DIR="$scratch/classic-v14-archives" node scripts/p08-backup.mjs
classic_v14_archives=("$scratch/classic-v14-archives"/*.dump.age)
[[ ${#classic_v14_archives[@]} -eq 1 && -f "${classic_v14_archives[0]}" ]]
createdb -w tindiovault_p08_restore_classic_v14_ci
P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_classic_v14_ci?schema=public' P08_RESTORE_ARCHIVE="${classic_v14_archives[0]}" P08_AGE_IDENTITY_FILE="$scratch/classic-v14-identity.txt" node scripts/p08-restore.mjs
P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_classic_v14_ci?schema=public' node scripts/p08-restore-verify.mjs
echo P08_AGE_V14_CLASSIC_COMPAT_OK

# 5. Create an archive using legacy Ubuntu age 1.2.1 and recover it cleanly with age v1.4.0.
[[ "$(PATH="$scratch/pg-client:$base_path" age --version)" != 'v1.4.0' ]]
PATH="$scratch/pg-client:$base_path" age-keygen -o "$scratch/legacy-121-identity.txt" >/dev/null 2>&1
legacy_121_recipient=$(PATH="$scratch/pg-client:$base_path" age-keygen -y "$scratch/legacy-121-identity.txt")
[[ "$legacy_121_recipient" =~ ^age1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$ ]]
PATH="$scratch/pg-client:$base_path" P08_OPERATION_APPROVAL=BACKUP P08_AGE_RECIPIENT="$legacy_121_recipient" P08_BACKUP_DIR="$scratch/legacy-121-archives" node scripts/p08-backup.mjs
legacy_121_archives=("$scratch/legacy-121-archives"/*.dump.age)
[[ ${#legacy_121_archives[@]} -eq 1 && -f "${legacy_121_archives[0]}" ]]
createdb -w tindiovault_p08_restore_legacy_by_v14_ci
P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_legacy_by_v14_ci?schema=public' P08_RESTORE_ARCHIVE="${legacy_121_archives[0]}" P08_AGE_IDENTITY_FILE="$scratch/legacy-121-identity.txt" node scripts/p08-restore.mjs
P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_legacy_by_v14_ci?schema=public' node scripts/p08-restore-verify.mjs
echo P08_AGE_V14_LEGACY_ARCHIVE_RESTORE_OK

# Legacy age 1.2.1 must reject PQ hybrid archives cleanly without partial target writes.
createdb -w tindiovault_p08_restore_oldcli_pq_ci
if PATH="$scratch/pg-client:$base_path" P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_oldcli_pq_ci?schema=public' P08_RESTORE_ARCHIVE="${pq_archives[0]}" P08_AGE_IDENTITY_FILE="$scratch/pq-identity.txt" node scripts/p08-restore.mjs >"$scratch/oldcli-pq.out" 2>&1; then echo 'Legacy age 1.2.1 unexpectedly accepted PQ archive'; exit 1; fi
[[ "$(psql -X -w -At -d tindiovault_p08_restore_oldcli_pq_ci -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" == 0 ]]
echo P08_AGE_121_REJECTS_PQ_ARCHIVE_OK

# 6. Wrong PQ identity, malformed-checksum hybrid recipient, private keys, and unsupported recipients must fail.
age-keygen -o "$scratch/pq-wrong-identity.txt" >/dev/null 2>&1
createdb -w tindiovault_p08_restore_pq_wrong_ci
if P08_RESTORE_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/tindiovault_p08_restore_pq_wrong_ci?schema=public' P08_RESTORE_ARCHIVE="${pq_archives[0]}" P08_AGE_IDENTITY_FILE="$scratch/pq-wrong-identity.txt" node scripts/p08-restore.mjs >"$scratch/pq-wrong.out" 2>&1; then echo 'Wrong PQ identity was accepted'; exit 1; fi
[[ "$(psql -X -w -At -d tindiovault_p08_restore_pq_wrong_ci -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" == 0 ]]
echo P08_AGE_V14_WRONG_PQ_IDENTITY_REJECTED

bad_pq_checksum=$(node -e "process.stdout.write('age1pq1'+'q'.repeat(1952))")
mkdir -p "$scratch/pq-bad-checksum-archives"
if P08_OPERATION_APPROVAL=BACKUP P08_AGE_RECIPIENT="$bad_pq_checksum" P08_BACKUP_DIR="$scratch/pq-bad-checksum-archives" node scripts/p08-backup.mjs >"$scratch/pq-bad-checksum.out" 2>&1; then echo 'Malformed-checksum hybrid recipient succeeded'; exit 1; fi
[[ -z "$(find "$scratch/pq-bad-checksum-archives" -mindepth 1 -print -quit)" ]]
echo P08_AGE_V14_INVALID_CHECKSUM_HYBRID_REJECTED

pq_secret_line=$(grep -m1 '^AGE-SECRET-KEY-PQ-' "$scratch/pq-identity.txt")
classic_secret_line=$(grep -m1 '^AGE-SECRET-KEY-1' "$scratch/classic-v14-identity.txt")
idx=0
for bad_recipient in \
  "$(node -e "process.stdout.write('age1'+'q'.repeat(57))")" \
  "$(node -e "process.stdout.write('age1'+'q'.repeat(59))")" \
  "$(node -e "process.stdout.write('age1pq1'+'q'.repeat(1951))")" \
  "$(node -e "process.stdout.write('age1pq1'+'q'.repeat(1953))")" \
  "$pq_secret_line" \
  "$classic_secret_line" \
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockKeyValueNotReal000000000000000000" \
  "$(node -e "process.stdout.write('age1plugin1'+'q'.repeat(58))")"; do
  idx=$((idx + 1))
  bad_dir="$scratch/bad-rec-$idx"
  if P08_OPERATION_APPROVAL=BACKUP P08_AGE_RECIPIENT="$bad_recipient" P08_BACKUP_DIR="$bad_dir" node scripts/p08-backup.mjs >"$scratch/bad-rec-$idx.out" 2>&1; then echo "Invalid recipient $idx was accepted"; exit 1; fi
  [[ ! -e "$bad_dir" ]]
done
echo P08_AGE_V14_BAD_RECIPIENTS_REJECTED
