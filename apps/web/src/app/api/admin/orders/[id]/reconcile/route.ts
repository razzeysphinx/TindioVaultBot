import { NextResponse, type NextRequest } from "next/server";
import { createSupplierAdapter, reconcileOrderWithSupplier } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireAdminSession } from "@/lib/server-auth";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminSession(req, "orders:reconcile");
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const result = await reconcileOrderWithSupplier(getPrisma(), createSupplierAdapter(), id);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return jsonError(
      400,
      "RECONCILE_ERROR",
      err instanceof Error ? err.message : "Reconciliation failed"
    );
  }
}
