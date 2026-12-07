import { NextResponse, type NextRequest } from "next/server";
import { createSupplierAdapter, getEnv, isLivePaymentsEnabled, pingSharedQuotaRedis } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, getAdminSessionFromRequest } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const prisma = getPrisma();
  const env = getEnv();

  try {
    await prisma.$queryRaw`SELECT 1`;
    if (env.QUEUE_MODE === "bullmq") {
      await pingSharedQuotaRedis(env.REDIS_URL);
    }
    const adminSession = await getAdminSessionFromRequest(req);

    // Public liveness stays minimal — no upstream details, balances, or raw error info
    if (!adminSession) {
      return NextResponse.json(
        {
          ok: true,
          service: "tindiovault-web",
          timestamp: new Date().toISOString()
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const adapter = createSupplierAdapter();
    const [settings, heartbeat, lastSync, liveReady] = await Promise.all([
      prisma.businessSetting.findUnique({
        where: { id: "default" },
        select: { livePaymentsEnabled: true, liveSupplierPurchasesEnabled: true }
      }),
      prisma.workerHeartbeat.findUnique({ where: { id: "worker-primary" } }),
      prisma.supplierSyncLog.findFirst({ orderBy: { startedAt: "desc" } }),
      isLivePaymentsEnabled(prisma)
    ]);

    return NextResponse.json({
      ok: true,
      service: "tindiovault-web",
      environment: env.NODE_ENV,
      queueMode: env.QUEUE_MODE,
      supplierAdapter: adapter.getHealth(),
      livePaymentsReady: liveReady,
      livePaymentsEnabled: Boolean(env.ENABLE_LIVE_PAYMENTS && settings?.livePaymentsEnabled),
      liveSupplierPurchasesEnabled: Boolean(
        env.ENABLE_LIVE_SUPPLIER_PURCHASES && settings?.liveSupplierPurchasesEnabled
      ),
      workerHeartbeat: heartbeat
        ? {
            lastSeenAt: heartbeat.lastSeenAt,
            healthy: Date.now() - heartbeat.lastSeenAt.getTime() <= 120_000
          }
        : { lastSeenAt: null, healthy: false },
      latestSync: lastSync
        ? {
            status: lastSync.status,
            finishedAt: lastSync.finishedAt,
            productsSynced: lastSync.productsSynced
          }
        : null,
      timestamp: new Date().toISOString()
    }, { headers: NO_STORE_HEADERS });
  } catch {
    return NextResponse.json(
      { ok: false, service: "tindiovault-web", error: "Readiness check failed" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}
