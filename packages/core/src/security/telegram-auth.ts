import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const telegramUserSchema = z.object({
  id: z.union([z.number().int(), z.string()]).transform((v) => String(v)),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  language_code: z.string().optional()
});

export interface VerifiedTelegramUser {
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  languageCode: string;
  authDate: number;
}

export class TelegramAuthError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface VerifyInitDataOptions {
  maxAgeSeconds?: number;
  nowSeconds?: number;
}

/**
 * Validates Telegram Mini App initData per official Telegram WebApp documentation:
 * secret_key = HMAC_SHA256("WebAppData", bot_token)
 * computed   = HMAC_SHA256(secret_key, sorted_key_value_pairs_joined_with_newline)
 */
export function verifyTelegramInitData(
  rawInitData: string,
  botToken: string,
  options: VerifyInitDataOptions = {}
): VerifiedTelegramUser {
  if (!rawInitData || rawInitData.trim().length === 0) {
    throw new TelegramAuthError("MISSING_INIT_DATA", "Telegram initData is required");
  }
  if (!botToken) {
    throw new TelegramAuthError("MISSING_BOT_TOKEN", "Bot token is not configured");
  }

  const params = new URLSearchParams(rawInitData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-fA-F]{64}$/.test(hash)) {
    throw new TelegramAuthError("INVALID_HASH_FORMAT", "Telegram initData hash is missing or malformed");
  }

  const pairs: string[] = [];
  for (const [key, value] of params.entries()) {
    if (key === "hash") continue;
    pairs.push(`${key}=${value}`);
  }
  pairs.sort((a, b) => a.localeCompare(b));
  const dataCheckString = pairs.join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const computedHex = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  const actualBuf = Buffer.from(hash.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(computedHex.toLowerCase(), "hex");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    throw new TelegramAuthError("INVALID_SIGNATURE", "Telegram initData signature verification failed");
  }

  const authDateRaw = params.get("auth_date");
  const authDate = Number(authDateRaw);
  if (!Number.isFinite(authDate) || authDate <= 0) {
    throw new TelegramAuthError("INVALID_AUTH_DATE", "Telegram auth_date is missing or invalid");
  }

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxAgeSeconds = options.maxAgeSeconds ?? 3600;
  if (nowSeconds - authDate > maxAgeSeconds) {
    throw new TelegramAuthError("EXPIRED_INIT_DATA", "Telegram initData session has expired");
  }
  if (authDate - nowSeconds > 300) {
    throw new TelegramAuthError("FUTURE_AUTH_DATE", "Telegram auth_date is invalid");
  }

  const userJson = params.get("user");
  if (!userJson) {
    throw new TelegramAuthError("MISSING_USER", "Telegram user payload is missing");
  }

  let parsedUser: z.infer<typeof telegramUserSchema>;
  try {
    parsedUser = telegramUserSchema.parse(JSON.parse(userJson));
  } catch {
    throw new TelegramAuthError("INVALID_USER_JSON", "Telegram user payload is malformed");
  }

  return {
    telegramId: parsedUser.id,
    username: parsedUser.username ?? null,
    firstName: parsedUser.first_name ?? null,
    lastName: parsedUser.last_name ?? null,
    languageCode: parsedUser.language_code ?? "en",
    authDate
  };
}

export function signTelegramInitDataForTest(
  user: { id: string | number; username?: string; first_name?: string; last_name?: string; language_code?: string },
  botToken: string,
  authDate = Math.floor(Date.now() / 1000)
): string {
  const params = new URLSearchParams();
  params.set("auth_date", String(authDate));
  params.set("query_id", "AAHdF6IQAAAAAN0XohDhrOrc");
  params.set("user", JSON.stringify(user));

  const pairs: string[] = [];
  for (const [k, v] of params.entries()) {
    pairs.push(`${k}=${v}`);
  }
  pairs.sort((a, b) => a.localeCompare(b));
  const dataCheckString = pairs.join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  params.set("hash", hash);
  return params.toString();
}
