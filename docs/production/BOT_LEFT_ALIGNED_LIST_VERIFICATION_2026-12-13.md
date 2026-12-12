# Bot left-aligned product list — 2026-12-13

**Superseded:** the owner requested [restoring directly clickable product buttons](BOT_CLICKABLE_BUTTONS_RESTORATION_2026-12-13.md). The numbered-layout deployment and measurements below are historical records.

The owner approved implementing the numbered-list preview: product names, retail Stars prices and stock appear in a left-aligned Telegram message; numbered selection buttons and navigation controls keep Telegram's native centered labels.

## Change and safeguards

Product listings now show up to six numbered entries per page. Each entry has a bold product name and a separate Stars/stock/delivery line. A compact row of matching numbered buttons opens the existing private product details. Group browsing, search and legacy all-products/category listings use the same renderer. The category grid, Next/Previous, stock/price filters, Refresh, Search, Categories and Main Menu remain available.

Each numbered button embeds the actual product ID using the existing `prod:ID:1` callback. It does not resolve a number against a newer query or cache, so an older button cannot select a different product merely because sorting or inventory changed. Selecting a number never creates an invoice or directly purchases a product. Existing details, explicit terms acceptance and payment/fulfillment validation remain authoritative.

Titles are HTML-escaped and bounded by Unicode code points before formatting. Stock labels retain Out of stock and Unlimited, and delivery labels retain Instant/Manual. Empty lists have no numbered product controls. No CSS, whitespace padding, unsupported Telegram alignment property or custom native-button styling is used. The generated preview was illustrative; actual typography, colors and native button appearance follow the user's Telegram client.

This is a bot presentation change only. No supplier endpoint, pricing rule, credential, webhook, database schema, live-sales switch or Worker job changed. Public sales remain enabled under the owner's prior authorization. Only Web requires rollout because it hosts Telegram webhook/bot handlers; Worker is intentionally left running at its existing tested source.

## Verification

Existing catalog assertions now check product information in the message instead of the old long button labels. They retain family isolation, out-of-stock visibility, sorted pagination, callback length and zero-order assertions. Two new regressions verify escaped left-aligned entries and immutable numeric selection, plus bounded Unicode lists, Unlimited/Manual and Out of stock/Instant labels, six-button mapping and empty lists. No test was removed or its financial guard weakened.

Local application verification passed: **170 Vitest tests**, including 24 real local PostgreSQL/Redis regressions, and **94 Playwright tests** in 4.8 minutes. Lint, package build, typecheck, complete production build, dependency audit (no known vulnerabilities), Railway configuration guard and 13 backup safety tests also passed. The previous 278 tests are retained, with two new regressions in the bot integration suite. CI and rollout results will be recorded after execution.

The existing disposable local migration drill completed its database rollback/history/trigger/cascade assertions, then failed Windows temporary-directory cleanup with `EPERM`. Repeated runs, including a workspace-local temp directory, had the same teardown failure. A proposed bounded-cleanup retry did not resolve it and was reverted; the tracked migration test is unchanged. This result is not counted as a fully passing local drill. CI's independent Linux migration result is recorded below. No hosted migration was performed.

Source commit: `cc75c9e9d04f900555f304d0bdeb59eb5f7f59c9`. **All 280 tests and all four jobs passed in [CI run 48995091526](https://github.com/razzeysphinx/TindioVaultBot/actions/runs/48995091526)**: `verify`, `postgres-redis-worker`, `dependency-audit`, `staging-container-smoke`. Independent CI results were 146 ordinary/embedded Vitest tests, 24 real PostgreSQL/Redis tests, 94 browser tests (3.4 minutes), 13 backup guards and all three Linux disposable migration regressions, with zero failures/skips. The local Windows cleanup failure remains recorded above rather than being represented as a local pass.

Predeployment read-only verification at **23:59:58 Asia/Shanghai on December 12** found Web still at the prior category release, Worker healthy, live checkout ready, both environment and database financial gates enabled, 62 public products across 38 families, and preserved pilot history. No public Telegram message, invoice or purchase was created by the check.

## Deployed evidence

Web successfully deployed exact source `cc75c9e9d04f900555f304d0bdeb59eb5f7f59c9` as deployment `fb95eea5-f9a0-4dda-a95d-a40537c928cd`. Worker remained at source `6138ae3fcb36d0d5dbf669ff72281eaa2fafa393` and deployment `20101441-bdbb-4ee0-8dcf-e922814e8227`; PostgreSQL and Redis were not redeployed. No pending operation remained after verification.

At **00:11:29 Asia/Shanghai on December 13**, read-only checks confirmed the new numbered-list instruction/renderer in the deployed server bundle, existing category/deep-link handlers, preserved credential fingerprints and zero actual-secret matches across 61 client static files. Both environment and database sales switches remained enabled, live checkout was ready and the unchanged Worker was healthy. The catalog contained 62 public products across 38 families, matching the unchanged Worker core's total. One existing payment, one supplier attempt and one permanent pilot grant remained; this verification created no invoice or purchase.

Mobile/desktop Mini App checks at 390px and 1280px also passed at **00:11:29**, with populated catalog/support screens, enabled Buy with Stars controls, zero horizontal overflow and zero API mutations. Private admin protection and disabled Telegram ledger access were preserved. No public channel/group messages were sent.

A final test-only follow-up moved the existing search-isolation assertion to message text, where product names now appear, rather than checking numeric button labels. The complete bot integration file passed **18/18** again and lint passed. The deployed application source remains the fully CI-passed commit above. Native callback behavior was verified through the isolated grammY transport; physical-device rendering is not claimed. Send `/start` → Products → a category, or use `/products`, to refresh the bot menu and view the deployed list.
