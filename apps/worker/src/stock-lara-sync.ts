import {
  StockLaraAdapter,
  createSupplierAdapter,
  syncCatalogFromSupplier,
  type SupplierAdapter
} from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { withRedisLease } from "./locks.js";
import { getAutomationQueue, getRedisConnection } from "./queues.js";

export async function pollStockLaraChanges(adapterOverride?: SupplierAdapter): Promise<void> {
  const adapter = adapterOverride ?? createSupplierAdapter();
  if (!(adapter instanceof StockLaraAdapter)) return;

  const redis = getRedisConnection();
  await withRedisLease(redis, "lock:tindiovault:stock-lara-sync", 60_000, async () => {
    const prisma = getPrisma();
    const state = await prisma.supplierSyncCursor.upsert({
      where: { id: "stock-lara" },
      update: {},
      create: { id: "stock-lara" }
    });

    const since = Number(state.cursor);
    if (!Number.isSafeInteger(since) || since < 0) {
      throw new Error("Stored supplier cursor out of range");
    }

    const changes = await adapter.listChanges(since);
    if (changes.events.length) {
      await syncCatalogFromSupplier(prisma, adapter, {
        actorType: "SYSTEM",
        actorId: "stock-lara-changes"
      });

      if (changes.events.some((e) => e.type === "order.completed")) {
        await getAutomationQueue().add("reconcile-pending-orders", {
          type: "reconcile-pending-orders"
        });
      }
    }

    const updated = await prisma.supplierSyncCursor.updateMany({
      where: { id: state.id, cursor: state.cursor },
      data: { cursor: BigInt(changes.cursor), lastPolledAt: new Date() }
    });
    if (!updated.count) {
      throw new Error("Concurrent supplier cursor change; retry read-only synchronization");
    }
  });
}
