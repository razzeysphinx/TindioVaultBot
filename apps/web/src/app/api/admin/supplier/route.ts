import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  MockStockLaraAdapter,
  createSupplierAdapter,
  getEnv,
  recordAuditLog,
  syncCatalogFromSupplier
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import {
  NO_STORE_HEADERS,
  enforceRateLimit,
  jsonError,
  readBoundedJson,
  requireAdminSession
} from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "supplier:read");
  if (auth.error) return auth.error;

  const env = getEnv();
  const adapter = createSupplierAdapter();
  const prisma = getPrisma();

  const [
    balance,
    syncLogs,
    cursorRow,
    heartbeat,
    settings,
    manualPendingCount,
    uncertainCount
  ] = await Promise.all([
    adapter.mode === "mock"
      ? adapter.getBalance().catch(() => null)
      : prisma.supplierSyncLog
          .findFirst({
            where: {
              adapterMode: "http",
              status: "SUCCEEDED",
              supplierBalanceUsd: { not: null },
              finishedAt: { not: null }
            },
            orderBy: { finishedAt: "desc" },
            select: { supplierBalanceUsd: true, finishedAt: true }
          })
          .then((row) =>
            row?.finishedAt && row.supplierBalanceUsd !== null
              ? {
                  availableBalanceUsd: Number(row.supplierBalanceUsd),
                  currency: "USD",
                  updatedAt: row.finishedAt
                }
              : null
          ),
    prisma.supplierSyncLog.findMany({ orderBy: { startedAt: "desc" }, take: 15,
      select: { id: true, adapterMode: true, status: true, productsSynced: true,
        productsCreated: true, productsUpdated: true, startedAt: true, finishedAt: true }
    }),
    prisma.supplierSyncCursor.findUnique({ where: { id: "stock-lara" } }),
    prisma.workerHeartbeat.findUnique({ where: { id: "worker-primary" } }),
    prisma.businessSetting.findUnique({ where: { id: "default" } }),
    prisma.order.count({ where: { status: "SUPPLIER_PROCESSING" } }),
    prisma.order.count({ where: { status: "UNCERTAIN" } })
  ]);

  return NextResponse.json({
    ok: true,
    health: { ...adapter.getHealth(), lastError: null },
    balance,
    syncLogs,
    syncCursor: cursorRow
      ? { cursor: cursorRow.cursor.toString(), lastPolledAt: cursorRow.lastPolledAt }
      : null,
    workerHeartbeat: heartbeat
      ? {
          lastSeenAt: heartbeat.lastSeenAt,
          healthy: Date.now() - heartbeat.lastSeenAt.getTime() <= 120_000
        }
      : { lastSeenAt: null, healthy: false },
    counts: { manualPendingCount, uncertainCount },
    gates: {
      adapterMode: env.SUPPLIER_ADAPTER_MODE,
      docsVerified: env.SUPPLIER_API_DOCS_VERIFIED,
      contractConfirmed: env.SUPPLIER_LIVE_CONTRACT_CONFIRMED,
      catalogCompleteConfirmed: env.SUPPLIER_CATALOG_COMPLETE_CONFIRMED,
      currency: env.SUPPLIER_CURRENCY || "UNCONFIRMED",
      balancePathConfigured: Boolean(env.SUPPLIER_BALANCE_JSON_PATH),
      connectionConfigured: Boolean(
        env.SUPPLIER_CONNECTION_CODE || (env.SUPPLIER_API_BASE_URL && env.SUPPLIER_API_KEY)
      ),
      livePaymentsEnabled: Boolean(env.ENABLE_LIVE_PAYMENTS && settings?.livePaymentsEnabled),
      liveSupplierPurchasesEnabled: Boolean(
        env.ENABLE_LIVE_SUPPLIER_PURCHASES && settings?.liveSupplierPurchasesEnabled
      )
    }
  }, { headers: { "Cache-Control": "private, no-store" } });
}

const actionSchema = z.object({
  action: z.enum(["sync", "test_connection", "pause_sales", "set_mock_fault_mode"]),
  faultMode: z
    .enum([
      "normal",
      "outage",
      "out_of_stock",
      "uncertain_timeout",
      "uncertain_then_reconcile_fulfilled",
      "uncertain_then_reconcile_failed",
      "low_balance"
    ])
    .optional()
});

export async function POST(req: NextRequest) {
  const auth = await requireAdminSession(req, "supplier:sync");
  if (auth.error) return auth.error;
  const limited = await enforceRateLimit(`admin_supplier:${auth.session.sub}`, 20, 60_000);
  if (limited) return limited;

  try {
    const rawBody = await readBoundedJson(req, 16 * 1024, { allowEmpty: true });
    if (!rawBody.ok) return rawBody.error;
    const parsed = actionSchema.safeParse(rawBody.data ?? null);
    if (!parsed.success) return jsonError(400, "INVALID_SUPPLIER_ACTION", "Choose a valid supplier action.");
    const body = parsed.data;
    const adapter = createSupplierAdapter();
    const env = getEnv();
    const prisma = getPrisma();

    if (body.action === "test_connection") {
      const result = await adapter.authenticate();
      await recordAuditLog(prisma, {
        actorType: "ADMIN",
        actorId: auth.session.sub,
        actorRole: auth.session.role,
        action: "SUPPLIER_TEST_CONNECTION",
        targetType: "SupplierAdapter",
        targetId: adapter.mode,
        details: { ok: result.ok }
      });
      return NextResponse.json({ ok: result.ok, connection: result }, { headers: NO_STORE_HEADERS });
    }

    if (body.action === "pause_sales") {
      await prisma.businessSetting.update({
        where: { id: "default" },
        data: { livePaymentsEnabled: false, updatedByAdminId: auth.session.sub }
      });
      await recordAuditLog(prisma, {
        actorType: "ADMIN",
        actorId: auth.session.sub,
        actorRole: auth.session.role,
        action: "EMERGENCY_SALES_PAUSED",
        targetType: "BusinessSetting",
        targetId: "default"
      });
      return NextResponse.json({ ok: true, paused: true }, { headers: NO_STORE_HEADERS });
    }

    if (body.action === "set_mock_fault_mode") {
      if (env.NODE_ENV === "production" || !(adapter instanceof MockStockLaraAdapter)) {
        return jsonError(400, "MOCK_ONLY", "Fault simulation is only available in mock non-prod mode");
      }
      adapter.setFaultMode(body.faultMode ?? "normal");
      return NextResponse.json({ ok: true, faultMode: body.faultMode ?? "normal" }, { headers: NO_STORE_HEADERS });
    }

    // In live/BullMQ mode enqueue onto serialized supplier sync queue; keep direct sync in mock mode
    if (env.QUEUE_MODE === "bullmq" && env.SUPPLIER_ADAPTER_MODE === "http") {
      const { getSupplierSyncQueue } = await import("@tindiovault/worker");
      await getSupplierSyncQueue().add("catalog-sync", { type: "catalog-sync" });
      return NextResponse.json({
        ok: true,
        queued: true,
        message: "Live catalog sync queued onto serialized supplier worker"
      }, { headers: NO_STORE_HEADERS });
    }

    const result = await syncCatalogFromSupplier(prisma, adapter, {
      actorType: "ADMIN",
      actorId: auth.session.sub,
      actorRole: auth.session.role
    });
    return NextResponse.json({ ok: true, result }, { headers: NO_STORE_HEADERS });
  } catch {
    return jsonError(502, "SUPPLIER_ERROR", "Supplier request failed; see sanitized operational logs");
  }
}
