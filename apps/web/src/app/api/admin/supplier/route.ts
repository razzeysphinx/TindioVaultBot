import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  MockStockLaraAdapter,
  createSupplierAdapter,
  getEnv,
  syncCatalogFromSupplier
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireAdminSession } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession(req, "supplier:read");
  if (auth.error) return auth.error;

  const adapter = createSupplierAdapter();
  const prisma = getPrisma();

  const [balance, syncLogs] = await Promise.all([
    adapter.getBalance().catch(() => null),
    prisma.supplierSyncLog.findMany({ orderBy: { startedAt: "desc" }, take: 15 })
  ]);

  return NextResponse.json({
    ok: true,
    health: adapter.getHealth(),
    balance,
    syncLogs
  });
}

const actionSchema = z.object({
  action: z.enum(["sync", "set_mock_fault_mode"]),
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

  try {
    const body = actionSchema.parse(await req.json().catch(() => ({ action: "sync" })));
    const adapter = createSupplierAdapter();

    if (body.action === "set_mock_fault_mode") {
      const env = getEnv();
      if (env.NODE_ENV === "production" || !(adapter instanceof MockStockLaraAdapter)) {
        return jsonError(400, "MOCK_ONLY", "Fault simulation is only available in mock non-prod mode");
      }
      adapter.setFaultMode(body.faultMode ?? "normal");
      return NextResponse.json({ ok: true, faultMode: body.faultMode ?? "normal" });
    }

    const result = await syncCatalogFromSupplier(getPrisma(), adapter, {
      actorType: "ADMIN",
      actorId: auth.session.sub,
      actorRole: auth.session.role
    });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return jsonError(502, "SUPPLIER_ERROR", err instanceof Error ? err.message : "Supplier error");
  }
}
