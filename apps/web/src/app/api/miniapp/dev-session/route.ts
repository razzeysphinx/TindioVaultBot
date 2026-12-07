import { NextResponse, type NextRequest } from "next/server";
import { getEnv, signTelegramInitDataForTest } from "@tindiovault/core";
import { NO_STORE_HEADERS, enforceRateLimit, getClientIp, jsonError, readBoundedJson } from "@/lib/server-auth";

/**
 * Generates a cryptographically valid Telegram initData string ONLY in non-production
 * environments so browser previews and Playwright tests exercise real HMAC verification.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (env.NODE_ENV === "production") {
    return jsonError(403, "FORBIDDEN", "Dev session signing is disabled in production");
  }

  const limited = await enforceRateLimit(`dev_session:${getClientIp(req)}`, 30, 60_000);
  if (limited) return limited;

  const rawBody = await readBoundedJson<Record<string, unknown>>(req, 16 * 1024, { allowEmpty: true });
  if (!rawBody.ok) return rawBody.error;
  const body = (rawBody.data && typeof rawBody.data === "object" && !Array.isArray(rawBody.data) ? rawBody.data : {}) as {
    telegramId?: string;
    username?: string;
    firstName?: string;
  };

  const initData = signTelegramInitDataForTest(
    {
      id: body.telegramId ?? "9900112233",
      username: body.username ?? "vault_tester",
      first_name: body.firstName ?? "Alex",
      language_code: "en"
    },
    env.BOT_TOKEN
  );

  return NextResponse.json({ ok: true, initData }, { headers: NO_STORE_HEADERS });
}
