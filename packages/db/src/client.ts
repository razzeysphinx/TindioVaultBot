import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  __tindioPrisma?: PrismaClient;
};

export function createPrismaClient(databaseUrl?: string): PrismaClient {
  return new PrismaClient({
    ...(databaseUrl ? { datasourceUrl: databaseUrl } : {}),
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"]
  });
}

export function getPrisma(): PrismaClient {
  if (!globalForPrisma.__tindioPrisma) {
    globalForPrisma.__tindioPrisma = createPrismaClient();
  }
  return globalForPrisma.__tindioPrisma;
}

export async function disconnectPrisma(): Promise<void> {
  if (globalForPrisma.__tindioPrisma) {
    await globalForPrisma.__tindioPrisma.$disconnect();
    globalForPrisma.__tindioPrisma = undefined;
  }
}
