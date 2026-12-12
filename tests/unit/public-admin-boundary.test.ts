import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { POST as login } from "@/app/api/admin/auth/login/route";
import { POST as logout } from "@/app/api/admin/auth/logout/route";
import { getAdminSessionFromRequest, requireAdminSession } from "@/lib/server-auth";
import { isAdminAccessDisabled, isHostedTester, isPrivateStore, parseEnv, resetEnvCache } from "@tindiovault/core";

describe("public customer access with private admin", () => {
  afterEach(() => { vi.unstubAllEnvs(); resetEnvCache(); });
  it("separates customer eligibility from disabled admin routes", () => {
    const env = parseEnv({ DISABLE_PUBLIC_ADMIN: "true" });
    expect(isPrivateStore(env)).toBe(false);
    expect(isHostedTester("990001", env)).toBe(true);
    expect(isHostedTester("990002", env)).toBe(true);
    expect(isAdminAccessDisabled(env)).toBe(true);
    expect(isAdminAccessDisabled(parseEnv({}))).toBe(false);
  });
  it("keeps public customer routes reachable while every admin path is blocked", () => {
    vi.stubEnv("DISABLE_PUBLIC_ADMIN", "true");
    vi.stubEnv("TINDIOVAULT_OWNER_PILOT", "false");
    vi.stubEnv("TINDIOVAULT_HOSTED_TEST", "false");
    for (const path of ["/admin", "/admin/login", "/api/admin", "/api/admin/auth/me", "/api/admin/health"]) {
      const res = middleware(new NextRequest(`https://store.example${path}`));
      expect(res.status).toBe(404);
      expect(res.headers.get("Cache-Control")).toContain("no-store");
    }
    for (const path of ["/", "/miniapp", "/miniapp/orders"]) {
      expect(middleware(new NextRequest(`https://store.example${path}`)).status).toBe(200);
    }
  });
  it("blocks direct admin handlers and session resolution without depending on middleware", async () => {
    vi.stubEnv("DISABLE_PUBLIC_ADMIN", "true");
    resetEnvCache();
    const request = new NextRequest("https://store.example/api/admin/auth/login", { method: "POST" });
    expect((await login(request)).status).toBe(404);
    expect((await logout(request)).status).toBe(404);
    expect(await getAdminSessionFromRequest(request)).toBeNull();
    expect((await requireAdminSession(request)).error?.status).toBe(404);
  });
  it("rejects production public live payments without independent admin protection", () => {
    expect(() => parseEnv({ NODE_ENV: "production", ENABLE_LIVE_PAYMENTS: "true" })).toThrow(/DISABLE_PUBLIC_ADMIN/);
  });
  it("preserves hosted test admin restrictions even if the independent flag is off", () => {
    expect(isAdminAccessDisabled({ ...parseEnv({}), TINDIOVAULT_HOSTED_TEST: true })).toBe(true);
    expect(isAdminAccessDisabled({ ...parseEnv({}), TINDIOVAULT_OWNER_PILOT: true })).toBe(true);
  });
});
