# Public sales activation — 2026-12-12

## Authorization and scope

After explaining the separate customer Stars payment and supplier-wallet cost, per-order funding checks, and behavior when funding is insufficient, the owner explicitly instructed: **“then enable everything !”** This authorizes public Stars checkout and the existing verified supplier fulfillment flow. It supersedes the earlier hold pending a new top-up confirmation. No top-up was performed or assumed; the existing positive supplier balance was verified. Public admin access, Telegram ledger reads, undocumented supplier webhooks, extra suppliers and financial safety bypasses were not enabled.

The application source is unchanged: `6138ae3fcb36d0d5dbf669ff72281eaa2fafa393`, with 255 passing automated tests, lint, typecheck, production build and all four CI jobs previously verified. [Source CI](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48969639274) and [preceding documentation CI](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48970755151) both passed all four jobs. See [MVP automation verification](MVP_AUTOMATION_NOTIFICATIONS_2026-12-12.md) for the detailed source-test and notification evidence.

## Activation procedure and actual evidence

Only `ENABLE_LIVE_PAYMENTS` and `ENABLE_LIVE_SUPPLIER_PURCHASES` changed in the Web and Worker runtime configuration. A fingerprint comparison of every unrelated configured value confirmed preservation, including credentials and webhook settings. Repository defaults, example files, CI and seeds remain live-off.

The database switches stayed false while both services restarted at the exact tested source:

- Web: `4f64af24-8a22-471d-be80-9fabdb87ea9d`.
- Worker: `20101441-bdbb-4ee0-8dcf-e922814e8227`.

The known cold-start supplier behavior was observed again: HTTP 304 without an in-memory verified catalog snapshot. The initial standalone sync verifier and the restarted Worker correctly rejected that response. The database sales gate stayed closed. A queued refresh on the persistent Worker subsequently obtained a valid snapshot; no database-derived cache, forced ETag, guessed endpoint or financial retry was used. Readiness recovered before activation. This remains a provider/startup reliability limitation: future restarts can temporarily pause sales until a complete verified refresh succeeds.

At **20:51:48 Asia/Shanghai**, staged checks confirmed environment gates enabled on both services, database gates still disabled, a fresh successful HTTP catalog/balance sync, healthy Worker heartbeat, healthy private operational checks, zero outstanding financial commitments and Internet admin routes returning 404.

At **20:52:20**, the existing settings row was updated in an audited transaction under the existing private SUPER_ADMIN operator and the owner's explicit authorization. A prior dry run proved rollback, preserved revision 5 and left both database switches false. The committed transaction enabled only the two financial switches, advanced the settings revision to **6**, preserved pricing/FX/terms and passed the core `isLivePaymentsEnabled()` check inside the transaction. No schema change or migration occurred.

Independent readback at **20:53:04** confirmed:

- Both environment gates and both database gates were true; core live checkout readiness and authenticated Mini App `livePaymentsEnabled` were true.
- 63 reviewed real products were published, with 56 in stock at that snapshot. Availability remains dynamic.
- Supplier balance was positive, sync and heartbeat were fresh, private operational health was healthy and no financial commitment required review.
- No development payment simulation; public admin routes remained 404; Telegram ledger reads remained off.
- One existing payment, one supplier attempt and one permanent pilot grant remained recorded. The agent created no invoice or new purchase and processed no refund or withdrawal.

Read-only production browser checks at **20:54:11**, using the existing owner account at 390px and 1280px, confirmed populated catalog/support screens, enabled **Buy with Stars** controls, zero horizontal overflow and **zero API mutations**. The payment button was inspected, not clicked. No fake customer or Telegram update was created.

PostgreSQL and Redis were not redeployed; their deployments remain `249dcfdc-1334-4cb3-9979-578355aa9277` and `5399c30a-8683-45cf-87ed-043b3ff99dce`. Both application services remain pinned to the source SHA, so this documentation update does not trigger another application deployment.

## Active operating rules

Published products can be browsed and live sales are enabled. A listing is not prepaid supplier inventory or a promise that every product is currently affordable. Payment approval still checks the latest balance and serialized outstanding commitments; insufficient funding or stock rejects approval before a charge. Customers need a Telegram username and explicit current terms acceptance. Initial live orders remain one product and one unit.

Verified customer payment and the durable fulfillment outbox precede any supplier purchase. Idempotency, stock/currency/profitability controls, private encrypted delivery and source/resale restrictions remain enforced. Ambiguous purchases/refunds require reconciliation or owner review; no blind financial retry is allowed. Supplier price/stock changes or external wallet spending after approval can still require exception handling.

No new end-to-end purchase was made for this activation. The original owner-paid Claude order and confirmed working product remain the live fulfillment proof. Individual usability of every SKU, actual Stars withdrawal/settlement, physical-device popup coverage and independent monitoring through a total infrastructure outage remain unverified. Supplier wallet funding and exceptional support/refund decisions remain owner responsibilities.
