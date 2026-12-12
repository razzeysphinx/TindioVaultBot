import { describe, expect, it } from "vitest";
import { getCatalogGroup, getProductCatalogGroup, parseEnv } from "@tindiovault/core";

describe("product-title navigation groups", () => {
  it.each([
    ["API CODEX -100M Token- 1Day", "chatgpt"], ["ChatGPT Plus UPI-nw", "chatgpt"],
    ["API CLAUDE -10M Token- 1Day", "claude"], ["Claude 500$ Api 10DW", "claude"],
    ["Google AI Pro (Gemini Pro)", "google"], ["API KIMI & DEEPSEEK", "kimi"],
    ["NordVPN Premium account", "vpn"], ["Hotspot Shield Premium", "vpn"],
    ["Unknown product", "other"], ["Zoomorphic art", "other"]
  ])("groups %s as %s", (title, slug) => { expect(getProductCatalogGroup(title).slug).toBe(slug); });
  it("does not resolve an unknown group as an unrestricted catalog", () => { expect(getCatalogGroup("unknown-family")).toBeUndefined(); });
});

describe("optional Telegram community links", () => {
  it("defaults to no links and accepts explicit Telegram channel/invite URLs", () => {
    expect(parseEnv({}).APP_UPDATES_URL).toBe(""); expect(parseEnv({}).APP_COMMUNITY_URL).toBe("");
    expect(parseEnv({ APP_UPDATES_URL: "https://t.me/TindioVaultFixture", APP_COMMUNITY_URL: "https://t.me/+fixtureInvite123" }).APP_UPDATES_URL).toBe("https://t.me/TindioVaultFixture");
  });
  it.each(["javascript:alert(1)", "https://t.me.example.com/channel", "https://attacker.example/channel", "https://t.me:8443/channel", "https://user:pass@t.me/channel", "https://t.me/channel?key=private", "https://t.me/channel#private"])("rejects unsafe or unrelated links: %s", url => { expect(() => parseEnv({ APP_UPDATES_URL: url })).toThrow(); });
});
