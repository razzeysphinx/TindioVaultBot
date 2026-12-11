# Owner-only sale pilot: implementation proposal

Prepared 2026-12-11 on `production/08-reliability-recovery` and subsequently approved by the owner for implementation. This is the design specification; see [implementation verification](OWNER_ONLY_SALE_PILOT_VERIFICATION.md) for actual results. No live mode has been activated. Existing P07 mock restrictions continue to apply. No hosted database was accessed.

## Exact sale

| Field | Proposed pilot value |
|---|---|
| Product | API CLAUDE -10M Token- 1Day |
| Supplier product ID | `ext_6b0980804dc57b73dee1f18b` |
| Buyer | Exactly one owner Telegram ID, configured privately; never printed in reports |
| Quantity and SKU count | One unit, one SKU |
| Proposed selling price | 78 XTR |
| Read-only price evidence | `store_price = 0.75`; `your_price` absent |
| Read-only availability evidence | 62 units; `is_manual = false` |
| Wallet evidence | Authenticated numeric `balance`; sufficient for listed $0.75 cost |
| Real transaction evidence | None: zero purchases and zero Stars charges |

Product and balance evidence came from two authenticated GET requests made with the updated owner-provided local connection. Earlier connection in the supplied documentation returned 401; the updated connection succeeded. Credentials, account identifiers, and delivered codes are excluded from this record. Stock and balance must be rechecked at execution time.

The actual repository function `calculateSellingPriceXtr` returned 78 XTR with supplier USD cost 0.75, FX 1, assumed payout 0.013 USD/XTR, percentage markup 35, fixed markup 0, and minimum margin setting 12. It returned estimated gross USD 1.014, profit USD 0.264, margin 26.04%, and no margin warning. Inputs come from source defaults, not hosted database settings or a verified current Telegram payout. The assumed payout is a merchant estimate, not the customer's Stars acquisition cost. Verify/pin settings before quoting the invoice; do not claim these estimates as realized earnings.

## Why a configuration-only switch is insufficient

`TINDIOVAULT_HOSTED_TEST` requires `TINDIOVAULT_MOCK_STAGING`, rejects every pre-checkout query, and refuses to process unexpected successful payment updates as normal sales. Mock staging rejects real supplier credentials and all live gates. Conversely, `isHostedTester` returns true for everyone when hosted test mode is off, and public admin 404 protection currently depends on hosted test mode. Therefore disabling those flags would remove tester and admin restrictions. Do not weaken the existing P07 mode or flip these flags to execute the pilot without a separate live pilot boundary.

## Proposed implementation boundary

Add a separate explicitly configured, default-off owner pilot mode. Keep P07 hosted mock mode behavior unchanged. Configure exactly one private owner Telegram ID, this supplier product ID, a short UTC expiry, and a maximum customer invoice of 78 XTR. Missing/invalid owner, expired mode, unknown SKU, mock/live mode conflict, or incompatible queue configuration must fail closed.

Enforce owner authentication before user creation in both the Bot and Mini App. Retain signed Telegram initData and private-chat checks. Keep public admin routes and supplier webhooks blocked, and retain noindex in the pilot. Extend every existing defense layer, including middleware, admin page/auth helpers, login/logout routes, public landing handling, and supplier-webhook route; do not rely on middleware alone. The operator uses a private maintenance path for settings and product approval, not public admin enablement.

Centralize pilot checks in `packages/core` so Bot checkout and Mini App checkout cannot bypass them. Recheck owner, product, one-unit quantity, expiry, invoice ceiling, and existing readiness gates at order creation and pre-checkout. Validate incoming successful payments against the previously approved order even if pilot expiry has since passed: persist money received and hold it for review rather than discard payment evidence. Reuse the durable verified-payment/outbox transition. A Telegram `paid` client callback alone remains insufficient proof.

Enforce a durable one-sale budget under the existing customer transaction lock. Before granting another order or pre-checkout approval, inspect paid orders, charge/review records, supplier attempts and unresolved approved invoices associated with the pilot owner. A restart or second tab cannot reset the budget. Fulfillment may act only for the granted paid order. Duplicate payment events retain existing duplicate-charge review behavior. A second supplier attempt remains prohibited after uncertain or in-flight purchase evidence; do not use an in-memory counter or a button disable as the budget. Prove this with actual PostgreSQL concurrency tests before deployment. No new database schema is proposed; if the existing records cannot establish the budget without ambiguity, stop and revise this design before activation.

Recheck current product price, stock, wallet, positive successful HTTP sync, Worker heartbeat, product resale approval and supported delivery before payment approval and fulfillment. Other synced products stay inactive and unauthorized. Product approval requires an honest operator record of the reviewed supplier/product authorization; do not turn every catalog row on or set confirmation flags merely to bypass validation.

The $0.75 value is a pre-purchase observed cost, **not a guaranteed debit cap**. The supplied `/purchase` contract has no server-side maximum-price parameter. Do not invent one or describe the local preflight as atomic. If reported supplier cost exceeds the approved snapshot, preserve the returned delivery and cost evidence and hold for manual review under the existing financial rules. Executing this pilot requires the owner to accept that residual supplier price-change risk or obtain a provider-enforced ceiling first.

## Prepared runtime transition (not applied)

1. Build and test the separate pilot boundary while all default/example/CI live switches stay false. Use mock supplier and Telegram transport in tests, plus disposable PostgreSQL/Redis concurrency proof.
2. Prepare a reviewed Web/Worker deployment diff on a CI-passed commit. Keep database/Redis private, public admin blocked, and the official Telegram webhook configuration unchanged. Correct the previously documented Worker source/restart discrepancy as part of that exact review. Identify the existing migration level before any approved migration; never run initializers or reseed retained data.
3. Privately provision the supplier connection, USD and balance-path settings, durable queue, and owner pilot configuration. Verify an authenticated complete catalog response before claiming catalog completeness. Review the supplier contract evidence before recording its confirmation. Do not publish secrets in an env template or report.
4. Sync the real catalog while customer invoices are still disabled. Approve only this product and inspect server-confirmed selling price/stock. Pin and review the actual payout and markup settings. Verify a recent successful HTTP sync and Worker heartbeat.
5. Only after implementation, CI proof and approval of the exact hosted transition, enable environment and database live switches for the owner pilot. This preparation is not that authorization. P08 hosted recovery/migration gates and P09 commercial approval remain separate unresolved items; no paid hosting upgrade, public launch or master merge is implied.

## Acceptance tests and actual pilot evidence

Required automated regressions: default-off behavior; P07 mock restrictions unchanged; empty/multiple owner IDs and conflicting modes rejected; forged and outsider identities denied before database upsert; public admin/supplier-webhook 404; owner access; wrong SKU/quantity/price/expiry denied; all live readiness gates respected; concurrent checkout/pre-checkout permits at most one granted sale; replay/restart/second tab cannot reset budget; duplicate charge review; post-expiry successful payment durably held; supplier ambiguity creates no new purchase; protected delivery only for the owner after verified fulfillment. Keep all 189 current tests and pass lint, typecheck, build and all four CI jobs.

For the real trial, the owner opens Telegram, reviews current terms and a 78-XTR invoice, and personally confirms payment. Record sanitized evidence of one verified charge, one durable outbox item, one supplier attempt and reference (kept private), actual USD debit, encrypted delivery persistence and owner retrieval. Do not run a second order or an automatic refund to make a failed trial look successful. Any uncertain purchase/charge, mismatched debit, missing reference/delivery or unexpected outsider access pauses the trial for review. Disable new live checkout after the one-sale budget is consumed; preserve reconciliation and payment recording for the existing order.

A real refund is a distinct explicitly approved transaction and may not recover the supplier debit for a delivered product. Test cancellation/no-payment and transport/duplicate failure cases with mocks first; never induce a real supplier timeout to test uncertainty. Passing this one pilot does not authorize the whole catalog or public launch.

## Verification performed during preparation

- Read the existing pricing function, seed/default settings, environment validation, Bot hosted-test middleware, Mini App authentication and checkout routes, public admin restrictions, and fulfillment prerequisites.
- Executed the actual pricing function with the defaults above; result 78 XTR.
- Previously completed in this session: 27/27 focused adapter/Bot tests; all 11 focused browser cases reported `ok`, followed by Windows teardown hang and manual runner termination. This is not a clean local Playwright exit. The current source baseline has a clean four-job Linux CI result at `c0b81d97b73b98e4af605d96e7365ba8449077d0` ([run 48722248462](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48722248462)).
- No application, schema, hosted setting, or live switch was changed during this preparation. This is a design proposal, not an assertion that owner-only real checkout is already available.
