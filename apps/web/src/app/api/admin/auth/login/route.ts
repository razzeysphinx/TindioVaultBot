import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  ADMIN_SESSION_COOKIE_NAME,
  getEnv,
  getRolePermissions,
  recordAuditLog,
  signAdminSessionToken,
  verifyAdminPassword
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { enforceRateLimit, getClientIp, jsonError, readBoundedJson } from "@/lib/server-auth";

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(6).max(128)
});

export async function POST(req: NextRequest) {
  if (getEnv().TINDIOVAULT_HOSTED_TEST) {
    return jsonError(404, "NOT_FOUND", "Not found");
  }
  const ip = getClientIp(req);
  const limited = await enforceRateLimit(`admin_login:${ip}`, 15, 60_000);
  if (limited) return limited;

  try {
    const rawBody = await readBoundedJson(req, 16 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = loginSchema.parse(rawBody.data);
    const prisma = getPrisma();
    const env = getEnv();

    const admin = await prisma.adminUser.findUnique({
      where: { email: body.email.toLowerCase().trim() }
    });

    if (!admin || !admin.isActive || !verifyAdminPassword(body.password, admin.passwordHash)) {
      await recordAuditLog(prisma, {
        actorType: "ADMIN",
        actorId: body.email,
        action: "ADMIN_LOGIN_FAILED",
        targetType: "AdminUser",
        targetId: body.email,
        ipAddress: ip
      });
      return jsonError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    await prisma.adminUser.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() }
    });

    await recordAuditLog(prisma, {
      actorType: "ADMIN",
      actorId: admin.id,
      actorRole: admin.role,
      action: "ADMIN_LOGIN_SUCCESS",
      targetType: "AdminUser",
      targetId: admin.id,
      ipAddress: ip
    });

    const token = signAdminSessionToken(
      { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      env.ADMIN_SESSION_SECRET
    );

    const res = NextResponse.json({
      ok: true,
      admin: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: admin.role,
        permissions: getRolePermissions(admin.role)
      }
    });

    res.cookies.set(ADMIN_SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 12
    });

    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch (err) {
    return jsonError(400, "LOGIN_ERROR", err instanceof Error ? err.message : "Invalid request");
  }
}
