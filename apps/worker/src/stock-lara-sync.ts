import {
  StockLaraAdapter,
  createSupplierAdapter,
  recordAuditLog,
  syncCatalogFromSupplier,
  type SupplierAdapter
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { withRedisLease } from "./locks.js";
import { getAutomationQueue, getRedisConnection } from "./queues.js";

const EVENT_RETENTION_MS = 24 * 60 * 60 * 1000;
export async function pollStockLaraChanges(adapterOverride?: SupplierAdapter): Promise<void> {
  const adapter = adapterOverride ?? createSupplierAdapter();
  if (!(adapter instanceof StockLaraAdapter)) return;
  const redis = getRedisConnection();
  await withRedisLease(redis, "lock:tindiovault:stock-lara-sync", 60_000, async () => {
    const prisma = getPrisma();
    const state = await prisma.supplierSyncCursor.upsert({
      where: { id: "stock-lara" }, update: {}, create: { id: "stock-lara" }
    });
    const since = Number(state.cursor);
    if (!Number.isSafeInteger(since) || since < 0) throw new Error("Stored supplier cursor out of range");
    const initialBaseline = state.lastPolledAt === null;
    const retentionGap = !initialBaseline && Date.now() - state.lastPolledAt!.getTime() >= EVENT_RETENTION_MS;
    const changes = await adapter.listChanges(since, 500);
    const needsRecovery = initialBaseline || retentionGap || changes.pageSaturated;
    if (needsRecovery || changes.events.length) {
      await syncCatalogFromSupplier(prisma, adapter, { actorType: "SYSTEM", actorId: "stock-lara-changes" });
      if (needsRecovery || changes.events.some(e => e.type === "order.completed")) {
        await getAutomationQueue().add("reconcile-pending-orders", { type: "reconcile-pending-orders" });
      }
    }
    if (needsRecovery) {
      await recordAuditLog(prisma, {
        actorType: "SYSTEM", actorId: "stock-lara-changes",
        action: "SUPPLIER_EVENT_HISTORY_REVIEW_REQUIRED", targetType: "SupplierSyncCursor", targetId: state.id,
        details: { initialBaseline, retentionGap, pageSaturated: changes.pageSaturated, returnedEventCount: changes.events.length }
      });
    }
    if (changes.pageSaturated) {
      throw new Error("Supplier change page saturated; cursor preserved; operator review required");
    }
    const updated = await prisma.supplierSyncCursor.updateMany({
      where: { id: state.id, cursor: state.cursor, lastPolledAt: state.lastPolledAt },
      data: { cursor: BigInt(changes.cursor), lastPolledAt: new Date() }
    });
    if (!updated.count) throw new Error("Concurrent supplier cursor change; retry read-only synchronization");
  });
}
