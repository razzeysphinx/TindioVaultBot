# Owner sale pilot engineering verification — 2026-12-11

Implementation baseline: `c0b81d97b73b98e4af605d96e7365ba8449077d0`, branch `production/08-reliability-recovery`. The owner approved the [pilot design](OWNER_ONLY_SALE_PILOT_DESIGN.md) and implementation. The later [private mock staging upgrade](P08_HOSTED_STAGING_UPGRADE_2026-12-12.md) deployed this code and verified migration 0006. Following the [2026-12-12 activation review](OWNER_PILOT_ACTIVATION_REVIEW_2026-12-12.md), the owner explicitly approved the [one-hour owner-only activation](OWNER_PILOT_ACTIVATION_2026-12-12.md). Checkout became ready and the correct invoice was shown, but no successful charge or delivery is yet claimed; the owner reported a Stars top-up error.

**Engineering disposition: PASS.** Final code/test commit `fcee134c0a1da13f4eb6580c85bacec54a0a41af` passed all four jobs in [CI run 48801880406](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48801880406). The initial implementation `b7b3991f9a6f2dc277f0ae16dcaeef3944599fcc` also passed [CI run 48800034760](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48800034760). Final review extended the cart regression to a supplier switching the selected SKU to manual delivery and corrected filter precedence so this is rejected before insertion as well as at checkout. The full 110-case local Vitest suite, lint and production build were rerun successfully after that correction. Code `4454c704...` was subsequently deployed in private mock mode and then, with separate owner approval, configured for the bounded owner-only live pilot recorded above; defaults remain disabled.

## Implemented boundary

The `TINDIOVAULT_OWNER_PILOT` switch defaults false and was explicitly enabled only for the approved runtime window recorded above. It requires exactly one privately configured `PILOT_OWNER_TELEGRAM_ID`, a UTC `PILOT_EXPIRES_AT` no more than 24 hours ahead at startup, HTTP supplier mode, durable BullMQ queue and webhook Bot mode. It rejects mock/hosted-test conflicts and development authentication bypass. An expired configuration may still start so settled payments can be recorded and held for review. The owner's history/support access survives expiry.

The SKU is fixed to `ext_6b0980804dc57b73dee1f18b`, quantity to one, supported delivery to instant, and invoice amount to at most 78 XTR. The proposal is to publish the product at 78 XTR after actual settings review. Other products are filtered from the storefront and rejected by cart/checkout validation. Core checks repeat at pre-checkout, payment verification and fulfillment. Supplier cost above the observed USD 0.75 is rejected before payment approval and becomes an operator-review hold if discovered after payment. No undocumented provider price-cap parameter was added: this remains a local check, not a guarantee of the final debit.

A permanent `OWNER_PILOT_SALE_GRANTED` AuditLog entry binds the database's single pilot budget to the approved order. The customer row lock and PostgreSQL transaction advisory lock serialize grants. Replays of the same query remain idempotent; distinct queries or a second order cannot consume another grant. Expiry, restart or owner setting edits do not erase the reservation. Existing real payment, duplicate-charge or HTTP supplier-attempt history prevents an ungranted pilot from being treated as fresh. Never delete the grant to repeat a sale. After any approved invoice is abandoned or times out, stop and review rather than reset the budget.

Bot and Mini App restrict outsiders before user creation. Bot successful-payment updates still reach core recording after expiry; out-of-scope/late money is held without outbox dispatch. Public admin, auth endpoints, detailed health and supplier webhooks stay blocked; private-store noindex behavior extends to the pilot. Existing P07 mock pre-checkout rejection and all default live switches are preserved. No schema migration or dependency was added.

## Engineering checks

Local results before CI:

- `pnpm lint`, all five workspace type checks, package builds and full production build passed.
- Final `pnpm test`: **110/110**, no skips (88 ordinary/embedded cases plus 22 real PostgreSQL/Redis cases). All 72 ordinary and 21 real PostgreSQL/Redis baseline cases are retained. The real concurrency fixture uses a newly created, uniquely named disposable local PostgreSQL database and applies all tracked migrations; it disconnects and removes only that fixture database afterward.
- The Railway configuration guard returned `RAILWAY_SERVICE_CONFIG_OK`; `git diff --check` passed.
- Backup guard scripts passed locally. Running both guard entry files executes imported snapshot cases twice (22 executions); use the existing CI entry's 13 unique guard cases in the combined test total.
- Full local Playwright run reported `ok` for all **83** cases, then hung during the known Windows webserver teardown. The runner was interrupted and the localhost server was confirmed stopped. This is not a clean local browser-run exit; Linux CI must supply that gate before declaring engineering verification complete.

New tests cover configuration, owner access, forged/signed outsider Mini App requests, Bot outsiders and pre-checkout denial, private HTTP route restrictions, product/price/quantity/expiry checks, durable grant/replay, post-expiry and ungranted payment review, duplicate charge handling, private delivery, and uncertain supplier outcomes without another purchase. A real PG16 CI case uses independent Prisma clients to race different orders for the one grant.

### Final CI evidence

| Job | Actual result |
|---|---|
| `verify` | Passed lint, typecheck, production build, **88/88** ordinary/embedded Vitest cases and **83/83** Playwright cases with a clean Linux exit |
| `postgres-redis-worker` | **22/22** real PG16/Redis7 cases, including the independent-client pilot grant race; **13/13** backup guards; encrypted restore, P07 snapshot and age v1.4.0 compatibility drills passed |
| `dependency-audit` | Passed |
| `staging-container-smoke` | Passed existing production-container, failed-init and hosted-access checks |

Combined automated total: **206 passed** (88 + 22 + 83 + 13), retaining all **189 baseline tests** and adding **17** pilot regressions. CI recovery markers include `P08_ENCRYPTED_BACKUP_RESTORE_DRILL_OK`, `P08_P07_SCHEMA_RECOVERY_OK`, and `P08_AGE_V14_PQ_RESTORE_OK`. Disposable CI migrations and drills are not evidence of hosted migration or recovery. The earlier Windows teardown issue remains a local runner limitation, not a clean local browser exit; Linux CI supplied the clean browser gate.

## Activation procedure and remaining sale evidence

1. The owner ID and approved expiry were privately configured for the 2026-12-12 window. The original Telegram bot/webhook was retained. Defaults remain off; no permanent or public activation is implied.
2. The separately approved [2026-12-12 private staging upgrade](P08_HOSTED_STAGING_UPGRADE_2026-12-12.md) now verifies the hosted snapshot/restore, migration 0006 and exact Web/Worker source `4454c704...`, Dockerfiles, startup and restart settings. Database/Redis services and volumes were preserved. This completed mock rollout does not authorize pilot activation or close broader recovery/launch gates; recheck service state immediately before a future activation.
3. The approved activation verified the real HTTP sync of 65 products, actual pricing/readiness, and published only the selected 78-XTR Claude product. The other 64 real products remain inactive. Documented guarantees and remaining unverified behavior remain distinguished in the contract matrix.
4. The existing connection and private pilot configuration were provisioned with transactions off, then both environment and database gates were enabled after explicit owner approval and staged readiness checks. Public admin, supplier webhooks and outsiders stayed blocked; ledger reads remain off. See the activation report for the exact deadline.
5. The owner personally confirms one Stars invoice. Record the actual charge, durable outbox, single supplier attempt, actual debit, encrypted delivery and owner-only retrieval using sanitized evidence. No real charge, supplier purchase, refund, ledger read or delivered credential was exercised during engineering tests.

Residual limitations: the supplier contract has no atomic debit ceiling; payout and customer Stars acquisition cost differ; authorization/product terms are operator evidence, not inferred from a successful API read; external provider behavior requires the real pilot; the one-sale budget is permanent only while its database/audit history is retained. A real refund is a separate approved operation and does not imply recovery of upstream product cost. This does not authorize a public storefront, all-product activation, paid plan upgrade or master merge.
