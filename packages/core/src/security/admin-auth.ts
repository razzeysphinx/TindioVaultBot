import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import type { AdminRole } from "@tindiovault/db";

export interface AdminSessionPayload {
  sub: string;
  email: string;
  name: string;
  role: AdminRole;
  iat: number;
  exp: number;
}

export const ADMIN_SESSION_COOKIE_NAME = "tv_admin_session";

export function verifyAdminPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const salt = parts[1];
  const expectedHex = parts[2];
  if (!salt || !expectedHex) return false;

  const actualBuf = scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function signAdminSessionToken(
  user: { id: string; email: string; name: string; role: AdminRole },
  secret: string,
  ttlSeconds = 60 * 60 * 12
): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: AdminSessionPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    iat: now,
    exp: now + ttlSeconds
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

export function verifyAdminSessionToken(
  token: string | undefined | null,
  secret: string
): AdminSessionPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  const expectedSig = createHmac("sha256", secret).update(encodedPayload).digest("base64url");
  const actualBuf = Buffer.from(signature, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    ) as AdminSessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.sub || !parsed.role || parsed.exp <= now) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
