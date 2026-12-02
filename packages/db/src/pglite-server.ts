import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

export interface EmbeddedPostgresHandle {
  databaseUrl: string;
  port: number;
  applyMigrations: () => Promise<void>;
  stop: () => Promise<void>;
  reset: () => Promise<void>;
}

function getAllMigrationSqls(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "../prisma/migrations"),
    resolve(here, "../../prisma/migrations")
  ];

  for (const migrationsDir of candidates) {
    try {
      const dirs = readdirSync(migrationsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b));
      if (dirs.length === 0) continue;

      return dirs.map((dir) =>
        readFileSync(join(migrationsDir, dir, "migration.sql"), "utf8")
      );
    } catch {
      // try next candidate
    }
  }
  throw new Error("Could not locate prisma/migrations/*/migration.sql for embedded PostgreSQL");
}

/**
 * Starts an in-process PostgreSQL wire-protocol server backed by PGlite.
 * Applies all Prisma SQL migrations sequentially without requiring Docker.
 */
export async function startEmbeddedPostgres(dataDir?: string): Promise<EmbeddedPostgresHandle> {
  const db = dataDir ? new PGlite(dataDir) : new PGlite();
  await db.waitReady;

  const migrationSqls = getAllMigrationSqls();

  const server = new PGLiteSocketServer({
    db,
    host: "127.0.0.1",
    port: 0
  });
  await server.start();

  const conn = server.getServerConn();
  const portPart = conn.split(":").pop();
  const port = Number(portPart) || 54329;
  const databaseUrl = `postgresql://postgres:postgres@${conn}/postgres?schema=public&connection_limit=1&sslmode=disable`;

  const applyMigrations = async () => {
    for (const sql of migrationSqls) {
      await db.exec(sql);
    }
  };

  return {
    databaseUrl,
    port,
    applyMigrations,
    async reset() {
      await db.exec(`
        DROP SCHEMA IF EXISTS public CASCADE;
        CREATE SCHEMA public;
      `);
      await applyMigrations();
    },
    async stop() {
      await server.stop();
      await db.close();
    }
  };
}
