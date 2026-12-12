# Clickable product buttons restored — 2026-12-13

The owner requested restoring the previous product list after finding that the product names in the numbered-message layout were not themselves clickable. Each product is again a full-width native Telegram button showing its name, retail Stars price and stock. Category browsing, filters, pagination, search, product links, the connected Stock Updates channel and live sales are retained.

## Immediate runtime restoration

Web was pinned back to the previously CI-passed category release `973122d8ea9a3e330647495dba21e1ec69e0e628`, deployed as `86e7d1e9-9748-414a-be30-8f88ce35bf59`. This changes the bot presentation without undoing later runtime configuration. In particular, `APP_UPDATES_URL=https://t.me/TindioVaultUpdates` and the existing payment/purchase gates remain enabled. Worker stayed on deployment `20101441-bdbb-4ee0-8dcf-e922814e8227`, source `6138ae3fcb36d0d5dbf669ff72281eaa2fafa393`. Database and Redis deployments, credentials, schema and webhook configuration were not changed.

Read-only verification at **00:21:50 Asia/Shanghai** confirmed the restored Web source, category/deep-link handlers, absence of the numbered-list renderer, preserved private-secret scan (zero matches in 61 static files), healthy Worker, ready live checkout, enabled environment/database financial gates and the retained channel URL. The current 62-product/38-family catalog matched the unchanged Worker core. One existing payment, one supplier attempt and one permanent pilot grant remained. No invoice, purchase or public Telegram message was created.

## Source and verification

The repository's bot renderer now exactly matches that category release, so a future source deployment will retain the direct product buttons. The two newer presentation regressions are adapted to the restored requirement rather than removed: directly clickable named rows with stable product-ID callbacks, escaped private details, stock/price labels, bounded Unicode button names and empty-list behavior. Search and family-isolation assertions again inspect the named buttons, where product names now appear. All existing test cases remain present.

Validation exposed an existing concurrent notification-drain race: Prisma's empty-update acknowledgement upsert could fail with `P2002` when two drains created the same acknowledgement. The source now uses `createMany(skipDuplicates: true)`, producing an atomic duplicate-safe insert. The original real PostgreSQL/Redis concurrency test failed before this fix and passed afterward; the focused notification/worker suites passed 35 tests, then the full backend suite passed **170/170**. This is nonfinancial acknowledgement hardening only; purchase/refund retry policy did not change. The live Worker was deliberately not redeployed during this UI rollback, so that source hardening is not claimed as active there.

Local verification passed: lint, package build, typecheck, **170 Vitest tests**, **94 Playwright tests** (4.9 minutes), complete production build, dependency audit (no known vulnerabilities) and Railway configuration guard. All 280 existing test cases are retained; CI's independent operational/container checks will be recorded after completion. Existing local Windows migration-cleanup limitations remain documented in the preceding [numbered-list report](BOT_LEFT_ALIGNED_LIST_VERIFICATION_2026-12-13.md); no hosted migration was performed.

Send `/start` → Products → a category to refresh the list. Earlier messages are not rewritten automatically; their existing product-ID callbacks remain valid. The owner can also navigate out of the old list and reopen its category to have the message updated with the restored buttons.
