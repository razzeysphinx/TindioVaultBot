import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import {
  ADMIN_SESSION_COOKIE_NAME,
  ForbiddenError,
  TelegramAuthError,
  assertPermission,
  defaultRateLimiter,
  getEnv,
  isHostedTester,
  redactString,
  upsertTelegramUser,
  verifyAdminSessionToken,
  verifyTelegramInitData,
  type AdminPermission,
  type AdminSessionPayload
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";

export const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const;

export function jsonError(status: number, code: string, message: string) {
  return NextResponse.json(
    { ok: false, error: { code, message: redactString(message) } },
    { status, headers: NO_STORE_HEADERS }
  );
}

export async function readBoundedText(
  req: NextRequest,
  maxBytes = 64 * 1024
): Promise<{ ok: true; text: string } | { ok: false; error: NextResponse }> {
  const headerLength = req.headers.get("content-length");
  if (headerLength !== null) {
    const declared = Number(headerLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, error: jsonError(413, "PAYLOAD_TOO_LARGE", "Request body exceeds size limit") };
    }
  }

  if (!req.body) {
    return { ok: true, text: "" };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, error: jsonError(413, "PAYLOAD_TOO_LARGE", "Request body exceeds size limit") };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, error: jsonError(400, "INVALID_BODY", "Unable to read request body") };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder("utf-8", { fatal: false }).decode(merged) };
}

export async function readBoundedJson<T = unknown>(
  req: NextRequest,
  maxBytes = 64 * 1024,
  options?: { allowEmpty?: boolean }
): Promise<{ ok: true; data: T } | { ok: false; error: NextResponse }> {
  const raw = await readBoundedText(req, maxBytes);
  if (!raw.ok) return raw;

  if (!raw.text.trim()) {
    if (options?.allowEmpty) {
      return { ok: true, data: undefined as T };
    }
    return { ok: false, error: jsonError(400, "INVALID_JSON", "Request body cannot be empty") };
  }

  try {
    return { ok: true, data: JSON.parse(raw.text) as T };
  } catch {
    return { ok: false, error: jsonError(400, "INVALID_JSON", "Malformed JSON request body") };
  }
}

export async function enforceRateLimit(
  key: string,
  limit = 60,
  windowMs = 60_000
): Promise<NextResponse | null> {
  const res = await defaultRateLimiter.consume(key, limit, windowMs);
  if (!res.allowed) {
    return jsonError(429, "RATE_LIMITED", "Too many requests; please wait a moment");
  }
  return null;
}

export function getClientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "127.0.0.1"
  );
}

export async function requireMiniAppUser(req: NextRequest) {
  const env = getEnv();
  const prisma = getPrisma();
  const rawInitData = req.headers.get("x-telegram-init-data") ?? "";

  try {
    const verified = verifyTelegramInitData(rawInitData, env.BOT_TOKEN, {
      maxAgeSeconds: env.MINIAPP_INITDATA_MAX_AGE_SECONDS
    });
    if (!isHostedTester(verified.telegramId, env)) {
      return {
        error: jsonError(
          403,
          "STAGING_ACCESS_DENIED",
          "This private test store is available to approved testers only."
        ),
        user: null
      };
    }
    const user = await upsertTelegramUser(prisma, verified);
    if (user.isBlocked) {
      return {
        error: jsonError(403, "USER_BLOCKED", user.blockReason ?? "Account suspended"),
        user: null
      };
    }
    return { error: null, user };
  } catch (err) {
    // Strictly non-production explicit dev bypass ONLY if opted in
    if (
      env.NODE_ENV !== "production" &&
      env.ALLOW_DEV_INITDATA_BYPASS &&
      req.headers.get("x-dev-telegram-id")
    ) {
      const devTgId = req.headers.get("x-dev-telegram-id")!;
      const user = await upsertTelegramUser(prisma, {
        telegramId: devTgId,
        username: "dev_customer",
        firstName: "Dev",
        lastName: "Customer"
      });
      if (user.isBlocked) {
        return {
          error: jsonError(403, "USER_BLOCKED", user.blockReason ?? "Account suspended"),
          user: null
        };
      }
      return { error: null, user };
    }

    const msg = err instanceof TelegramAuthError ? err.message : "Unauthorized Telegram session";
    const code = err instanceof TelegramAuthError ? err.code : "UNAUTHORIZED";
    return { error: jsonError(401, code, msg), user: null };
  }
}

export async function getAdminSessionFromRequest(
  req?: NextRequest
): Promise<AdminSessionPayload | null> {
  const env = getEnv();
  if (env.TINDIOVAULT_HOSTED_TEST) return null;
  let token: string | undefined;
  if (req) {
    token = req.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value;
  } else {
    const store = await cookies();
    token = store.get(ADMIN_SESSION_COOKIE_NAME)?.value;
  }
  return verifyAdminSessionToken(token, env.ADMIN_SESSION_SECRET);
}

export async function requireAdminSession(
  req: NextRequest,
  permission?: AdminPermission
): Promise<
  | { error: NextResponse; session: null }
  | { error: null; session: AdminSessionPayload }
> {
  const session = await getAdminSessionFromRequest(req);
  if (!session) {
    return {
      error: jsonError(401, "UNAUTHORIZED", "Admin authentication required"),
      session: null
    };
  }

  const prisma = getPrisma();
  const dbAdmin = await prisma.adminUser.findUnique({
    where: { id: session.sub },
    select: { isActive: true, role: true }
  });
  if (!dbAdmin || !dbAdmin.isActive) {
    return {
      error: jsonError(401, "SESSION_REVOKED", "Admin account is inactive or disabled"),
      session: null
    };
  }

  if (permission) {
    try {
      assertPermission(dbAdmin.role, permission);
    } catch (err) {
      return {
        error: jsonError(
          403,
          "FORBIDDEN",
          err instanceof ForbiddenError ? err.message : "Forbidden"
        ),
        session: null
      };
    }
  }

  return { error: null, session: { ...session, role: dbAdmin.role } };
}
