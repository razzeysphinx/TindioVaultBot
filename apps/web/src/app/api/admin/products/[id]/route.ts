import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  ForbiddenError,
  adminSetProductAuthorization,
  adminUpdateProductPricing
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireAdminSession } from "@/lib/server-auth";

const updateProductSchema = z.object({
  resaleAuthorized: z.boolean().optional(),
  isActive: z.boolean().optional(),
  authorizationNote: z.string().max(300).optional(),
  markupType: z.enum(["PERCENTAGE", "FIXED_XTR", "HYBRID"]).optional(),
  markupPercentage: z.number().min(0).max(1000).optional(),
  markupFixedXtr: z.number().int().min(0).max(100000).optional(),
  manualSellingPriceXtr: z.number().int().positive().optional(),
  isFeatured: z.boolean().optional(),
  lowStockThreshold: z.number().int().min(0).max(10000).optional(),
  supplierStock: z.number().int().min(0).max(1000000).optional(),
  autoSyncPrice: z.boolean().optional(),
  autoSyncStock: z.boolean().optional()
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminSession(req, "catalog:read");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const prisma = getPrisma();

  try {
    const body = updateProductSchema.parse(await req.json());
    const existing = await prisma.product.findUniqueOrThrow({ where: { id } });

    let latest = existing;
    if (body.resaleAuthorized !== undefined || body.isActive !== undefined) {
      latest = await adminSetProductAuthorization(prisma, {
        adminId: auth.session.sub,
        adminRole: auth.session.role,
        productId: id,
        resaleAuthorized: body.resaleAuthorized ?? existing.resaleAuthorized,
        isActive: body.isActive ?? existing.isActive,
        authorizationNote: body.authorizationNote ?? existing.authorizationNote ?? undefined
      });
    }

    if (
      body.markupType !== undefined ||
      body.markupPercentage !== undefined ||
      body.markupFixedXtr !== undefined ||
      body.manualSellingPriceXtr !== undefined ||
      body.isFeatured !== undefined ||
      body.lowStockThreshold !== undefined ||
      body.supplierStock !== undefined ||
      body.autoSyncPrice !== undefined ||
      body.autoSyncStock !== undefined
    ) {
      latest = await adminUpdateProductPricing(prisma, {
        adminId: auth.session.sub,
        adminRole: auth.session.role,
        productId: id,
        markupType: body.markupType ?? latest.markupType,
        markupPercentage: body.markupPercentage ?? Number(latest.markupPercentage),
        markupFixedXtr: body.markupFixedXtr ?? latest.markupFixedXtr,
        manualSellingPriceXtr: body.manualSellingPriceXtr,
        isFeatured: body.isFeatured,
        lowStockThreshold: body.lowStockThreshold,
        supplierStock: body.supplierStock,
        autoSyncPrice: body.autoSyncPrice,
        autoSyncStock: body.autoSyncStock
      });
    }

    return NextResponse.json({ ok: true, product: latest });
  } catch (err) {
    if (err instanceof ForbiddenError) {
      return jsonError(403, "FORBIDDEN", err.message);
    }
    return jsonError(400, "PRODUCT_UPDATE_ERROR", err instanceof Error ? err.message : "Update failed");
  }
}
