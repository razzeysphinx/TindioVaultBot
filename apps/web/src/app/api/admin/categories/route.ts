import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

const categorySchema = z.object({
  id: z.string().optional(),
  slug: z.string().min(2).max(64).regex(/^[a-z0-9-]+$/),
  name: z.string().min(2).max(80),
  description: z.string().max(240).optional().nullable(),
  icon: z.string().max(32).optional(),
  sortOrder: z.number().int().min(0).max(999).default(10),
  isActive: z.boolean().default(true)
});

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "catalog:read");
  if (auth.error) return auth.error;

  const categories = await getPrisma().category.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: { _count: { select: { products: true } } }
  });

  return NextResponse.json({ ok: true, categories }, { headers: NO_STORE_HEADERS });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminSession(req, "catalog:write");
  if (auth.error) return auth.error;

  try {
    const rawBody = await readBoundedJson(req, 16 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = categorySchema.parse(rawBody.data);
    const prisma = getPrisma();
    const category = body.id
      ? await prisma.category.update({
          where: { id: body.id },
          data: {
            slug: body.slug,
            name: body.name,
            description: body.description ?? null,
            icon: body.icon ?? "vault",
            sortOrder: body.sortOrder,
            isActive: body.isActive
          }
        })
      : await prisma.category.create({
          data: {
            slug: body.slug,
            name: body.name,
            description: body.description ?? null,
            icon: body.icon ?? "vault",
            sortOrder: body.sortOrder,
            isActive: body.isActive
          }
        });

    await recordAuditLog(prisma, {
      actorType: "ADMIN",
      actorId: auth.session.sub,
      actorRole: auth.session.role,
      action: body.id ? "CATEGORY_UPDATED" : "CATEGORY_CREATED",
      targetType: "Category",
      targetId: category.id,
      details: { slug: category.slug, name: category.name }
    });

    return NextResponse.json({ ok: true, category }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(400, "CATEGORY_ERROR", err instanceof Error ? err.message : "Invalid category");
  }
}
