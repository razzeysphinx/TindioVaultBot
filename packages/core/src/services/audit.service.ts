import type { ActorType, Prisma, PrismaClient } from "@tindiovault/db";
import { redactSecrets } from "../security/redact.js";

export interface AuditEntryInput {
  actorType: ActorType;
  actorId: string;
  actorRole?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  details?: unknown;
  ipAddress?: string | null;
}

export async function recordAuditLog(
  prisma: Pick<PrismaClient, "auditLog"> | Prisma.TransactionClient,
  input: AuditEntryInput
) {
  const detailsRedacted =
    input.details !== undefined
      ? (redactSecrets(input.details) as Prisma.InputJsonValue)
      : undefined;

  return prisma.auditLog.create({
    data: {
      actorType: input.actorType,
      actorId: input.actorId,
      actorRole: input.actorRole ?? null,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      detailsRedacted,
      ipAddress: input.ipAddress ?? null
    }
  });
}
