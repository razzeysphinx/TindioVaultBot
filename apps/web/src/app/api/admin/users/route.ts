import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@tindiovault/core";
import { getPrisma, hashAdminPassword } from "@tindiovault/db";
import { NO_STORE_HEADERS, jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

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

  return NextResponse.json({ ok: true, users }, { headers: NO_STORE_HEADERS });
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
    const rawBody = await readBoundedJson(req, 32 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = createAdminSchema.parse(rawBody.data);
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

    return NextResponse.json({ ok: true, user: created }, { headers: NO_STORE_HEADERS });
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
    const rawBody = await readBoundedJson(req, 16 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = patchAdminSchema.parse(rawBody.data);
    const prisma = getPrisma();
    return await prisma.$transaction(async tx => {
    // Ordered locks serialize demotion/disable operations, including concurrent SUPER_ADMIN requests.
    await tx.$queryRaw`SELECT "id" FROM "AdminUser" WHERE "role" = 'SUPER_ADMIN' ORDER BY "id" FOR UPDATE`;
    const operator=await tx.adminUser.findUnique({where:{id:auth.session.sub},select:{role:true,isActive:true}});
    if(!operator?.isActive||operator.role!=="SUPER_ADMIN")return jsonError(403,"FORBIDDEN","Operator permission changed");
    const existing = await tx.adminUser.findUnique({
      where: { id: body.userId },
      select: { id: true, role: true, isActive: true }
    });
    if (!existing) {
      return jsonError(404, "ADMIN_USER_NOT_FOUND", "Admin operator not found");
    }
    if (
      body.userId === auth.session.sub &&
      (body.isActive === false || (body.role !== undefined && body.role !== existing.role))
    ) {
      return jsonError(409, "SELF_MODIFICATION_BLOCKED", "Operators cannot disable or change their own role");
    }
    if (
      existing.role === "SUPER_ADMIN" &&
      existing.isActive &&
      (body.isActive === false || (body.role !== undefined && body.role !== "SUPER_ADMIN"))
    ) {
      const remainingSuperAdmins = await tx.adminUser.count({
        where: { role: "SUPER_ADMIN", isActive: true, id: { not: existing.id } }
      });
      if (remainingSuperAdmins === 0) {
        return jsonError(409, "LAST_SUPER_ADMIN_REQUIRED", "At least one active SUPER_ADMIN operator must remain");
      }
    }
    const updated = await tx.adminUser.update({
      where: { id: body.userId },
      data: {
        ...(body.role !== undefined ? { role: body.role } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {})
      },
      select: { id: true, email: true, name: true, role: true, isActive: true }
    });

    await recordAuditLog(tx, {
      actorType: "ADMIN",
      actorId: auth.session.sub,
      actorRole: auth.session.role,
      action: "ADMIN_USER_UPDATED",
      targetType: "AdminUser",
      targetId: updated.id,
      details: { role: updated.role, isActive: updated.isActive }
    });

    return NextResponse.json({ ok: true, user: updated }, { headers: NO_STORE_HEADERS });
    });
  } catch (err) {
    return jsonError(400, "ADMIN_UPDATE_ERROR", err instanceof Error ? err.message : "Failed");
  }
}
