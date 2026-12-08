import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { startEmbeddedPostgres, createPrismaClient, seedDatabase } from "../../packages/db/dist/index.js";

const require = createRequire(import.meta.url);

async function main() {
  const pg = await startEmbeddedPostgres();
  await pg.applyMigrations();

  process.env.DATABASE_URL = pg.databaseUrl;
  process.env.DIRECT_URL = pg.databaseUrl;
  process.env.BOT_TOKEN = "7123456789:AAH_e2e_test_bot_token_for_playwright";
  process.env.ENABLE_LIVE_PAYMENTS = "false";
  process.env.ENABLE_LIVE_SUPPLIER_PURCHASES = "false";
  process.env.SUPPLIER_ADAPTER_MODE = "mock";
  process.env.TINDIOVAULT_PUBLIC_BOT_USERNAME = "tindiovault_test_bot";
  process.env.QUEUE_MODE = "inline";
  process.env.NEXT_PUBLIC_APP_URL = "http://127.0.0.1:3100";
  process.env.P08_TEST_ALLOW_MISSING_ORIGIN = "true";
  process.env.ADMIN_SEED_EMAIL = "admin@tindiovault.local";
  process.env.ADMIN_SEED_PASSWORD = "ChangeMe!DevOnly123";

  const prisma = createPrismaClient(pg.databaseUrl);
  await seedDatabase(prisma);
  await prisma.$disconnect();

  const webDir = resolve(process.cwd(), "apps/web");
  const nextBin = require.resolve("next/dist/bin/next", { paths: [webDir] });
  const child = spawn(process.execPath, [nextBin, "dev", "-p", "3100", "-H", "127.0.0.1"], {
    cwd: webDir,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "development"
    }
  });

  const shutdown = async () => {
    child.kill("SIGTERM");
    await pg.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  child.on("exit", async (code) => {
    await pg.stop();
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error("E2E server startup error:", err);
  process.exit(1);
});
