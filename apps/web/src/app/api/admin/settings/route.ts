import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getEnv, recordAuditLog } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "dashboard:read");
  if (auth.error) return auth.error;

  const env = getEnv();
  const settings = await getPrisma().businessSetting.findUnique({ where: { id: "default" } });

  return NextResponse.json({
    ok: true,
    settings,
    envGates: {
      enableLivePayments: env.ENABLE_LIVE_PAYMENTS,
      enableLiveSupplierPurchases: env.ENABLE_LIVE_SUPPLIER_PURCHASES,
      supplierAdapterMode: env.SUPPLIER_ADAPTER_MODE,
      supplierApiDocsVerified: env.SUPPLIER_API_DOCS_VERIFIED
    }
  });
}

const updateSettingsSchema = z.object({
  brandName: z.string().min(2).max(60).optional(),
  supportHandle: z.string().min(2).max(60).optional(),
  termsText: z.string().min(10).max(5000).optional(),
  xtrUsdPayoutRate: z.number().positive().max(1).optional(),
  supplierFxToUsd: z.number().positive().max(100).optional(),
  defaultMarkupType: z.enum(["PERCENTAGE", "FIXED_XTR", "HYBRID"]).optional(),
  defaultMarkupPercentage: z.number().min(0).max(500).optional(),
  defaultMarkupFixedXtr: z.number().int().min(0).max(10000).optional(),
  minProfitMarginPct: z.number().min(0).max(200).optional(),
  maxAutoPriceSwingPct: z.number().min(1).max(200).optional(),
  monthlyHostingCostUsd: z.number().min(0).max(10000).optional(),
  lowSupplierBalanceUsd: z.number().min(0).max(100000).optional(),
  livePaymentsEnabled: z.boolean().optional(),
  liveSupplierPurchasesEnabled: z.boolean().optional()
});

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminSession(req, "settings:write");
  if (auth.error) return auth.error;

  try {
    const body = updateSettingsSchema.parse(await req.json());
    const env = getEnv();

    if (body.livePaymentsEnabled && !env.ENABLE_LIVE_PAYMENTS) {
      return jsonError(
        400,
        "ENV_GATE_LOCKED",
        "Cannot enable live payments while ENABLE_LIVE_PAYMENTS=false in environment"
      );
    }

    if (
      body.liveSupplierPurchasesEnabled &&
      (!env.ENABLE_LIVE_SUPPLIER_PURCHASES || !env.SUPPLIER_API_DOCS_VERIFIED)
    ) {
      return jsonError(
        400,
        "ENV_GATE_LOCKED",
        "Cannot enable live supplier purchases while ENABLE_LIVE_SUPPLIER_PURCHASES=false or SUPPLIER_API_DOCS_VERIFIED=false"
      );
    }

    const prisma = getPrisma();
    const updated = await prisma.businessSetting.update({
      where: { id: "default" },
      data: {
        ...body,
        updatedByAdminId: auth.session.sub
      }
    });

    await recordAuditLog(prisma, {
      actorType: "ADMIN",
      actorId: auth.session.sub,
      actorRole: auth.session.role,
      action: "BUSINESS_SETTINGS_UPDATED",
      targetType: "BusinessSetting",
      targetId: "default",
      details: body
    });

    return NextResponse.json({ ok: true, settings: updated });
  } catch (err) {
    return jsonError(400, "SETTINGS_ERROR", err instanceof Error ? err.message : "Invalid settings");
  }
}
