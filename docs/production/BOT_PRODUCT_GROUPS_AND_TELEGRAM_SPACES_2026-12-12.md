# Bot product groups and Telegram spaces — 2026-12-12

## Requested behavior

The owner requested the reference bot's category → product variant flow and asked how its bot, stock channel and activity/discussion group fit together. They confirmed no TindioVault channel/group has been created yet. This change prepares the bot navigation and optional community links; it does not create Telegram spaces or publish public messages.

Products now opens a two-column grid of product families with variant counts. Choosing ChatGPT, Claude, Adobe or another family lists only that family's published products, with Stars selling prices, stock and delivery labels. Family listings provide in-stock filtering, ascending/descending price order, pagination and refresh. Product details link back to their family. Search, explicit All Products and old category/product callbacks remain usable. `/products` opens the grid directly.

These display groups are inferred from public product names, because the verified supplier payload currently maps to a generic Digital Products category. They are not new supplier fields or guarantees. The shared public-product policy still excludes unauthorized, inactive, deleted, wrong-source, unknown-delivery and inactive-category products. Unrecognized titles remain visible under Other products. No product record, authorization, stock or schema is changed by grouping.

Optional server-only `APP_UPDATES_URL` and `APP_COMMUNITY_URL` add menu link buttons when configured. Both default blank and accept only bounded HTTPS `t.me` channel/group links without credentials, query strings or fragments. Configuring a link does not enable publishing. Channel product links can use `https://t.me/TindioVaultBot?start=product_PRODUCT_ID`: they open private product details and still require explicit terms/checkout/payment. A deep link never directly purchases anything.

## What the Telegram spaces do

| Space | Role in TindioVault |
| --- | --- |
| Existing sales bot | Category browsing, orders, Stars payment, private delivery and private support tickets. |
| Updates channel | Public catalog announcements, new products and restock updates. One channel is sufficient to start. |
| Optional discussion group | Customer conversation and comments linked from channel posts. Requires moderation. A restricted group can also be used as a read-only activity feed, as in the reference. |

They do not require three sales bots or three API credentials. Telegram channels broadcast to subscribers, and a linked discussion group provides comments: [Telegram Channels FAQ](https://telegram.org/faq_channels). Bots posting to a channel need the appropriate administrator posting rights: [Telegram Bot API administrator rights](https://core.telegram.org/bots/api#chatadministratorrights).

## Owner setup and remaining connection

1. In Telegram, create a channel named **TindioVault Updates**. Choose a public username if desired; availability of a suggested username is not assumed.
2. Send its public `t.me` link or username. This is enough to configure the bot's Stock Updates button; no token, login code or password is needed.
3. For automated stock posting, add the existing TindioVault bot as a channel administrator with Post Messages permission. Editing catalog posts would also require Edit Messages. Verify the exact target and agree on the posting behavior before enabling a publisher. This release does not include or enable an automatic public stock publisher.
4. Optionally create **TindioVault Community**, then link it in the channel's Discussion settings. Send its link to configure the Community button. The group is optional; private tickets already provide customer support.

Use TindioVault's retail Stars prices and actual public inventory for future posts. Purchased codes, delivery payloads, customer identities, charge references, wallet balances, wholesale supplier costs and private operational alerts must remain private. Do not add a public channel/group ID to `ADMIN_TELEGRAM_CHAT_IDS`; that allowlist is for private operators. No public purchase-activity feed or fabricated sales notifications are enabled.

## Verification and rollout

Focused regressions cover family counts/filtering with hidden and wrong-source products excluded, stock/price filters across product pagination, safe unknown groups, bounded callback data, detail-only deep links and optional community links. Unit regressions cover product-name aliases, word boundaries, unknown products, default-hidden links and unsafe URL rejection.

Actual local total: **278 passed, zero skipped**, preserving all previous 255 tests and adding 23 regressions: **168 Vitest** (144 ordinary/embedded and 24 real local PostgreSQL/Redis), **94 Playwright** in 4.4 minutes, **13 backup safety** and **3 disposable migration** tests. Lint, package build, typecheck, complete production build, dependency audit (no known vulnerabilities) and Railway configuration guard passed. A concurrent browser/package build initially held Prisma's Windows DLL; that browser run was stopped, packages rebuilt successfully and the subsequent complete browser run passed. No test was removed and no hosted migration or financial transaction was performed. CI and deployed results will be recorded after execution.

The predeployment read-only check at **21:23:32 Asia/Shanghai** grouped all 63 published products into **38 families**, including ChatGPT (8), Claude (6), Adobe (3), Autodesk (2) and CapCut (2). These are actual published variant counts at that snapshot. The Worker and live checkout were healthy, both environment and database sales gates were enabled, public admin remained disabled and no community links were configured. No customer-facing Telegram message, invoice or purchase was created by that check.

Only Web needs this bot feature deployment: the Telegram webhook and native bot handlers run there. The current Worker code and sales configuration remain in place, avoiding an unnecessary Worker restart. Public payments and supplier purchases remain authorized and enabled; default templates and CI remain live-off. Credentials, webhook configuration and database schema are unchanged. No Telegram channel or group is connected until the owner supplies one.
