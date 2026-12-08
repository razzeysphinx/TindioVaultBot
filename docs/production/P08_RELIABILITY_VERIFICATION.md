# P08 Reliability and Recovery Engineering Verification — 2026-12-08

**Disposition:** P08 engineering Gate A passed on `production/08-reliability-recovery` at application commit `fde2468c06c4c22ea01367146909834553704a75`. Private hosted migration, deployment, scheduled backups, external alert delivery, and commercial launch were **NOT_RUN / NOT_AUTHORIZED**. The P07 private mock staging deployment remains on its previously verified application commit `d4895954a86461de19558658867241e5e2ff6398`.

## Baseline, package, and audit

- Exact P07 baseline: `fdf54c7fcd2bb8cdbd7489351b4152e9a18f8d64`; local and remote P07 heads matched before branching. The checkout was clean. The P08 ZIP was extracted outside the repository, and all 30 listed source checksums matched `SHA256SUMS.txt`. `apply-p08.mjs` previewed 46 changes without writing, then applied them on the dedicated P08 branch.
- The supplied audit script read **223 tracked files**, all text, with **0 unreadable**, inventoried **39 API routes**, and flagged **28 files** for review. Its report was kept outside the repository and contained paths, hashes, route-guard heuristics, and flags, not raw file values. Follow-up review covered flagged credential-shaped fixtures/placeholders, the admin pagination/aggregate routes, forwarded-header trust, raw SQL test/initializer sites, all route guard classifications, auth and limiter call sites, Prisma settings/operator transactions, CI/Docker, Worker jobs, and financial/supplier state paths. The heuristic flags are review leads, not vulnerability findings. No private credential file or original supplier credential document was read.
- The authored pack was adapted for the existing repository: the P05 supplier test now issues a database-backed P08 session and exercises the new limiter; the old release test now expects role-change revocation; cart edit focus waits for mutation completion. CI's default PostgreSQL client 18 could not restore to the PG16 service, and the runner had no `postgresql-client-16` package. The final disposable drill uses PG16 `pg_dump` and `pg_restore` from the existing `postgres:16` image. No lockfile or dependency version changed.

## Source and safety changes

Migration `0006_admin_reliability` adds only `AdminSession`, `AdminUser.sessionEpoch`, `BusinessSetting.revision`, indexes, and epoch/revision triggers. Admin HTTP auth now uses hashed opaque sessions with database revocation and current role/epoch checks. Exact configured Origin and Fetch Metadata protect admin mutations; hosted admin routes remain 404. Shared Redis rate limits fail closed on outage and do not trust forwarded IP headers. Settings writes use a revision check and transactional audit; SUPER_ADMIN changes serialize on PostgreSQL locks. Public health is minimal; detailed health requires a current authorized admin session. Worker readiness/heartbeat and private health counters, hosted supplier-webhook denial, delivery/refund limits, and sanitized production Prisma logging were added. Live payments, supplier purchases, Telegram ledger reads, and public admin access remain disabled.

Encrypted backup, mirror, freshness, restore, key-verification, and private monitor scripts were added with mock-only guards. Example timer/service files are **not installed**. The original `DELIVERY_ENCRYPTION_KEY` remains a separate owner custody requirement; no real key was read or rotated. The [P08 runbook](P08_RUNBOOK.md) defines later owner-operated gates.

## Verification on the pushed code commit

[GitHub Actions run 48003906878](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48003906878) finished **success** at `fde2468` with all four jobs green:

| Job | Verified result |
|---|---|
| `verify` | Frozen install, package build, lint, typecheck, production build, **72/72 ordinary Vitest** and **83/83 Playwright** tests |
| `postgres-redis-worker` | Migration 0006 on disposable PG16, **21/21 real PostgreSQL/Redis** tests, **4/4 backup guard** tests, and `P08_ENCRYPTED_BACKUP_RESTORE_DRILL_OK` |
| `dependency-audit` | Passed; local `pnpm audit --audit-level high` reported no known vulnerabilities |
| `staging-container-smoke` | Passed its disposable production-image, failed-init, mock-safety, and invite-only hosted-access checks |

**Total: 180 passing automated tests** (72 + 21 + 83 + 4), including all **159 P07 baseline tests**; no existing tests were removed. P08 additions cover session revocation, CSRF origin, settings collision and terms revision, two-client Redis admission, Redis outage, concurrent SUPER_ADMIN demotion, stale/recovered Worker heartbeat, encrypted archive guards, and cart/financial regressions. Local Windows checks passed frozen install, package build, lint, typecheck, ordinary Vitest 72/72, production build, backup guards 4/4, script syntax, Railway configuration guard, and dependency audit. The Windows Playwright webserver did not exit cleanly after the focused/full local runs; the complete Linux CI browser run is the authoritative 83/83 result. No local Docker, age, or PostgreSQL client was available; the required actual database drill ran in CI.

## Disposable migration and encrypted recovery evidence

- CI applied `0006_admin_reliability` successfully to the required disposable PG16/Redis job database and separately to `tindiovault_p08_fixture_ci`. The embedded PGlite ordinary suite also applied all migrations. Neither Railway nor an existing hosted database was contacted or migrated.
- CI used `pg_dump` and `pg_restore` **16.16** from the PG16 service image, a fresh age identity, and a synthetic mock fixture. It produced one encrypted archive (74,938 bytes) with no plaintext dump file. The ciphertext scan found neither the synthetic delivery marker nor the fixture encryption key. The isolated restore reported **1 user, 1 order, 1 payment, 0 refunds, 1 encrypted delivery, 1 terms revision, 1 acceptance, 1 support ticket, 1 audit log, and 6 applied migrations**. Source/restore counts matched across 12 checked tables. Authenticated delivery decryption verified **1 record** with the original fixture key.
- The drill rejected a corrupted archive checksum, modified ciphertext even after its manifest hash was recomputed, a wrong age identity, a wrong delivery key, and reuse of the nonempty restore target. Safe log markers: `P08_BACKUP_PLAINTEXT_SCAN_OK`, `P08_RESTORE_DB_VALID`, `P08_DELIVERY_KEY_VERIFIED`, `P08_CORRUPTED_ARCHIVE_REJECTED`, `P08_AGE_AUTHENTICATION_REJECTED_TAMPER`, `P08_WRONG_AGE_IDENTITY_REJECTED`, `P08_WRONG_DELIVERY_KEY_REJECTED`, and `P08_ENCRYPTED_BACKUP_RESTORE_DRILL_OK`.
- CI timestamps place fixture creation at 06:39:31.504 UTC, restore validation at 06:39:32.538 UTC, key validation at 06:39:32.744 UTC, and final negative-proof marker at 06:39:34.474 UTC: about **2.97 seconds** for this tiny synthetic drill from fixture creation through negative checks. This does not measure hosted recovery time or data loss. The restored database was never connected to an application or used to replay a queue.

## Remaining owner and launch blockers

1. **Hosted Gate B/C not run:** owner approval, verified private backup and isolated restore, original delivery-key custody, maintenance and recovery plan, then a separately authorized migration/deployment. Do not run 0006 on the existing hosted database from this branch task.
2. **Operational readiness:** install and prove an owner-approved independent backup schedule and mirror failure domain; test external alert delivery and recovery; measure hosted RPO/RTO. P07 Worker source/deployment SHA and restart-policy evidence still require owner review. Current one-replica private scope remains; Redis lease fencing is not proven for multi-replica live processing.
3. **Security and release controls:** as checked through GitHub's branch-protection API on 2026-12-08, `master` returned **“Branch not protected” (HTTP 404)**. The owner must configure required checks/PR protection. Private ingress controls and a performance/pagination benchmark remain launch gates before public admin or scale.
4. **Prior gates:** P07 separate Android/iOS versioned device evidence and deferred recovery/theme checks, P05 written Stock Lara guarantees and credential re-rotation, and P09 legal review and explicit commercial authorization remain open. No real invoice, supplier purchase, refund, Telegram ledger read, or fulfillment was exercised by P08.

No Railway redeployment, hosted database access, credential or webhook change, paid-plan upgrade, supplier API expansion, master merge, or live-gate enablement occurred during this engineering verification.
