# Owner Sale Pilot Implementation Plan

**Goal:** Implement the approved one-owner, one-product, at-most-78-XTR live pilot while retaining P07 mock behavior and all existing financial gates.

**Architecture:** Default-off configuration, shared core policy, and a durable pre-checkout grant in AuditLog serialized with a PostgreSQL transaction advisory lock. Existing payment/outbox/attempt records remain authoritative. No schema, hosted settings, secrets, or webhook changes.

**Spec:** [Approved design](../../production/OWNER_ONLY_SALE_PILOT_DESIGN.md).

- [x] Write failing unit tests for configuration and owner/product/quantity/expiry/price restrictions; add disposable database tests for pre-checkout grant, replay, payment hold and fulfillment.
- [x] Add core policy and validated default-off configuration. Guard Bot and Mini App identities, preserve admin/webhook 404 and noindex.
- [x] Apply policy at order creation, pre-checkout and fulfillment. Persist one grant under a database lock; preserve late payment recording with review and no dispatch.
- [x] Prove one-sale concurrency using real PostgreSQL in the existing required CI integration job (also passed locally). Add Bot/HTTP regressions and retain all baseline tests.
- [ ] Run lint, typecheck, unit/integration tests, browser tests, production build and four CI jobs. Resolve concrete failures, document results and prepare activation checklist with live gates disabled.

Review risks: audit grant must not reset with an owner/expiry edit; same invoice/query replay must remain idempotent; late payments must be recorded even when expired; fulfillment must never place a new purchase for an ungranted/uncertain order; turning off hosted mock mode must not expose admin or outsiders in pilot mode. A local supplier cost check is not a provider-enforced debit ceiling.
