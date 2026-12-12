# P08 retained-data migration execution review

Prepared 2026-12-12; subsequently **approved and executed on private mock staging**. See [actual hosted execution evidence](P08_HOSTED_STAGING_UPGRADE_2026-12-12.md). The procedure below preserves the original review and its disposable verification. Hosted history now contains six verified migrations. Owner sale pilot activation remains disabled.

## Exact source and scope

The unchanged tracked migration has SHA-256 `b3bbfe6b8d0549c2d7f9ef9abfcee61a3914693002fec785543f4b4865c301de`. The renderer `scripts/p08-transactional-migration.mjs` verifies all six approved migration files, normalizing checkout CRLF to canonical LF, and emits SQL only. It makes no connection, loads no environment file and performs no execution. All migration files retain their original contents.

The rendered transaction checks PostgreSQL 16, the exact database name, all five existing migration names/checksums and absence of failed/rolled-back records, absence of P08 schema objects, and mock-only payment/supplier history with both database live switches off. It locks retained tables, runs the original 0006 SQL in `BEGIN`/`COMMIT`, verifies retained row counts, and checks the three session indexes and two triggers. Lock/statement/idle-transaction timeouts are 5/30/30 seconds. No seed, reset, data deletion or automatic schema rollback is included.

The CLI accepts only `tindiovault_staging` or strictly named disposable recovery databases. The local drill additionally refuses non-loopback database hosts and creates a fresh random database; it never migrates or drops the existing local fixture database. No dependencies or application behavior changed.

## Actual disposable verification

Three new Node tests passed with zero skips against native PostgreSQL 16. The database was created for this run and dropped afterward. Prisma first deployed only the five original migrations. Synthetic fixtures included a customer, a cart line with quantity two, a product, an admin and business settings.

- Wrong database identity and altered historical checksum stopped before DDL.
- Enabling a database live switch stopped the transaction.
- A partially present epoch column stopped execution rather than replaying over it.
- An injected exception after the migration SQL and before commit rolled back the new schema completely; five migration records and the original fixture rows remained.
- The successful transaction retained byte-equivalent JSON representations of all fixture rows, excluding the two deliberately added columns. New epoch/revision values were zero.
- An interruption after DDL commit left schema 0006/history 0005. Replaying the DDL was rejected. Prisma's `migrate resolve --applied 0006_admin_reliability` then recorded the original checksum; `migrate status` reported up to date.
- A further attempt with six applied records stopped without replay. Role and settings changes advanced their respective epoch/revision; deleting the synthetic admin cascaded its session.

Marker: `P08_DISPOSABLE_UPGRADE_OK rollback=pass retainedRows=pass guards=pass historyRecovery=pass triggers=pass cascade=pass`.

Local verification also passed `pnpm lint`, `pnpm typecheck`, all 110 Vitest tests (including real PostgreSQL/Redis), the 13 existing backup guard tests, and the production build. After the session resumed without the prior local PostgreSQL listener, the final migration drill was rerun on a newly initialized localhost-only PostgreSQL 16.16 cluster on port 15435: **3/3 passed, zero skips**, in 8.9 seconds. That cluster was stopped afterward; no existing local fixture or hosted database was altered.

Implementation commit `1aee2a0b29036d6e353d7bc6b99d7e0bcf53bf0f` passed all four jobs in [CI run 48919673207](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48919673207): `verify`, `postgres-redis-worker`, `dependency-audit`, and `staging-container-smoke`. Exact automated total: **209 = 88 ordinary/embedded Vitest + 22 real PostgreSQL/Redis + 83 Playwright + 13 existing operational guards + 3 migration tests**. All prior 206 tests remain. The new migration test had zero skips and is required in the existing integration job with `P08_MIGRATION_DRILL_DISPOSABLE=true`.

CI emitted `P08_DISPOSABLE_UPGRADE_OK`, `P08_ENCRYPTED_BACKUP_RESTORE_DRILL_OK`, `P08_AGE_V14_PQ_RESTORE_OK`, `P08_AGE_V14_CLASSIC_COMPAT_OK`, `P08_AGE_V14_LEGACY_ARCHIVE_RESTORE_OK` and `WORKER_INIT_FILE_OK`. Thus the unchanged encrypted recovery drills and Worker initializer inclusion also passed. These are disposable CI results; no hosted backup, migration, deployment or live sale is claimed.

## Reviewed hosted sequence — subsequently approved and executed

Target only the Postgres service and retained `tindiovault_staging` database in the project identified by [the hosted review](OWNER_PILOT_HOSTED_REVIEW.md). Keep all credentials private, all live environment/database gates off, Telegram webhook configuration intact, private admin access closed and the approved tester restrictions active. No paid-plan upgrade, public proxy or new infrastructure is part of this procedure.

1. Recheck current service/deployment identities and the staged patch. Agree the short maintenance window, safely stop Web/Worker writers without clearing Telegram updates or Redis jobs, and verify no application sessions remain. Do not delete services or volumes. Keep writers stopped until schema and migration history agree.
2. Capture a fresh encrypted snapshot with the existing P08 backup tools, snapshot-consistent migration/count evidence and a verified independent copy. Restore that exact archive only into a fresh disposable local PostgreSQL database; verify the five-migration history and retained data against its manifest. A failed archive/decryption/identity check stops the procedure before hosted DDL. Key custody and this actual hosted-snapshot restore are still pending; the synthetic drill is not a substitute. No delivered rows currently exist, so delivery-key recovery remains a separate unproven gate.
3. Use an approved private maintenance runner with the pinned repository, PostgreSQL 16 client, installed Prisma 6.19.3 and existing private database access. Verify its read-only identity query before any write. The hosted Postgres container's `psql` is available; private access for the Prisma recording command must also be verified before starting. Do not assume the Web standalone image contains Prisma CLI, expose a public database port, install dependencies into running services or print credential-bearing connection commands. If a suitable runner is unavailable, stop and resolve that access prerequisite first.
4. Render the reviewed SQL to a private temporary file using `node scripts/p08-transactional-migration.mjs --database tindiovault_staging`. Recheck its migration hash and execute using `psql -X -w -v ON_ERROR_STOP=1 --file <reviewed-sql-file>` with credentials supplied privately, never as command arguments. Treat a disconnect or missing COMMIT result as uncertain: inspect the state below before repeating anything.
5. Inspect the new schema before recording history: non-null integer epoch/revision columns with default zero; exact AdminSession columns, primary/admin foreign key with cascade, the two secondary indexes, both trigger definitions/functions matching the original SQL; retained rows/counts and live flags unchanged. Use only sanitized aggregate results outside the private runner. Do not mutate real admin roles/settings merely to test triggers; that behavior was tested on disposable data.
6. Only when the full schema matches, run `node packages/db/node_modules/prisma/build/index.js migrate resolve --applied 0006_admin_reliability --schema packages/db/prisma/schema.prisma` on that same approved runner/target. This supported Prisma command records manual execution; never hand-edit `_prisma_migrations`. Confirm six finished migration records, the exact original checksum, no unresolved entries, and `migrate status` up to date. Do not run `migrate deploy` between manual DDL and recording it.
7. After the schema/history checks pass, apply only the previously reviewed staged patch `0dc9db81-fac7-4586-9ef6-5e45b69c3a8e`, still pinned to CI-passed application commit `4454c70480b6f20992759ee54e203b4ae3d4d5ab`. Both services retain explicit Dockerfiles/start commands, restart-on-failure and empty pre-deploy commands. This operations-only change does not require changing that application pin. Verify mock Worker readiness, Web health 200, admin/supplier webhook 404, invalid initData 401, outsider denial, and the owner's retained cart before ending maintenance. Preserve all live-off flags and do not issue a real invoice.

## Failure and interruption decisions

| Observed state after stopping/reconnecting | Action |
|---|---|
| Five original records and no P08 objects | The DDL transaction did not commit. Inspect the original error; retry only after identity, archive and maintenance checks still pass. |
| Five original records and the complete exact P08 schema | DDL committed; history recording was interrupted. Verify definitions and retained data, then perform only Prisma `resolve --applied`. Never replay DDL. |
| Six finished records with exact hashes and complete schema | Already complete. Verify status and resume the planned mock application rollout; no repeated migration/resolve. |
| Partial/different schema, unexpected hash/history, active writers or uncertain identity | Stop and investigate. No automatic repair, `resolve`, reset, reseed or retry. |

If application rollout fails after successful migration, retain the additive schema and keep live gates off. Prefer a forward fix. Reverting application code requires its own reviewed fallback with hosted admin still closed; no automatic down migration or restoration over the existing database. A snapshot restoration is a separate recovery decision into a new target, never an implicit destructive rollback.

The transactional execution path was first demonstrated on disposable PostgreSQL. The owner subsequently approved and completed the recoverable snapshot, private runner, writer maintenance, hosted migration and mock rollout; see the execution evidence above. S01's hosted execution is verified for this upgrade. A real commercial sale and broader operational closure remain outside this execution.
