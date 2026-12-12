# Owner-only live sale — prepared activation review

**Subsequently approved and activated for the owner only.** See [actual activation, deadline and pending funding evidence](OWNER_PILOT_ACTIVATION_2026-12-12.md). The review below preserves the read-only checks, disposable rehearsal and exact proposed changes shown before the owner approved them. Public sales remain closed. No application change or new payment gateway was needed for this Telegram Stars trial.

## Actual fresh checks

Captured **2026-12-12 11:44:10 Asia/Shanghai** (`03:44:10Z`), using the working supplier connection already configured locally. Secrets were consumed only inside the maintenance process, never printed or copied into source. Exactly three allowlisted, spaced GET requests were made: `/products`, `/product/{selected-id}`, `/balance`; all returned HTTP 200. No purchase, order creation, refund, customization, supplier webhook or Telegram ledger request was made.

| Check | Verified result |
|---|---|
| Current account-visible catalog | **65 products**, 65 unique IDs; full 200 response accepted by the real adapter's schema/completeness guards; no pagination markers |
| Selected product | **API CLAUDE -10M Token- 1Day** — `ext_6b0980804dc57b73dee1f18b` |
| Current supplier cost | **0.75**, using the documented USD price interpretation; detail and catalog agree |
| Current stock / delivery | **27 units**, available, instant; single-product detail agrees |
| Wallet | Numeric `balance` path valid and covers one unit; exact balance suppressed |
| Buyer | Existing single approved tester present, with a Telegram username; identifier suppressed |
| Hosted settings | Both database live switches off; USD FX 1; no real payment or prior pilot grant |
| Existing pricing engine using hosted settings | **78 XTR**; assumed payout 0.013 USD/XTR, percentage markup 35, fixed markup 0, minimum margin setting 12 |
| Proposed Web/Worker configuration | Both pass the existing production environment validator with the owner-only boundary and all live gates still false |

The older 75-product/62-stock readings are historical snapshots, not current inventory. The current response contains 65 products and the selected SKU has 27 units. This alone does not prove why catalog entries disappeared or guarantee an atomic snapshot, stock reservation, final merchant debit or payout settlement.

The pricing engine estimates gross USD 1.014, profit USD 0.264 and margin 26.04%. These are calculations using the existing payout assumption, not realized earnings. The provider contract has no atomic maximum-debit parameter: USD 0.75 is a current preflight price, not a guaranteed final debit ceiling. No undocumented parameter was invented.

## Actual disposable catalog rehearsal

At **11:46:44 Asia/Shanghai**, ran the actual compiled catalog synchronization, authorization, storefront and cart services against a new in-memory PostgreSQL database with all six schema migrations. Its adapter replayed the freshly captured read responses; it did not issue additional supplier requests. Only synthetic operator/customer records were used.

- Imported all **65** real catalog DTOs; every new product began inactive and unauthorized.
- Authorized/published only the selected SKU in this disposable database. The owner-pilot storefront exposed exactly **one** product; the other **64** remained inactive.
- The selected one-unit cart totaled **78 XTR**. A quantity of two was rejected.
- The configured owner was accepted; a different identity was denied; the private-store boundary remained true.
- Live payment readiness remained false. There were **zero orders, payments or supplier purchase calls**.
- The disposable database was closed afterward. No hosted product, cart, setting, environment variable or deployment changed during this preparation.

Markers: `OWNER_PILOT_READONLY_PREPARATION`, `OWNER_PILOT_LOCAL_REHEARSAL_OK`. The temporary rehearsal initially asserted an internal supplier ID against the public storefront DTO; correcting the verifier to use its public product ID resolved that assertion. No application fix was needed. These are additional operational checks, not new regressions added to the existing 209-test total.

## Exact proposed hosted transition

Target the same private staging project/environment and exact deployed application commit `4454c70480b6f20992759ee54e203b4ae3d4d5ab`. No migration, credential rotation, Telegram webhook change, public admin access, paid plan upgrade, public storefront, additional supplier, master merge or all-product activation is included.

### Phase 1 — configure/sync privately, with transactions disabled

Apply the following coherent configuration to both Web and Worker through the private operator path, with secrets suppressed. Reuse the existing single tester as owner and the already validated supplier connection; do not ask the owner to paste keys into chat. Preserve the original bot token, webhook secret, delivery/session keys, database and Redis URLs.

| Variable | Proposed value |
|---|---|
| `TINDIOVAULT_MOCK_STAGING` / `TINDIOVAULT_HOSTED_TEST` | `false` / `false` |
| `TINDIOVAULT_OWNER_PILOT` | `true` |
| `PILOT_OWNER_TELEGRAM_ID` | Existing sole approved tester, supplied privately |
| `PILOT_EXPIRES_AT` | Fresh UTC expiry generated at the approved activation; proposed window one hour |
| `SUPPLIER_ADAPTER_MODE` | `http` |
| `SUPPLIER_API_DOCS_VERIFIED` | `true`, recording the already reviewed supplied API contract |
| `SUPPLIER_LIVE_CONTRACT_CONFIRMED` | `true` only for the owner-approved bounded pilot under that documented contract and the remaining limitations below |
| `SUPPLIER_CATALOG_COMPLETE_CONFIRMED` | `true` for the documented account-visible full catalog, supported by the validated complete-response shape; not an atomicity guarantee |
| `SUPPLIER_CURRENCY` / `SUPPLIER_BALANCE_JSON_PATH` | `USD` / `balance` |
| Supplier connection | Existing validated local connection, privately provisioned; conflicting separate URL/key settings empty when the connection code is used |
| `ENABLE_LIVE_PAYMENTS` / `ENABLE_LIVE_SUPPLIER_PURCHASES` | **`false` / `false` during preparation** |
| `ENABLE_TELEGRAM_LEDGER_READS` | **`false` throughout** |
| `QUEUE_MODE` / `BOT_MODE` / dev bypass | Preserve `bullmq` / `webhook` / `false` |

Use the source-specific exact-commit deployment operation; the earlier generic staged rollout did not enforce its configured commit pin until this was corrected. After both services run the coherent private pilot configuration, obtain a real successful hosted HTTP sync while database and environment transaction gates remain off. Recheck current stock, cost, balance, owner username, current terms and recent HTTP Worker heartbeat. A changed price, insufficient balance, expired window, unsupported delivery or unsuccessful sync stops the transition; do not relax the 78-XTR or single-unit guards.

All newly synced products remain inactive/unauthorized by default. Record the owner's specific selected-SKU authorization using existing core business rules and an honest operator audit. Publish only `ext_6b0980804dc57b73dee1f18b` at 78 XTR; leave every other real product inactive. Preserve the four mock products, original cart line and retained customer/support/terms records.

The Mini App's existing product-detail **Buy Now** supplies explicit one-item checkout input, so the owner's retained mock cart (one line, quantity 15) need not be deleted or replaced. Use that direct purchase path for the pilot, not cart checkout. No optimistic/localStorage cart state is introduced.

### Phase 2 — enable only the reviewed owner sale

Only after explicit owner approval of this concrete live transition, fresh readiness checks and private runtime access checks, enable the two environment live gates on both services and the two database live settings under the existing audited/revision-protected settings path. Generate/refresh the one-hour expiry at execution rather than consuming it while this review waits. Verify both services still run the exact approved source and deny outsiders/admin/supplier webhooks before the owner pays.

The owner opens the existing Telegram Mini App, selects the sole Claude product and **Buy Now**, reviews **78 Stars**, and personally confirms payment. The agent does not spend the owner's Stars, bypass Telegram confirmation or place a supplier purchase directly. Payment verification, durable outbox persistence and the existing permanent one-sale grant remain authoritative.

Follow that one order through verified payment, one supplier attempt, actual recorded cost, encrypted delivery and authenticated owner retrieval. Record sanitized evidence; never print delivered codes. Do not deliberately replay a real purchase or simulate a live timeout. Ambiguous outcomes stop new purchases and use existing-reference reconciliation or operator review; never place another order as a retry. A refund remains a separate approved financial action.

The pilot permits one owner, one SKU and one unit, at most 78 XTR, within the short window. Its permanent database grant blocks a second sale even after restart or expiry changes. Expiry is a checkout restriction, not a guarantee that already received money or an in-flight supplier request can be undone. Close new checkout after the order is resolved without erasing payment, delivery, reconciliation or grant evidence.

## Remaining decision

**No missing API keys or new gateway integration blocked this preparation.** Reads, pricing, production configuration validation and catalog rehearsal passed. The owner subsequently gave explicit approval to apply this private supplier/pilot configuration and enable the single real 78-XTR owner purchase. Actual execution and the remaining Telegram Stars funding blocker are recorded in the activation evidence above. The earlier mock-upgrade approval alone did not enable live transactions.

Real payment/provider debit/delivery behavior, settlement, live refund handling and physical-device execution remain unverified until their corresponding controlled operations. Provider guarantees beyond the documented contract, durable offsite operations/external alerts and public commercial launch remain separate scope; this preparation does not invent additional guarantees or authorize public sales.
