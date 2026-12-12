# Owner pilot hosted activation review — 2026-12-11

Current status (2026-12-12): **OWNER-APPROVED PRIVATE STAGING UPGRADE VERIFIED.** The owner approved the recoverable snapshot, migration 0006, Web/Worker rollout and retained-data/access checks. See [actual upgrade evidence](P08_HOSTED_STAGING_UPGRADE_2026-12-12.md). A separate later approval enabled the [bounded owner-only pilot](OWNER_PILOT_ACTIVATION_2026-12-12.md), ending at 13:04:45 Asia/Shanghai; public sales remain closed and payment/delivery are not yet proved. The read-only review and staged patch descriptions below are historical records from before those approvals; no migration or deployment was performed during the original review itself.

## Concrete pending Railway patch

Project: `TindioVault-Staging`, existing environment named `production` (private mock staging). Patch `0dc9db81-fac7-4586-9ef6-5e45b69c3a8e`, state `STAGED`, 16 entries including no-op field confirmations. Both service overlays were read back after staging.

| Setting | Running/configured state | Staged target |
|---|---|---|
| Web source | P07 branch, configured commit `d489595` | `production/08-reliability-recovery`, pinned `4454c70480b6f20992759ee54e203b4ae3d4d5ab` |
| Worker source | P07 branch, configured commit `3535081`; latest successful deployment metadata `d489595` | Same P08 branch and exact pinned commit as Web |
| Web Dockerfile/start | `Dockerfile.web`; `node apps/web/server.js` | Explicitly retained |
| Worker Dockerfile/start | `Dockerfile.worker`; `node apps/worker/dist/worker.js` | Explicitly retained |
| Restart | Policy type omitted from live API config, retries 3 | Explicit `ON_FAILURE`, retries 3 for both |
| Pre-deploy commands | Web absent, Worker empty | Explicit empty array for both; no initializer, seed or migration in service pre-deploy |
| Web health | `/api/health`, timeout 180 seconds | Retained |
| Database/Redis, volumes, networking, replicas | Existing private services/volumes; one running replica per service | No changes staged |

The pinned target passed all four jobs and 206 tests in [CI run 48803660634](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48803660634). Current Web/Worker deployment IDs remain `747e8159-0901-4733-95cf-c0d8c5313d94` and `2cd9ae24-9d6e-450b-bdc5-c8137cfa81ca` respectively; source staging did not trigger a build or deploy.

## Verified current safety flags

The Railway connector withheld values; a scoped signed-in CLI read emitted only the following nonsecret flags and booleans. Credentials, database URLs, and Telegram IDs were suppressed. Web and Worker match:

- `NODE_ENV=production`, `QUEUE_MODE=bullmq`, `BOT_MODE=webhook`.
- `TINDIOVAULT_MOCK_STAGING=true`, `TINDIOVAULT_HOSTED_TEST=true`.
- `ENABLE_LIVE_PAYMENTS=false`, `ENABLE_LIVE_SUPPLIER_PURCHASES=false`, `ENABLE_TELEGRAM_LEDGER_READS=false`.
- `SUPPLIER_ADAPTER_MODE=mock`; docs/contract/catalog confirmation flags false; supplier currency and balance path not set.
- Supplier connection absent; owner-pilot variables absent. None were added by this review.
- Exactly one approved tester is configured on each service, with matching ID. Proposed pilot buyer: reuse that existing approved tester. The ID is not printed or copied into this report. Set the pilot expiry immediately before its future activation, not during this review; one hour is proposed, within the code's maximum of 24 hours ahead.

Applying the current patch would upgrade application code while retaining mock mode; it would **not** enable the sale. It must still wait for a compatible verified schema and maintenance approval.

## Required read-only hosted database preflight

The original P08 request prohibited accessing the existing hosted database. The owner subsequently explicitly approved read-only inspection. That approval does not authorize migration or deployment. Use the existing private network or SSH loopback tunnel, never a public database proxy. Do not print URLs, credentials, private identifiers, rows or purchased codes.

Once approved, inspect only:

1. Current database name, PostgreSQL major version and source cluster identity against the intended `tindiovault_staging` service.
2. `_prisma_migrations` names, finished/failed state and checksums, compared with tracked files. Historical evidence says five migrations, but that is not a fresh query result.
3. Presence/type of `AdminSession`, `AdminUser.sessionEpoch`, `BusinessSetting.revision`, required indexes and triggers. Check before deciding whether 0006 is pending; do not apply it twice.
4. Mock-only business/live flags and aggregate counts needed for a safe retained-data upgrade. Verify existing product sources, payment/supplier history and pilot-grant absence without outputting customer/order identifiers. Read the current payout/markup settings privately to confirm the proposed 78-XTR invoice.

Return sanitized PASS/FAIL markers and the pending migration name only. A failed identity/history/mock check stops the transition.

### Approved preflight attempt

The owner explicitly approved read-only hosted database inspection after this review. No database result has been obtained yet. Railway SSH's port is reachable, strict host-key verification succeeds, and the server accepts an existing registered public key, but the workstation does not complete SSH authentication in batch mode. Windows `ssh-agent` is stopped with startup disabled and has no loaded identities. An explicit attempt with the existing named identity also failed; no key was replaced or registered and no service setting was changed. Initial waiting SSH clients were interrupted. No SQL command or deployment was executed. The migration level and schema remain **UNVERIFIED**, not failed or passed. Owner-controlled SSH key unlocking is required before retrying the approved read-only transaction.

### Successful retry after local SSH agent setup

The preceding authentication failure is historical. After the owner requested resolution, Windows' existing SSH agent was configured to start automatically and verified running. The owner loaded the existing identity locally; no key was replaced or exposed. A harmless SSH echo succeeded before the database check.

The approved retry used `psql` inside the existing Postgres service, with a `REPEATABLE READ READ ONLY` transaction, 10-second statement timeout, 3-second lock timeout and 30-second idle-transaction timeout. It ended with `ROLLBACK`. Output was restricted to schema/safety booleans, aggregate counts and pricing settings; no raw customer/order rows, credentials, cluster identifier or delivered values were printed.

| Check | Actual result |
|---|---|
| Database identity | Expected `tindiovault_staging`, PostgreSQL major 16; read-only transaction confirmed; cluster identifier present and suppressed |
| Migration history | Five applied migrations, first five expected names present, tracked checksums match, zero unresolved migrations |
| Pending migration | `0006_admin_reliability` is not applied |
| P08 schema objects | AdminSession table, epoch/revision columns, three session indexes and two triggers absent, consistent with migration history |
| Business settings | Present; both database live switches off |
| Product/payment history | Zero non-mock products, real payment records, real duplicate reviews or non-mock supplier references |
| Retained customer data | One customer, one cart line, zero orders and zero encrypted deliveries |
| Pilot budget | Zero grant records |
| Pricing | Payout assumption 0.013 USD/XTR, USD FX 1, percentage markup 35, fixed markup 0, minimum-margin setting 12 |

Executing the existing pricing engine with these actual hosted settings and the observed supplier price of USD 0.75 returned **78 XTR**, estimated gross USD 1.014, estimated profit USD 0.264 and margin 26.04%. This verifies the proposed calculation, not Telegram settlement or the supplier's actual purchase debit. Zero encrypted deliveries means the hosted data cannot itself prove delivery-key recovery.

At the time of this read-only retry, the application patch remained unapplied and the next separate review covered the recoverable backup and transactional migration procedure, followed by the mock rollout. The owner later approved and completed that sequence as recorded in the execution evidence above. The read-only result itself did not authorize those writes or a real sale.

## Migration and activation remain separate decisions

The only new tracked migration relative to the recorded P07 application is `0006_admin_reliability`: adds session epoch/revision columns, the hashed AdminSession table, two indexes and two triggers. It does not seed products or reset existing rows. The SQL file has no explicit transaction wrapper. The [transactional execution review](P08_TRANSACTIONAL_MIGRATION_REVIEW.md) records the guarded wrapper around the unchanged SQL, disposable rollback/retained-data tests and supported Prisma history recovery. The subsequent owner-approved hosted execution now verifies S01 for this migration; six checksummed migrations and retained-data comparisons passed. Do not edit an already-applied migration or rely on a partial migration being harmless.

That separately approved execution included a verified recoverable backup, writer maintenance, the guarded migration and final exact source pin. Original delivery keys and webhook configuration were preserved. Existing P08 operational/recovery blockers beyond this executed scope remain open.

Live pilot activation is a later atomic configuration/settings review: switch from hosted mock mode to the separate owner pilot, privately provision the working supplier connection, verify contract/catalog evidence and a complete HTTP sync, approve only the selected product, confirm 78 XTR and the local USD 0.75 preflight threshold, and verify Worker readiness. Enable environment and database payment/purchase gates only after that exact review. The supplier's API offers no atomic maximum-debit parameter. No paid-plan upgrade, public admin, all-product activation or master merge is included.
