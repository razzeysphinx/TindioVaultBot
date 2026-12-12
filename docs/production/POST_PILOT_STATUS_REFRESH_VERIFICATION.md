# Post-pilot payment and delivery status refresh

Date: 2026-12-12, Asia/Shanghai. Baseline: `d68a80f`, branch `production/08-reliability-recovery`.

## Problem and correction

The owner's real 78-Star sale completed, but the Mini App checked payment only once after Telegram closed the invoice. If the payment webhook arrived later, the local payment hold and pending notice remained. The separate order list also retained its intermediate fulfillment snapshot until manually refreshed. A successful manual list refresh did not reconcile the stale payment notice. The bot, database and authenticated status API correctly recorded fulfillment; no payment or supplier order should be repeated to resolve this presentation problem.

The Mini App now performs bounded authenticated GET refreshes for its held/approved checkout and for paid orders still preparing or processing delivery on the Orders tab. Each active observation scope allows at most 40 refresh cycles, with a three-second delay after each completed check and a ten-second cancellation deadline for its status/list read. A payment cycle can also refresh bootstrap and the order list; this is not a cap of 40 total HTTP requests. It serializes checks, coalesces focus/visibility events, pauses while hidden and aborts work on cleanup. Final delivery removes the processing scope; manual recovery remains available after exhaustion. These reads use the existing store endpoints, not supplier or Telegram ledger endpoints.

Background list updates retain existing order cards and inputs instead of replacing them with loading skeletons. Transient read failures retain the confirmed list. A confirmed paid order from a manual refresh clears the local payment hold and replaces the obsolete notice even when the individual payment-status read failed. The authenticated order list exposes its existing `requiresManualReview` boolean so this reconciliation preserves review notices. Telegram's native `paid` callback remains insufficient payment evidence.

No schema, dependency, supplier contract, financial state machine, transaction default, credential, webhook or paid hosting plan changed during this status-refresh correction. The completed live pilot stays closed; its permanent one-sale grant and order history remain intact. The owner subsequently authorized deployment: both services first ran this correction at `906fc77`, and it is retained in the later [public storefront release](PUBLIC_STOREFRONT_RELEASE_2026-12-12.md). No additional live purchase was needed.

## Regression evidence

Before implementation, four browser regressions failed at the expected assertions: late payment confirmation at 390/1280px, stale notice after a successful manual order refresh, and absent automatic refresh of an existing processing order. The existing seven checkout tests remain present. A subsequent focused run passed all 11 then-current checkout tests. A fifth browser regression additionally verifies the manual-review notice; six scheduler unit tests exercise the read cap, serialization, visibility pause/resume, failure recovery, timeout and cleanup.

New browser assertions also verify one checkout POST, no success inferred from a native invoice callback, transition to Delivered and Reveal Key / Delivery, preservation of the search input DOM node and keyboard focus, no horizontal overflow, retention of the list on background failure and stopping refresh after delivery. All network payment/supplier effects in these regressions are synthetic or mocked; they are distinct from the separately documented successful live pilot.

## Verification after final application edit

| Check | Actual local result |
|---|---|
| `pnpm lint` | Passed |
| `pnpm typecheck` | Passed |
| `pnpm test` | 116 passed, zero skipped: 94 ordinary/embedded and 22 real local PostgreSQL/Redis tests |
| `pnpm build` | Passed for database, core, Worker, Bot and Web |
| Backup guards | 13 passed, zero skipped |
| Transactional migration regression drill | 3 passed, zero skipped; fresh disposable localhost PostgreSQL 16 database created and removed; no hosted migration |
| Railway configuration guard | `RAILWAY_SERVICE_CONFIG_OK` |
| `pnpm audit --audit-level high` | No known vulnerabilities |
| `pnpm test:e2e` | 88 passed, zero skipped; full run completed in 5.4 minutes |

The complete local count is **220 passed, zero skipped** (209 existing plus six unit and five browser regressions). No tests were removed. The four GitHub Actions jobs (`verify`, `postgres-redis-worker`, `dependency-audit`, `staging-container-smoke`) must also pass on the pushed implementation commit; their results are attached to that commit in the [branch workflow runs](https://github.com/razzeysphinx/TindioVaultBot/actions?query=branch%3Aproduction%2F08-reliability-recovery). The local checks do not substitute for CI container/recovery evidence.

## Remaining launch work

The owner privately tried the delivered product and reported **Yes, it works**; this is owner-reported usability evidence for one unit. Deployment and broader catalog/public browsing were subsequently authorized and executed in the public storefront release; checkout remains closed pending funding. A physical-device check of delayed confirmation/delivery remains separate from the mocked browser regression and live read-only viewport checks. The supplier's observed cold-cache 304 restart delay and commercial settlement/payout verification remain separate limits. No additional payment is needed to reproduce this UI defect locally.
