# Public storefront preparation — 2026-12-12

Branch: `production/08-reliability-recovery`. Engineering baseline: `906fc77b7a9f2c65e1bbdc2345930a6cc4425cdc`.

## Authorization and current boundary

After the successful owner sale, the owner explicitly requested deployment and preparation of the full catalog through launch. They chose built-in bot/Mini App support tickets and said they would fund Lara before payments open. Their latest funding answer is **Not funded yet**. Public browsing and catalog preparation are authorized; financial activation remains held for their funding confirmation and fresh operational verification. Do not treat supplier stock as prepaid merchant inventory or bot Stars revenue as supplier wallet funds.

The previous status-refresh release deployed successfully with checkout disabled: Web `06ef16a4-63f6-4cab-bcab-49303b436e2d`, Worker `0bd7a9be-fcc8-4567-b140-682c2e47c762`, both pinned to `906fc77`. The fulfilled pilot order, one verified payment, one supplier attempt and permanent one-sale grant remain intact. No second live purchase or refund was performed.

## Actual catalog preparation

Fresh hosted read at **18:07:57 Asia/Shanghai** found 65 retained HTTP products, 64 current products and one authorized/published pilot SKU. A verified successful HTTP sync and fresh Worker heartbeat were present; database payments and supplier purchases were both disabled. Of the 64 current products, one is explicitly labelled **Test API** and is excluded from commercial publication. The remaining **63** have known delivery modes, positive USD costs/customer Stars prices and estimated margins meeting the existing 12% minimum under the configured 0.013 USD/XTR payout assumption. This estimate is not a settlement guarantee.

At **18:08:14**, one audited transaction under the existing active private SUPER_ADMIN operator approved/published those 63 reviewed products, left all other real products disabled, changed the brand to **TindioVault**, and set support to **In-app Support (/support /paysupport)**. There were **56 in-stock eligible products** at that instant; inventory changes over time. One reviewed product declares manual delivery; the others declare instant delivery. Out-of-stock listings remain subject to the existing availability checks. New/unreviewed supplier rows still default inactive and unauthorized.

The transaction preserved both database financial switches off, the existing terms/pricing settings, retained mock data and the permanent pilot grant. The old owner-only runtime filter still restricts storefront access until the public release configuration is deployed. The original maintenance connection failed without confirmation; subsequent readback found one published SKU before the successful transaction. No partial publication or payment was assumed from that failed attempt.

## Launch corrections

`DISABLE_PUBLIC_ADMIN=true` independently blocks admin pages, auth handlers, session resolution and admin APIs. Disabling pilot mode can therefore admit ordinary customers without exposing Internet admin access. Production public live-payment configuration is rejected without this protection. Developer/example defaults keep all financial gates off; normal local admin tests remain supported. Incoming HTTP supplier webhooks remain disabled and Telegram ledger access remains off.

Before approving a new Telegram payment, the existing settings row is locked to serialize supplier capacity across customer transactions. The current successful/fresh HTTP balance is checked against this order and outstanding commitments, using decimal arithmetic and the greater of invoice, current supplier and recorded realized costs. The same committed orders reserve finite stock units. Approval and the durable reservation timestamp are persisted in the same transaction. Same-query approval replay remains idempotent; an insufficient reservation returns a generic unavailable message without exposing wallet data.

Approved unpaid invoices, uncertain purchases and manual/unresolved orders retain their reservation across expiry and newer syncs. A fulfilled debit stays reserved until a later balance snapshot can incorporate it. Capacity locking happens before the terms shared lock; the first real concurrency regression caught a SHARE-to-UPDATE upgrade deadlock, which was corrected and retested. These are local capacity checks, not atomic supplier price/debit limits. External supplier-wallet spending, supplier-side stock races and price changes can still require safe review; no undocumented provider parameter or retry was added.

Built-in support can be operated without a public admin dashboard. Only the allowlisted operator in a private bot chat can use:

- `/tickets` — oldest ten open/in-progress tickets.
- `/ticket SUP-XXXXXX` — inspect recent messages.
- `/ticketreply SUP-XXXXXX Your response` — persist a response and notify the customer privately.
- `/ticketclose SUP-XXXXXX` — mark the support ticket resolved; this is not a refund or order-state override.

Private support messages use protected content. Responses remain in the Mini App if a Telegram notification fails. Customer/group attempts to use these commands are rejected. Runtime operator IDs stay private; no real customer message was sent during the mocked tests.

## Engineering verification

All existing 220 tests are retained. Added: five admin-boundary tests, eight embedded PostgreSQL payment-capacity regressions, one real PostgreSQL concurrency regression and two bot support regressions. Actual local total: **236 passed, zero skipped** = 109 ordinary/embedded Vitest + 23 real PostgreSQL/Redis + 88 Playwright + 13 backup guards + 3 transactional migration regressions.

- Lint, production build and typecheck passed. The initial Web typecheck used stale compiled core declarations; rebuilding workspace packages resolved the missing-export errors.
- `pnpm test`: **132 passed**, zero skipped, including all 23 real local PostgreSQL/Redis cases.
- Operational checks: **13 + 3 passed**, zero skipped, using disposable localhost data; Railway configuration guard passed.
- Dependency audit: **no known vulnerabilities**. One automatic review timed out before execution; its permitted retry ran successfully.
- First browser run: 87 passed and one admin-login initialization timeout. Inputs remained read-only while waiting for client initialization. No test was removed, no timeout raised and no assertion weakened. A subsequent complete run passed **88/88 in 5.1 minutes**, with its local result retained outside tracked source. The interrupted earlier session was not counted as a pass.

## Rollout and remaining activation

After all four CI jobs pass, pin both services to the verified release commit. Configure public customer mode with `TINDIOVAULT_OWNER_PILOT=false`, existing hosted/mock modes false, `DISABLE_PUBLIC_ADMIN=true`, built-in support branding and the existing owner as private support operator. Keep **both environment and database** payment/purchase switches false. Preserve credentials, Telegram webhook configuration, database/Redis services, schema, terms, source-specific Dockerfiles and the permanent pilot record. Do not merge master or upgrade a paid plan.

Verify runtime commit, public storefront access, owner-authenticated full-catalog pagination, no test/mock/deleted product exposure, unsigned API denial, admin 404s, disabled supplier webhook, private-secret bundle scan, retained financial counts and disabled checkout. Do not create a fake hosted customer or an additional live order to test browsing.

**Outstanding financial gate:** wait for the owner's Lara funding confirmation, then obtain a fresh validated supplier balance/snapshot and Worker heartbeat. The most expensive reviewed unit currently costs USD 43.50; additional concurrent sales need additional working funds. Do not automatically top up, withdraw Stars or enable a ledger. Public browsing is not proof that payments are open. Stars settlement/withdrawal and broader real product behavior remain unverified beyond the working owner-delivered Claude unit.

Rollback begins by closing new checkout and keeping admin protected. Restore the private pilot configuration before rolling back to a source revision that lacks the independent admin switch; never put the older source into public mode with admin unprotected. Preserve all orders, payment evidence, deliveries, reservations and the permanent pilot grant.
