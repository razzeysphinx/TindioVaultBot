import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@tindiovault/core";
import { getPrisma, hashAdminPassword } from "@tindiovault/db";
import { jsonError, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "admin_users:manage");
  if (auth.error) return auth.error;

  const users = await getPrisma().adminUser.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true
    }
  });

  return NextResponse.json({ ok: true, users });
}

const createAdminSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(80),
  password: z.string().min(10).max(128),
  role: z.enum(["SUPER_ADMIN", "OPS_MANAGER", "SUPPORT_AGENT", "ANALYST"])
});

export async function POST(req: NextRequest) {
  const auth = await requireAdminSession(req, "admin_users:manage");
  if (auth.error) return auth.error;

  try {
    const body = createAdminSchema.parse(await req.json());
    const prisma = getPrisma();
    const created = await prisma.adminUser.create({
      data: {
        email: body.email.toLowerCase().trim(),
        name: body.name.trim(),
        passwordHash: hashAdminPassword(body.password),
        role: body.role,
        isActive: true
      },
      select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true }
    });

    await recordAuditLog(prisma, {
      actorType: "ADMIN",
      actorId: auth.session.sub,
      actorRole: auth.session.role,
      action: "ADMIN_USER_CREATED",
      targetType: "AdminUser",
      targetId: created.id,
      details: { email: created.email, role: created.role }
    });

    return NextResponse.json({ ok: true, user: created });
  } catch (err) {
    return jsonError(400, "ADMIN_CREATE_ERROR", err instanceof Error ? err.message : "Failed");
  }
}

const patchAdminSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(["SUPER_ADMIN", "OPS_MANAGER", "SUPPORT_AGENT", "ANALYST"]).optional(),
  isActive: z.boolean().optional()
});

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminSession(req, "admin_users:manage");
  if (auth.error) return auth.error;

  try {
    const body = patchAdminSchema.parse(await req.json());
    const prisma = getPrisma();
    const updated = await prisma.adminUser.update({
      where: { id: body.userId },
      data: {
        ...(body.role !== undefined ? { role: body.role } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {})
      },
      select: { id: true, email: true, name: true, role: true, isActive: true }
    });

    await recordAuditLog(prisma, {
      actorType: "ADMIN",
      actorId: auth.session.sub,
      actorRole: auth.session.role,
      action: "ADMIN_USER_UPDATED",
      targetType: "AdminUser",
      targetId: updated.id,
      details: { role: updated.role, isActive: updated.isActive }
    });

    return NextResponse.json({ ok: true, user: updated });
  } catch (err) {
    return jsonError(400, "ADMIN_UPDATE_ERROR", err instanceof Error ? err.message : "Failed");
  }
}
