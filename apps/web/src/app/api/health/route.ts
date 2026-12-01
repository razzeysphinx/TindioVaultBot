import { NextResponse } from "next/server";
import { createSupplierAdapter, getEnv } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";

export async function GET() {
  const env = getEnv();
  const prisma = getPrisma();
  const adapter = createSupplierAdapter();

  try {
    await prisma.$queryRaw`SELECT 1`;
    const settings = await prisma.businessSetting.findUnique({
      where: { id: "default" },
      select: { livePaymentsEnabled: true, liveSupplierPurchasesEnabled: true }
    });

    return NextResponse.json({
      ok: true,
      service: "tindiovault-web",
      environment: env.NODE_ENV,
      supplierAdapter: adapter.getHealth(),
      livePaymentsEnabled: Boolean(env.ENABLE_LIVE_PAYMENTS && settings?.livePaymentsEnabled),
      liveSupplierPurchasesEnabled: Boolean(
        env.ENABLE_LIVE_SUPPLIER_PURCHASES && settings?.liveSupplierPurchasesEnabled
      ),
      timestamp: new Date().toISOString()
    });
  } catch {
    return NextResponse.json(
      { ok: false, service: "tindiovault-web", error: "Database connectivity check failed" },
      { status: 503 }
    );
  }
}
