import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import {
  ADMIN_SESSION_COOKIE_NAME,
  ForbiddenError,
  TelegramAuthError,
  assertPermission,
  consumeP08Rate,
  getEnv,
  isHostedTester,
  isAdminAccessDisabled,
  redactString,
  upsertTelegramUser,
  resolveP08Session,
  verifyTelegramInitData,
  type AdminPermission,
  type AdminSessionPayload
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { checkP08AdminOrigin } from "./p08-admin-origin";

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
  try {
    const wait = await consumeP08Rate(key, limit, windowMs);
    if (wait > 0) {
      const res = jsonError(429, "RATE_LIMITED", "Too many requests; please wait a moment");
      res.headers.set("Retry-After", String(Math.ceil(wait / 1000)));
      return res;
    }
    return null;
  } catch {
    const res = jsonError(503, "RATE_LIMIT_UNAVAILABLE", "Request protection temporarily unavailable");
    res.headers.set("Retry-After", "5");
    return res;
  }
}

// No trust in caller-supplied proxy headers. Keep compatibility only if other
// callers use this export; do not use this value for authentication or quotas.
export function getClientIp(_req: NextRequest): string { return "unverified"; }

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
  if (isAdminAccessDisabled(env)) return null;
  let token: string | undefined;
  if (req) {
    token = req.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value;
  } else {
    const store = await cookies();
    token = store.get(ADMIN_SESSION_COOKIE_NAME)?.value;
  }
  return resolveP08Session(getPrisma(), token);
}

export async function requireAdminSession(
  req: NextRequest,
  permission?: AdminPermission
): Promise<
  | { error: NextResponse; session: null }
  | { error: null; session: AdminSessionPayload }
> {
  if (isAdminAccessDisabled()) return {error:jsonError(404,"NOT_FOUND","Not found"),session:null};
  if (!checkP08AdminOrigin(req)) return {error:jsonError(403,"CSRF_ORIGIN","Request origin not permitted"),session:null};
  const globalLimit=await enforceRateLimit("admin:api:global",1200,60_000);
  if(globalLimit)return {error:globalLimit,session:null};
  let session: AdminSessionPayload | null;
  try { session=await getAdminSessionFromRequest(req); }
  catch {return {error:jsonError(503,"SESSION_UNAVAILABLE","Session verification temporarily unavailable"),session:null};}
  if(!session)return {error:jsonError(401,"UNAUTHORIZED","Admin authentication required"),session:null};
  const write=!["GET","HEAD","OPTIONS"].includes(req.method);
  const limited=await enforceRateLimit(`admin:api:${write?"write":"read"}:${session.sub}`,write?90:300,60_000);
  if(limited)return {error:limited,session:null};
  if(permission){try{assertPermission(session.role,permission);}catch(err){return {error:jsonError(403,"FORBIDDEN",err instanceof ForbiddenError?err.message:"Forbidden"),session:null};}}
  return {error:null,session};
}
