import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  ForbiddenError,
  assertPermission,
  redactString,
  adminSetProductAuthorization,
  adminUpdateProductPricing
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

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
    const rawBody = await readBoundedJson(req, 32 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = updateProductSchema.parse(rawBody.data);
    const authorizationWrite = body.resaleAuthorized !== undefined || body.isActive !== undefined || body.authorizationNote !== undefined;
    const pricingWrite = body.markupType !== undefined || body.markupPercentage !== undefined ||
      body.markupFixedXtr !== undefined || body.manualSellingPriceXtr !== undefined ||
      body.isFeatured !== undefined || body.lowStockThreshold !== undefined ||
      body.supplierStock !== undefined || body.autoSyncPrice !== undefined || body.autoSyncStock !== undefined;

    // Check all requested permissions before fetching the record or mutating anything.
    if (authorizationWrite) assertPermission(auth.session.role, "resale_auth:toggle");
    if (pricingWrite) assertPermission(auth.session.role, "pricing:write");
    if (!authorizationWrite && !pricingWrite) return jsonError(400, "EMPTY_PRODUCT_UPDATE", "Choose a supported product update.");
    if (authorizationWrite && pricingWrite) return jsonError(400, "SEPARATE_PRODUCT_ACTIONS", "Submit authorization or visibility separately from pricing and stock.");
    if (body.authorizationNote !== undefined && body.resaleAuthorized === undefined && body.isActive === undefined) {
      return jsonError(400, "AUTHORIZATION_ACTION_REQUIRED", "An authorization note must accompany an authorization or visibility action.");
    }
    if (body.resaleAuthorized === true && body.isActive === true) {
      return jsonError(400, "SEPARATE_PUBLICATION", "Authorize the product first, then publish it separately.");
    }
    if (body.resaleAuthorized === true && (body.authorizationNote?.trim().length ?? 0) < 3) {
      return jsonError(400, "AUTHORIZATION_EVIDENCE_REQUIRED", "Record evidence of resale authorization before authorizing.");
    }
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) return jsonError(404, "PRODUCT_NOT_FOUND", "Product not found.");
    if (body.isActive === true && !existing.resaleAuthorized) {
      return jsonError(409, "AUTHORIZATION_REQUIRED", "Authorize this product before publishing.");
    }

    let latest = existing;
    if (authorizationWrite) {
      latest = await adminSetProductAuthorization(prisma, {
        adminId: auth.session.sub,
        adminRole: auth.session.role,
        productId: id,
        resaleAuthorized: body.resaleAuthorized ?? existing.resaleAuthorized,
        isActive: body.resaleAuthorized !== undefined ? false : body.isActive ?? existing.isActive,
        authorizationNote: body.authorizationNote !== undefined
          ? redactString(body.authorizationNote.trim()) : existing.authorizationNote ?? undefined
      });
    }

    if (pricingWrite) {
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

    return NextResponse.json({ ok: true, product: {
      id: latest.id, sku: latest.sku, sellingPriceXtr: latest.sellingPriceXtr,
      resaleAuthorized: latest.resaleAuthorized, isActive: latest.isActive,
      supplierStock: latest.supplierStock, supplierStockUnlimited: latest.supplierStockUnlimited
    } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    if (err instanceof ForbiddenError) {
      return jsonError(403, "FORBIDDEN", err.message);
    }
    return jsonError(400, "PRODUCT_UPDATE_ERROR", err instanceof Error ? err.message : "Update failed");
  }
}
