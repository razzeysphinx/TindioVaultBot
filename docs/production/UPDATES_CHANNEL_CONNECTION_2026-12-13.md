# Updates channel connection — 2026-12-13

The owner supplied their newly created public channel, [TindioVault Updates](https://t.me/TindioVaultUpdates), for verification and the previously planned bot-menu connection.

Read-only Telegram `getMe`, `getChat` and `getChatMember` lookups verified the exact bot username, channel type/username, matching existing owner and the bot's administrator status with `can_post_messages=true`. No message was sent to the channel, its subscribers or any customer.

Only Web's `APP_UPDATES_URL` changed, to `https://t.me/TindioVaultUpdates`. A fingerprint comparison of every unrelated configured value confirmed preservation, including credentials, webhook settings, financial gates and private operator configuration. Worker configuration was not changed. The public channel was not added to the private admin-alert allowlist.

Web restarted the existing CI-passed source `cc75c9e9d04f900555f304d0bdeb59eb5f7f59c9` as deployment `a5a98df9-5b3d-4833-ad9e-45f9c6a489ac`. No application code, schema, migration or default template changed. Worker remained on deployment `20101441-bdbb-4ee0-8dcf-e922814e8227`; PostgreSQL and Redis were not redeployed.

Runtime verification at **00:16:09 Asia/Shanghai** confirmed the configured channel URL, existing Stock Updates menu-button code, unchanged source, enabled payment/purchase environment gates, private admin protection and disabled Telegram ledger reads. All services were online with no pending rollout. The channel owner and bot posting rights were reconfirmed. The existing source retains its 280-test/four-job CI verification; this connection is a runtime configuration change, not a new application implementation.

Send `/start` to refresh the bot's menu and use Stock Updates. Existing messages are not rewritten. Optional community-group configuration remains blank. Automatic public stock publishing is not implemented or enabled by this connection; no announcement, catalog post or purchase-activity message has been published. Posting rights prepare the channel for a separately implemented and explicitly activated publisher.
