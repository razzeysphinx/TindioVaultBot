import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getEnv, recordAuditLog } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, jsonError, readBoundedJson, requireAdminSession } from "@/lib/server-auth";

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
      supplierApiDocsVerified: env.SUPPLIER_API_DOCS_VERIFIED,
      supplierLiveContractConfirmed: env.SUPPLIER_LIVE_CONTRACT_CONFIRMED,
      supplierCatalogCompleteConfirmed: env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED,
      supplierCurrency: env.SUPPLIER_CURRENCY || "UNCONFIRMED",
      queueMode: env.QUEUE_MODE
    }
  }, { headers: NO_STORE_HEADERS });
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
    const rawBody = await readBoundedJson(req, 32 * 1024);
    if (!rawBody.ok) return rawBody.error;
    const body = updateSettingsSchema.parse(rawBody.data);
    const env = getEnv();
    const prisma = getPrisma();
    const current = await prisma.businessSetting.findUnique({ where: { id: "default" } });

    if (body.termsText !== undefined && body.termsText !== current?.termsText) {
      return jsonError(409, "TERMS_VERSION_REQUIRED", "Terms changes require a versioned publication and acceptance workflow.");
    }
    // Even an unchanged value should not be written back from a stale form.
    const { termsText: _unchangedTermsText, ...settingsPatch } = body;
    void _unchangedTermsText;

    const nextLiveSupplier =
      body.liveSupplierPurchasesEnabled ?? current?.liveSupplierPurchasesEnabled ?? false;
    const nextFx = body.supplierFxToUsd ?? Number(current?.supplierFxToUsd ?? 1);

    if (body.liveSupplierPurchasesEnabled) {
      if (
        !env.ENABLE_LIVE_SUPPLIER_PURCHASES ||
        !env.SUPPLIER_API_DOCS_VERIFIED ||
        !env.SUPPLIER_LIVE_CONTRACT_CONFIRMED ||
        !env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED ||
        env.SUPPLIER_CURRENCY !== "USD" ||
        env.SUPPLIER_ADAPTER_MODE !== "http" ||
        nextFx !== 1
      ) {
        return jsonError(
          400,
          "ENV_GATE_LOCKED",
          "Cannot enable live supplier purchases until all environment gates, verified contract, USD currency, and FX=1 are satisfied"
        );
      }
    }

    if (body.livePaymentsEnabled) {
      if (
        !env.ENABLE_LIVE_PAYMENTS ||
        !env.ENABLE_LIVE_SUPPLIER_PURCHASES ||
        !nextLiveSupplier ||
        env.SUPPLIER_ADAPTER_MODE !== "http" ||
        env.QUEUE_MODE !== "bullmq" ||
        !env.SUPPLIER_API_DOCS_VERIFIED ||
        !env.SUPPLIER_LIVE_CONTRACT_CONFIRMED ||
        !env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED ||
        env.SUPPLIER_CURRENCY !== "USD" ||
        nextFx !== 1
      ) {
        return jsonError(
          400,
          "ENV_GATE_LOCKED",
          "Cannot enable live payments while any supplier, queue, or environment safety gate is false"
        );
      }

      const lastSync = await prisma.supplierSyncLog.findFirst({
        where: { adapterMode: "http", status: "SUCCEEDED" },
        orderBy: { startedAt: "desc" }
      });
      if (
        !lastSync?.finishedAt ||
        Date.now() - lastSync.finishedAt.getTime() > env.SUPPLIER_MAX_CATALOG_AGE_SECONDS * 1000
      ) {
        return jsonError(
          400,
          "CATALOG_STALE",
          "Cannot enable live payments without a fresh succeeded live catalog sync"
        );
      }
    }

    const updated = await prisma.businessSetting.update({
      where: { id: "default" },
      data: {
        ...settingsPatch,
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
      details: settingsPatch
    });

    return NextResponse.json({ ok: true, settings: updated }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(400, "SETTINGS_ERROR", err instanceof Error ? err.message : "Invalid settings");
  }
}
