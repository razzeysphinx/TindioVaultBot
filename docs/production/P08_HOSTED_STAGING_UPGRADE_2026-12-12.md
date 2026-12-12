# P08 private staging upgrade — actual execution

**Result: VERIFIED on 2026-12-12.** The owner explicitly approved steps 1–4: recoverable snapshot, migration 0006, private mock Web/Worker rollout and retained-data/access/readiness checks. This approval did not include pilot activation, a real invoice, supplier purchase, refund or Telegram ledger access.

Target: existing `TindioVault-Staging` project `c9574c7f-9afe-4d01-98cb-7d913639f5a0`, environment `8f1f793d-e4f2-480f-a3ac-9f635664b229` (labelled `production`, but private mock staging). PostgreSQL/Redis services, volumes, networking and billing were preserved. No application source, dependency, credential or Telegram webhook configuration changed.

## Recoverable snapshot and rehearsal

Web and Worker were paused for the approved maintenance window. PostgreSQL and Redis remained online; there were no remaining application database sessions before capture. No Telegram updates or Redis queues were cleared.

- Used the existing owner-only recovery identity and matching public recipient. Private key contents were never displayed; no replacement key was generated.
- Created an owner-only encrypted backup outside the repository, streamed directly from a PostgreSQL read-only snapshot through `age v1.4.0`; no plaintext dump file was written.
- Archive: `tindiovault-2026-12-12T02-57-21-077Z-fa78771c-875e-4810-a130-566927f0008f.dump.age`, **143,212 bytes**.
- Ciphertext SHA-256: `155ec3e14b75ec6357a3fdca8f683d0ca94584b0dffdd740ece67d188e185fdf`.
- Verified a second encrypted archive/manifest copy in an owner-only temporary directory on the existing remote Postgres container, outside its database data directory. The primary owner-controlled local archive and existing recovery identity were retained. The remote copy is temporary container storage, not a durable offsite retention or scheduled-backup service.
- Restored the exact archive into a fresh random database on a separate localhost-only PostgreSQL 16.16 cluster. Verified source/restore cluster identities privately; no database URL, cluster identifier, customer identifier or redemption value is included here.
- `P08_SNAPSHOT_EVIDENCE_MATCH` passed. Original history: five finished migrations. Recovered aggregates included one customer, one terms revision, one acceptance, one support ticket, 1,149 audit records, and zero orders, payments, refunds and deliveries. All table counts, financial aggregates and schema constraint/index evidence matched the snapshot manifest. Retained-row comparisons during the following migration rehearsal also passed.
- The restore command completed in **1,366 ms**. This is a database restore measurement, not a commercial end-to-end RTO claim.
- Rehearsed the guarded migration and supported Prisma recording command on that actual restored copy. Its six-migration state was clean; retained customer/cart/product/admin/settings row representations stayed identical apart from the deliberately added columns.

Markers: `P08_BACKUP_CREATED`, `P08_INDEPENDENT_ENCRYPTED_COPY_VERIFIED`, `P08_SNAPSHOT_EVIDENCE_MATCH`, `P08_HOSTED_SNAPSHOT_RESTORE_VERIFIED`.

## Hosted migration

Used a local maintenance runner over a private SSH tunnel, without a public database proxy. Credentials stayed in process memory/child environment; no private credential file or repository `.env` was read by the maintenance helpers. Prisma operated from a temporary schema/migration directory, avoiding automatic repository environment-file loading.

Rechecked the exact source cluster against the manifest, absent writers, mock-only state, original migration hashes and snapshot evidence before any hosted DDL. Executed the [reviewed guarded transaction](P08_TRANSACTIONAL_MIGRATION_REVIEW.md) around the unchanged `0006_admin_reliability` SQL. Verified the complete new columns, defaults, constraints, indexes, functions and triggers against the restored rehearsal before recording it through Prisma `migrate resolve --applied 0006_admin_reliability`.

Actual result: **six finished migrations, all original checksums matching, no unresolved migration, Prisma status up to date, zero AdminSession rows**. The migration checksum remains `b3bbfe6b8d0549c2d7f9ef9abfcee61a3914693002fec785543f4b4865c301de`. Every pre-existing table count and financial aggregate stayed unchanged; retained customer/cart/product/admin/settings row representations also matched. Existing database live switches stayed off. Verified migration sequence elapsed **31,732 ms** including comparisons and history/status checks.

Marker: `P08_HOSTED_MIGRATION_VERIFIED`. S01's hosted transactional execution is now verified for this upgrade. No reset, reseed, `db push`, manual migration-history edit, down migration, database replacement or existing-data deletion occurred.

## Deployment and exact source pin

Applied the reviewed 16-field patch `0dc9db81-fac7-4586-9ef6-5e45b69c3a8e`. Its first rollout selected branch head `76f17e3662a25679331332b52c9f5335473cab77` despite the staged `source.commitSha` value of `4454c704...`. Both commits had green CI, and Git comparison proved their application source, dependencies and Dockerfiles identical; the differences were operations tests/scripts, CI and documentation.

This metadata/config discrepancy was not accepted as proof of an exact pin. Reconnected each existing service using the source-specific operation with the explicit approved commit, after verifying this project has only the intended environment. The final deployment metadata **and runtime `RAILWAY_GIT_COMMIT_SHA` in both services** now match the approved commit exactly:

| Service | Final successful deployment | Actual source | Effective settings |
|---|---|---|---|
| Web | `ae3ed81c-6d24-4f20-a2fa-54d8a02a87cc` | `4454c70480b6f20992759ee54e203b4ae3d4d5ab` | `Dockerfile.web`; `node apps/web/server.js`; no pre-deploy commands; `ON_FAILURE`, 3 retries; `/api/health` |
| Worker | `b0689c65-c506-4ee3-a933-8735c603d2a4` | Same exact commit | `Dockerfile.worker`; `node apps/worker/dist/worker.js`; no pre-deploy commands; `ON_FAILURE`, 3 retries |

Both final deployments are `SUCCESS`, with one running replica per service. Postgres deployment `249dcfdc-1334-4cb3-9979-578355aa9277` and Redis deployment `5399c30a-8683-45cf-87ed-043b3ff99dce` are unchanged. No pending staged/applying changes remain.

The original Web maintenance pause settled at **10:55:40 Asia/Shanghai** and the first healthy upgraded Web deployment succeeded at **11:02:00**. The subsequent exact-pin rollout succeeded at **11:06:55**, with the already healthy service retained during rollout. These observed service timestamps are maintenance evidence, not a broader availability SLA.

## Runtime verification

All checks ran against the final exact source pin:

| Check | Actual result |
|---|---|
| `/api/health`, `/`, `/miniapp` | 200; private pages retain `noindex` |
| `/admin`, `/admin/login`, admin health/overview/session routes | 404 |
| Admin login POST and supplier webhook POST | 404; no admin access or supplier webhook enabled |
| Missing/invalid Telegram initData and dev-ID bypass | 401 |
| Correctly signed outsider session | 403, with no new customer row |
| Existing approved tester session | Bootstrap/cart 200; same customer identity; terms acceptance retained |
| Visible mock catalog | Four products, four categories |
| Retained cart | One line, quantity **15**, matching the restored snapshot; server line totals and total quantity consistent |
| Payment UI/runtime flags | Live payments false; developer payment simulation false; supplier mode mock; no pending checkout |
| Worker | Fresh heartbeat within 120 seconds with `mock`/`bullmq` metadata |
| Worker source and initializer | Approved owner-pilot source file hash matched; `/app/scripts/p06-staging-init.mjs` present |
| Live Web static bundle | Zero matches for the running service's private secret values; only hit count emitted |
| Financial state | Zero orders, payments, supplier attempts and deliveries; both database live switches off |
| Environment gates | Live payments, supplier purchases and Telegram ledger reads false on Web/Worker; mock staging and hosted tester restrictions true |

Marker: `P08_HOSTED_RUNTIME_VERIFIED`. Signed owner-route checks exercised the normal authenticated API; they are not a claim of new physical Android/iOS/desktop device testing. A temporary verifier initially compared JSON object key order when checking the cart; that verifier was corrected to compare product/quantity values, and the final checks passed. No cart or application fix was needed.

The disposable restored database and its dedicated local cluster were removed after verification. The private SSH tunnel was closed. Encrypted archives and their private maintenance receipt were retained outside Git; purchased credentials, database URLs, bot tokens, private keys and customer identifiers were not copied into the repository.

## CI and remaining scope

The pinned application passed all four jobs with 206 tests in [run 48803660634](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48803660634). The later transactional operations proof preserves those tests and passes **209** (88 ordinary/embedded + 22 real PG/Redis + 83 browser + 13 operational guards + 3 migration regressions) and all four jobs at `76f17e3` in [run 48920512356](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48920512356). This execution changed documentation only in tracked source; no new application build or test behavior was introduced.

Approved steps 1–4 are complete. Owner pilot activation and the actual 78-XTR Claude payment/delivery test remain **NOT_ENABLED / NOT_RUN**. They still require their concrete supplier/catalog/product/owner-expiry/settings review. No real supplier call, real invoice, payment, purchase, refund or Telegram ledger request was made in this maintenance work. Public admin, all-product activation, master merge and commercial launch remain outside this approval.

Durable independent backup retention/scheduling, external alert delivery, original delivery-key recovery with nonzero encrypted deliveries, commercial RPO/RTO/reconciliation, and deferred physical device coverage are not closed by this one maintenance snapshot. No paid hosting plan was upgraded.
