# MVP automation and Mini App notifications — 2026-12-12

The owner authorized completing non-funding MVP work, including deployment, while leaving supplier funding and payment activation for last. The latest instruction requires Mini App notifications to float, dismiss and swipe without disrupting the app. This release follows the [verified public storefront release](PUBLIC_STOREFRONT_RELEASE_2026-12-12.md); that report remains the historical record for `933eeca`.

## Changes

Action success/error notices, payment updates, refresh failures and quantity validation use floating, safe-area-aware popups. Customers can swipe either way, use the close button or press Escape while focused in a notice. Success messages expire after seven seconds, paused during focus, hover or swipe; errors and payment information wait for dismissal. Notices do not autofocus or occupy document flow. Cart quantity successes remain silent. Loading states, order status and checkout restrictions remain part of their screens.

Dismissing a payment notice changes only its presentation. It neither releases the checkout hold nor creates another payment. A separate status action remains available. Server-confirmed quantities/totals, existing refresh invalidation, keyboard quantity editing and all transaction guards are retained.

Support ticket creation and operator replies now record durable notification intents in the same existing database transaction. A Worker sweep dispatches them every 15 seconds to a separate Redis queue. Jobs use deterministic IDs, six attempts with exponential backoff, positive Telegram acknowledgement checks and durable sent receipts. The queue contains references, not credentials or customer message bodies. Support responses remain in the Mini App even when Telegram delivery fails. Customer replies go only to the ticket's recorded owner; operator alerts go only to the current private allowlist, with protected content.

Operator alerts are persisted, redacted and deduplicated (15 minutes for warnings/urgent alerts, one hour for information). Worker health monitoring now notifies the operator about stale/failed operations, pending refund reviews and exhausted notification jobs. The latest failed supplier sync is reported rather than hidden behind an older success. `/status` and `/reviews` provide private, read-only operational summaries alongside `/tickets`, `/ticket`, `/ticketreply` and `/ticketclose`. Public admin access remains disabled.

No schema change, hosted migration, credential change, webhook change, financial activation, paid service upgrade or master merge is part of this release. Supplier purchase jobs still have one attempt. Notification retries never resubmit purchases, payments or refunds.

## Verification

All 236 existing tests are retained. New coverage includes viewport-specific popups, keyboard/swipe dismissal, stable layout/focus/scroll, success expiry, persistent errors, retained payment recovery, durable support intents, transport failure/redaction, recipient scope, sync failure visibility, private operational commands and real PostgreSQL/Redis retry/concurrent-dispatch behavior.

Local total: **255 passed, zero skipped**, preserving the previous 236 tests and adding 19 regressions. Vitest **145/145** passed (121 ordinary/embedded and 24 real PostgreSQL/Redis); Playwright **94/94** passed in 4.6 minutes; backup safety **13/13**, transactional disposable migration regressions **3/3**. Lint/typecheck, the complete production build and the Railway configuration guard passed; dependency audit reported no known vulnerabilities. CI and deployed evidence will be recorded after execution.

The focused browser run caught header controls covered by a floating payment notice. Existing refresh regressions now dismiss that notice before using Refresh, retaining their original payment/hold assertions. No test or assertion was removed. The first real Redis regression also distinguished its own notification from unrelated scheduled fixture alerts; the corrected complete Redis suite passed 24/24.

## Operating limits

Routine catalog polling, stock/pricing checks, payment verification, fulfillment outbox dispatch, safe supplier reconciliation, delivery notifications and reports remain automated. Support decisions, refund approval and ambiguous financial operations require the owner; they must not be guessed or blindly retried.

Notification transport is at least once: an interruption after Telegram accepts a message but before its receipt commits can produce a duplicate message. It cannot create another financial transaction. Exhausted jobs remain available for operator review. An in-process monitor cannot alert through a total Worker/Redis/database outage; an independent availability monitor is not established by this change.

No new live payment, purchase, refund or withdrawal is authorized by this verification. The original owner-paid Claude order and privately confirmed usable delivery remain the only real purchase proof; they do not verify every catalog product, Stars settlement/withdrawal, or physical-device popup behavior. Supplier funding confirmation and fresh balance/readiness checks are still required before opening payments.
