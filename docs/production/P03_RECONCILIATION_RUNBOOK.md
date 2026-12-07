# Production P03 Operator Runbook — Durable Financial Reconciliation (TindioVault)

- **Scope:** Operator handling for unresolved Telegram Stars refunds (`PROCESSING`, `UNCERTAIN`, `APPROVED`), externally confirmed refunds awaiting local accounting (`externalConfirmedAt !== null`), approved unpaid checkouts (`AWAITING_PAYMENT` with `preCheckoutApprovedAt !== null`), and `DuplicatePaymentReview` records.
- **Safety Gate:** `ENABLE_LIVE_PAYMENTS`, `ENABLE_LIVE_SUPPLIER_PURCHASES`, `SUPPLIER_ADAPTER_MODE`, and `ENABLE_TELEGRAM_LEDGER_READS` remain controlled strictly by environment configuration and operator RBAC (`refunds:process` / `orders:reconcile`). **Never** attempt automatic or manual duplicate refund POST requests for an already claimed/uncertain refund.

---

## Mandatory 8-Step Operator Procedure

1. **Refresh the record first:**
   Before clicking any reconciliation action, reload the **Orders & Review** or **Refunds** view (`Refresh records`) to verify the latest persisted status, supplier attempts, and external confirmation timestamps (`refundClaimedAt`, `externalConfirmedAt`, `externalEvidenceSource`).

2. **Verify outcome via persisted local receipt or read-only Telegram ledger pages:**
   - If `externalConfirmedAt` is already populated (`Confirmed externally · awaiting local accounting`), no Telegram network call is needed.
   - Otherwise, use the read-only **Check Telegram ledger** control (`Ledger offset`, stepped in pages of `100` up to `1,000,000`). This queries `GET getStarTransactions` only when `ENABLE_TELEGRAM_LEDGER_READS=true`; it never issues payments or refunds.

3. **If provider confirmation is present, finish local accounting only:**
   Click **Finish accounting** (which invokes `POST /api/admin/refunds/:id/reconcile` -> `finalizeConfirmedRefund` locally without calling `refundStarPayment`). Once supplier status is settled, this records `PaymentTransaction.status = REFUNDED`, `Order.status = REFUNDED`, realized refund USD/profit, and `RefundRequest.status = PROCESSED`.

4. **If no matching evidence appears, retain the hold and escalate to Telegram support:**
   A `NOT_CONFIRMED` ledger check result **is not proof of payment or refund failure** (`getStarTransactions` pagination is not a guaranteed instantaneous snapshot and transactions may lag or omit expected metadata).
   - **Keep the financial hold intact** (`requiresManualReview: true`, `PROCESSING`/`UNCERTAIN`, or `AWAITING_PAYMENT` with `preCheckoutApprovedAt`).
   - Do not release checkout holds via generic review notes (`Save Note Only` preserves `requiresManualReview` without clearing it).
   - Escalate with Telegram payment/bot support using internal non-secret reference identifiers (order number and timestamp window) before any manual incident procedure.

5. **If supplier fulfillment is unresolved, reconcile supplier status first:**
   If a refund has persisted external confirmation (`externalConfirmedAt !== null`) while the underlying `Order` is in `UNCERTAIN` or `SUPPLIER_PROCESSING` (or has an `IN_FLIGHT`/`UNCERTAIN` `SupplierOrderAttempt`), accounting recovery intentionally holds (`Cannot approve refund while order is in ...`).
   - Open **Orders & Review** -> **Inspect** -> **Reconcile Status with Supplier** (read-only supplier status check).
   - Once the supplier order is settled (`FULFILLED` or `FAILED`), return to **Refunds** and click **Finish accounting** to complete local accounting without sending another Telegram refund.

6. **Duplicate charge resolution must match the extra charge independently:**
   In **Duplicate Telegram Payment Reviews**, verify both the duplicate incoming charge (`Incoming offset`) and its outgoing refund (`Outgoing offset`) matching the exact duplicate `telegramChargeId`, customer Telegram ID, and exact whole-Star (`nanostar_amount = 0`) amount.
   - Resolving a duplicate charge **never** modifies, refunds, or alters delivery on the primary paid `Order` or primary `PaymentTransaction`.
   - If the duplicate `telegramChargeId` collides with an existing primary `PaymentTransaction`, stop immediately and escalate as a payment incident.

7. **Never manually rewrite financial states in PostgreSQL or retry uncertain refunds:**
   - **Never** run ad-hoc SQL updates setting `Order.status` or `PaymentTransaction.status` to `PAID`, `FULFILLED`, `REFUNDED`, or `EXPIRED`.
   - **Never** reset `RefundRequest.status` or `attemptCount` on `PROCESSING` or `UNCERTAIN` rows or re-run `refundStarPayment`.

8. **Never attach raw screenshots or unredacted dumps containing secrets or customer payload tokens:**
   Before filing an incident or support escalation, redact/exclude all tokens (`BOT_TOKEN`), encryption/session keys, `invoice_payload` strings, raw Telegram JSON payloads, and delivered digital credentials.

---

## Special Boundaries & Incident Escalation

- **Ledger Checkout Recovery:** Confirming an incoming `invoice_payment` for an `AWAITING_PAYMENT` / `EXPIRED` order records `PaymentTransaction` with `requiresManualReview: true`, sets `Order.status = PAID_VERIFIED`, creates **0** `FulfillmentOutbox` rows, and **never starts automatic supplier fulfillment**. Review whether fulfillment or refund is appropriate after customer verification.
- **Unconfirmed Unpaid Checkouts:** Checkouts where `preCheckoutApprovedAt` is set stay held indefinitely until positive ledger proof settles them or an audited future two-person owner procedure handles explicit non-settlement confirmation from Telegram support. There is no blind "mark unpaid" release control.
- **Synthetic Development Charges (`DEV-SIM-*`):** `DEV-SIM-*` refunds exist strictly for non-production mock testing and cannot be queried on the live Telegram ledger (`Unconfirmed mock refund requires isolated test investigation`). Treat any missing `DEV-SIM-*` receipt in dev/staging as a test-fixture incident, never live ledger evidence.
- **Unsupported Exceptions (Manual Incident Handling Required):** Out-of-band chargebacks or unsolicited provider refunds without a `RefundRequest`, partial or fractional-Star (`nanostar_amount !== 0`) settlements, missing `invoice_payload` rows on incoming charges, and ambiguous amount/user mismatches require explicit engineering + owner incident handling and remain launch blockers until operational playbooks and owner sign-off exist.
