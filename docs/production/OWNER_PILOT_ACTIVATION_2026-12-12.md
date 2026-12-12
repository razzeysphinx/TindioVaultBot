# Owner-only Claude pilot — actual activation

**Current status: the owner-only sale completed, the owner confirmed the product works, and further checkout is disabled.** The dated sections below preserve activation, funding, reopening and closure evidence. The owner explicitly approved the [concrete activation review](OWNER_PILOT_ACTIVATION_REVIEW_2026-12-12.md), including one selected product/unit, at most 78 XTR, a one-hour initial configuration window and the documented limitation that the supplier's current USD 0.75 price is not atomically locked. This is not public commercial launch approval.

## Actual configuration and deployment

Used the existing private staging project/environment, existing sole approved tester and already validated supplier connection. Supplier credentials were provisioned privately through stdin with output suppressed. Readback verified the original bot token, webhook secret, database/Redis URLs and delivery/session keys unchanged. No credential rotation, webhook registration, schema change, default/example/CI live setting change, paid hosting upgrade or master merge occurred.

Both services now run the separate owner-only pilot: mock/hosted-test flags false, owner-pilot true, HTTP supplier, documented-contract/catalog flags true, USD currency and numeric `balance` path, durable BullMQ and webhook bot mode. Public admin and incoming supplier webhooks remain 404; outsiders remain denied before customer creation. Telegram ledger reads remain **false**.

Initially deployed this coherent configuration with both environment and database payment/purchase switches off. The HTTP Worker imported **65 real catalog products**. Every new product began inactive and unauthorized. Through existing core authorization rules and an audited active private operator identity, published only **API CLAUDE -10M Token- 1Day** (`ext_6b0980804dc57b73dee1f18b`) at **78 XTR**; the other **64 real products remain inactive**. The four mock products and retained customer/cart/support/terms data were preserved. The owner's original cart line, quantity 15, was not replaced; the existing product-detail Buy Now path supplies the explicit single-item checkout.

Fresh supplier checks immediately before configuration returned three HTTP 200 responses, catalog/detail price USD 0.75, stock 27 and instant delivery, and a wallet balance covering one unit. Exact wallet balance, API connection, buyer/admin identifiers and secret values are excluded from this report.

Final successful deployments, both actually running approved commit `4454c70480b6f20992759ee54e203b4ae3d4d5ab`:

| Service | Successful deployment | Effective settings |
|---|---|---|
| Web | `b20725d2-6483-4eaa-bcd8-a41880d23dde` | Existing `Dockerfile.web` / `node apps/web/server.js`; no pre-deploy commands; restart on failure |
| Worker | `fcfed074-5d80-4745-b686-bfc139005ca8` | Existing `Dockerfile.worker` / `node apps/worker/dist/worker.js`; no pre-deploy commands; fresh HTTP/BullMQ heartbeat |

Database/Redis services and volumes remain unchanged. The exact source pin is retained so documentation pushes do not deploy a different application revision.

## Final financial gate activation

After both live environment configurations deployed, verified owner bootstrap/cart access, one visible 78-XTR product, fresh real HTTP sync/balance and Worker heartbeat, accepted terms and username, outsider/invalid-session denial, public admin/supplier-webhook 404, unchanged original cart and zero private-secret matches in the live Web static bundle. At this stage the database switches were still off and both services correctly reported checkout unavailable.

Then used the existing revision-checked/audited settings transaction pattern through the private maintenance path. It rechecked zero financial/pilot history, exact owner/product/quantity/price scope, FX 1, supplier readiness and unchanged pricing/terms. First performed the update in a transaction deliberately rolled back; confirmed both flags and the original revision remained unchanged. The actual approved transaction enabled both database live switches, incremented settings revision **0 → 1**, recorded `BUSINESS_SETTINGS_UPDATED` under the existing private operator, preserved pricing/terms and passed core `isLivePaymentsEnabled` before commit. No invoice or supplier purchase was created by this operator action.

- Configuration window generated: **2026-12-12 12:04:45 Asia/Shanghai**.
- Database activation committed: **12:08:44 Asia/Shanghai** (`04:08:44Z`).
- Final active runtime verification: **12:09:29 Asia/Shanghai**.
- Window expires: **13:04:45 Asia/Shanghai** (`05:04:45.078Z`). The preparation/readiness checks consumed part of that hour; this is the actual configured deadline, not a promise of another full hour after handoff.

Both Web and Worker reported `liveReady=true`, exact approved source and private owner mode. Outsider and invalid authentication checks passed; admin and supplier-webhook routes stayed blocked; ledger access stayed disabled. The permanent database one-sale grant remains authoritative: it is not reset by an expiry change or restart. Expiry prevents new checkout; already received money and existing fulfillment/reconciliation evidence must still be preserved and reviewed.

Markers: `OWNER_PILOT_CONFIGURATION_VERIFIED`, `OWNER_PILOT_HOSTED_PREPARATION_VERIFIED`, `OWNER_PILOT_PRIVATE_RUNTIME_VERIFIED`, `OWNER_PILOT_DATABASE_ACTIVATION_VERIFIED`. No application source was modified; temporary maintenance helpers and private receipts remain outside tracked source. Prior application/operations CI evidence remains the 206-test pinned application and subsequent 209-test branch verification; these configuration checks are not counted as new automated regressions.

## Actual device attempt and funding blocker

The owner opened the product and supplied device screenshots showing a Telegram confirmation for the correct **78-Star Claude invoice**, followed by Telegram's insufficient-funds top-up flow. The owner's personal wallet balance and screenshots are intentionally not copied into the repository.

Read-only database observation at **12:14:09 Asia/Shanghai** found one correctly scoped `AWAITING_PAYMENT` order for 78 XTR, with **zero verified payments, zero supplier attempts, zero deliveries and zero permanent sale grants**. No supplier purchase was attempted before payment. This verifies real invoice presentation and pending-order persistence, not a completed charge or delivered product.

The owner then reported `provider account invalid` while purchasing Stars inside Telegram's top-up flow. Research found a closely matching report in [Telegram Desktop issue 31262](https://github.com/telegramdesktop/tdesktop/issues/31262): insufficient-balance third-party bot invoices trigger `PROVIDER_ACCOUNT_INVALID`, while independent top-up and already funded invoice payment are reported to work. That issue was closed as not planned and labelled an API issue, with the maintainer directing server/platform issues to Telegram's bug tracker. This is supporting external evidence, not a proven root cause for this particular account/client.

Telegram's [Stars API documentation](https://core.telegram.org/api/stars#buying-or-gifting-stars) distinguishes invoice-triggered top-ups from independent top-ups through `spend_purpose_peer`. Its [Stars terms](https://telegram.org/tos/stars) document native app purchases and official PremiumBot funding, and its [digital-goods payment documentation](https://core.telegram.org/bots/payments-stars) allows an empty `provider_token`. Repository Web/Bot Stars invoice code already supplies `provider_token=""`; no card-provider credentials were added as a workaround.

Owner guidance: fund Stars separately through Telegram's own supported purchase flow or official PremiumBot, wait for sufficient balance, then return to the existing invoice. Do not claim this workaround succeeded until the owner confirms it. Do not create another purchase, refund, replay or replacement order to conceal a failed or uncertain payment. If an invoice expires, inspect its state and use the existing pending-checkout controls rather than resetting the permanent pilot budget or automatically extending the approved window.

## Not yet proved

The actual successful charge, durable fulfillment outbox, one supplier purchase/reference, final supplier debit, encrypted delivery and owner retrieval remain **NOT_VERIFIED**. The immediate blocker is the owner's Telegram Stars funding attempt; the exact client/payment-processor cause remains unconfirmed. No Telegram ledger was read, no refund was attempted and no code/key was exposed. Public commercial access, all-product activation, regular offsite recovery/alerts and deferred device coverage remain outside this one-sale approval.

## Funded-owner reopening: 14:05 Asia/Shanghai

This section supersedes the funding blocker and expired first window above; those observations remain historical evidence. The owner reported **Stars ready**, authorizing reopening of the same one-sale pilot, rather than approval for additional sales or public access.

Before reopening, paused both database financial switches and expired both old, unpaid and unapproved invoices through the existing abandonment controls. Inspected zero payment transactions, supplier attempts, deliveries, outbox entries and permanent sale grants. Invoice history was retained; the permanent grant was never reset.

Only the pilot expiry changed in the existing service configuration. Both services redeployed the same application pin `4454c70480b6f20992759ee54e203b4ae3d4d5ab`: Web `9a5116d6-343a-4272-bc8a-e0c2c36694ff`, Worker `1bc42068-7f1d-4c14-968f-b7d03b6258ad`. Credentials and database schema were unchanged.

The restarted Worker initially received HTTP 304 without its in-memory catalog snapshot. Sync correctly failed closed and checkout remained disabled. Do not treat that response as a complete catalog or reconstruct a matching cache from database rows. A normal scheduled refresh subsequently obtained a full validated snapshot at **13:59:36**, followed by another successful refresh. No source workaround or cache bypass was deployed. This remains an observed restart reliability limitation to investigate separately.

At **14:05:24**, the revision-checked, audited transaction reopened both database switches after rechecking the unused financial budget, one approved SKU/unit, price **78 XTR**, supplier cost **USD 0.75**, stock **26**, sufficient supplier balance, fresh HTTP sync and Worker heartbeat. Active verification completed at **14:05:56**: both services reported checkout ready; outsider/invalid authentication were denied; public admin and supplier webhook routes remained 404; Web static secret scan found zero matches; ledger reads remained off. The current cart differs from the original historical preparation hash; this reopening made no cart writes and does not claim the original cart is unchanged.

The configured deadline is **2026-12-12 14:16:04 Asia/Shanghai** (`06:16:04.757Z`). Preparation and restart recovery consumed part of the configured 30-minute window. The owner must open a **fresh Buy Now checkout**, rather than pay an expired invoice. At verification there were still **zero charges, zero supplier attempts and zero permanent grants**. Payment, fulfillment and owner retrieval remained unverified at that point. No application code or tests changed; prior automated test evidence is unchanged, and these runtime checks are not additional automated tests.

## Successful paid pilot and closure: 14:08–14:11 Asia/Shanghai

**Current result: the single owner-only live sale completed successfully; further checkout is disabled.** The owner reported payment success and supplied Telegram screenshots showing the 78-Star transfer, payment-verification notification, ready notification, fulfilled order listing and private product reveal. Screenshots and redemption content are not copied into the repository.

Read-only inspection at **14:09:33** verified one correctly scoped **FULFILLED** order with exactly one **VERIFIED** 78-XTR payment and a real Telegram payment-charge identifier, a durable dispatched fulfillment outbox entry, exactly one supplier attempt with a supplier order reference, recorded realized supplier cost **USD 0.75**, encrypted delivery storage, an owner-viewed timestamp and exactly one permanent pilot grant. The two historical unpaid orders remain **EXPIRED** without charges or supplier attempts. No duplicate-payment review exists. Supplier ledger debit and Stars payout/withdrawal were not independently checked; recorded cost is not proof of either settlement.

The Mini App initially displayed a stale payment-pending notice and an intermediate processing status while Telegram already showed delivery. At **14:11:55**, authenticated HTTP order-list and payment-status endpoints both returned **FULFILLED**, payment recorded, delivery present and `paymentPending=false`. The owner's subsequent screenshot independently confirmed the Mini App **Delivered** filter, fulfilled order, 78-XTR total and **Reveal Key / Delivery** button. Automatic client refresh and clearing of the earlier notice remain a UX issue to reproduce and verify. No second payment or refund is required.

At **14:11:07**, closed both database live-payment and live-supplier-purchase switches through the revision-checked, audited settings transaction. Core checkout readiness became **false** and authenticated bootstrap independently confirmed it. The permanent one-sale grant, fulfilled order, delivery access and financial history remain intact. Existing environment switches remain configured for the expiring private pilot, but the database switches now independently block further checkout. No credential change, migration, redeployment, ledger access, refund or additional supplier purchase occurred during closure.

The temporary observation helper's original aggregate completion flag assumed the database contained only one order, so it initially reported false despite a fulfilled paid order and two retained expired invoices. The per-order, financial and HTTP evidence above was checked directly; historical expired orders are not fulfillment failures. Application code and automated tests were unchanged during pilot closure. This verifies one SKU/owner/unit end to end, not public launch readiness, all-product behavior, net supplier debit, payout settlement or deferred device coverage.

The owner subsequently answered **Yes, it works** when asked to try the delivered product privately. Product usability for this delivered unit is therefore **OWNER_REPORTED_VERIFIED**, separate from the independently inspected financial/delivery records and automated regressions. No credential or delivery JSON was requested or copied. The later [status-refresh correction](POST_PILOT_STATUS_REFRESH_VERIFICATION.md) addresses the stale Mini App display without another live purchase.

## Customer payment and supplier funding are separate

The owner also reported a remaining Lara balance of USD 1.25 and asked why personal Stars and the supplier balance both decreased. The owner filled both roles in this pilot: the customer spent 78 Stars at TindioVault, and the store purchased the delivered unit from Lara at the recorded USD 0.75 cost. If the prior supplier balance was USD 2.00, USD 1.25 remaining is consistent with that single purchase; this reported balance is not an independently verified ledger debit. A repeat read-only inspection at **14:28:48** still found exactly one verified payment, one supplier attempt and one permanent grant, with checkout disabled.

Bot revenue is separate from a customer's personal Stars wallet; Stars do not automatically refill Lara's supplier wallet. [Telegram's Stars terms](https://telegram.org/tos/stars) describe the separate bot balance, and the [Bot Developer Terms](https://telegram.org/tos/bot-developers) allow received Stars to remain unavailable for rewards or advertising for up to 21 days. No bot-balance or ledger query, payout, withdrawal, refund or supplier top-up was performed to answer this question. Actual net settlement and profitability remain unverified; configured payout assumptions are not a cash receipt.
