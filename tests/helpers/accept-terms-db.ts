import { acceptCurrentTerms, getCurrentTermsState } from "@tindiovault/core";
import type { PrismaClient, OrderSource } from "@tindiovault/db";

export async function acceptFixtureTerms(prisma: PrismaClient, userId: string, source: OrderSource = "MINIAPP") {
  const { revision } = await getCurrentTermsState(prisma, userId);
  return acceptCurrentTerms(prisma, { userId, revisionId: revision.id, source });
}
