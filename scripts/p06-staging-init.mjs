import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { closeSharedQuotaRedis, getEnv, pingSharedQuotaRedis } from "../packages/core/dist/index.js";
import { getPrisma, seedDatabase } from "../packages/db/dist/index.js";

export async function inspectExistingStagingDatabase(client, expectedDbName = "tindiovault_staging") {
  const dbRows = await client.$queryRawUnsafe("SELECT current_database() AS db");
  const currentDb = dbRows?.[0]?.db;
  if (currentDb !== expectedDbName) {
    throw new Error("Wrong staging database identity");
  }

  const tableRows = await client.$queryRawUnsafe(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
  );
  const tables = new Set((tableRows ?? []).map((r) => r.tablename));
  if (tables.size === 0) {
    return { empty: true };
  }

  const requiredTables = ["_prisma_migrations", "BusinessSetting", "Product", "PaymentTransaction"];
  for (const required of requiredTables) {
    if (!tables.has(required)) {
      throw new Error("Unexpected non-empty database; refusing migration");
    }
  }

  const liveSettings = await client.$queryRawUnsafe(
    'SELECT COUNT(*)::int AS cnt FROM "BusinessSetting" WHERE "livePaymentsEnabled" = true OR "liveSupplierPurchasesEnabled" = true'
  );
  const nonMockProducts = await client.$queryRawUnsafe(
    'SELECT COUNT(*)::int AS cnt FROM "Product" WHERE "supplierSource" <> \'mock\''
  );
  const realPayments = await client.$queryRawUnsafe(
    'SELECT COUNT(*)::int AS cnt FROM "PaymentTransaction" WHERE "telegramPaymentChargeId" NOT LIKE \'DEV-SIM-%\''
  );
  if (
    Number(liveSettings?.[0]?.cnt ?? 0) > 0 ||
    Number(nonMockProducts?.[0]?.cnt ?? 0) > 0 ||
    Number(realPayments?.[0]?.cnt ?? 0) > 0
  ) {
    throw new Error("Non-mock staging data detected before migration; stop and inspect");
  }

  return { empty: false };
}

export async function runStagingInit() {
  let prisma;
  try {
    const env = getEnv();
    if (!env.TINDIOVAULT_MOCK_STAGING || process.env.P06_INIT_APPROVED !== "true") {
      throw new Error("Staging initialization blocked");
    }
    if (new URL(env.DATABASE_URL).pathname !== "/tindiovault_staging") {
      throw new Error("Wrong staging database name");
    }
    await pingSharedQuotaRedis(env.REDIS_URL);

    prisma = getPrisma();
    await inspectExistingStagingDatabase(prisma, "tindiovault_staging");
    await prisma.$disconnect();
    prisma = undefined;

    // Dedicated EMPTY staging DB or previously initialized mock staging DB only; never point this at production.
    const migrated = spawnSync(
      process.execPath,
      ["packages/db/node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", "packages/db/prisma/schema.prisma"],
      { stdio: "inherit", timeout: 120_000 }
    );
    if (migrated.status !== 0 || migrated.error) {
      throw new Error("Staging migration failed");
    }

    prisma = getPrisma();
    const settings = await prisma.businessSetting.findUnique({ where: { id: "default" } });
    if (
      settings?.livePaymentsEnabled ||
      settings?.liveSupplierPurchasesEnabled ||
      (await prisma.product.count({ where: { supplierSource: { not: "mock" } } })) > 0 ||
      (await prisma.paymentTransaction.count({
        where: { telegramPaymentChargeId: { not: { startsWith: "DEV-SIM-" } } }
      })) > 0
    ) {
      throw new Error("Non-mock staging data detected; stop and inspect");
    }

    await seedDatabase(prisma, { includeDemoProducts: true });
    console.log("Mock staging migrations and seed completed");
  } catch {
    console.error("Mock staging initialization failed; inspect private configuration and migration status");
    process.exitCode = 1;
  } finally {
    await prisma?.$disconnect();
    // Dedicated quota client is open after ping; close explicitly on init exit.
    closeSharedQuotaRedis();
  }
}

const isEntry =
  typeof process !== "undefined" &&
  Boolean(process.argv[1]) &&
  pathToFileURL(process.argv[1]).href === import.meta.url;

if (isEntry) {
  await runStagingInit();
}
