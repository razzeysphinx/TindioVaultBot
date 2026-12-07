import { randomUUID } from "node:crypto";
import type { AdminRole, OrderSource, Prisma, PrismaClient } from "@tindiovault/db";
import { assertPermission } from "../security/rbac.js";
import { lockCheckoutCustomer } from "./checkout-safety.js";
import { recordAuditLog } from "./audit.service.js";

export class TermsError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

type TermsDb = Prisma.TransactionClient | PrismaClient;
export async function getCurrentTerms(db: TermsDb) {
  const settings = await db.businessSetting.findUnique({ where: { id: "default" }, select: { termsVersion: true, termsText: true } });
  const revision = settings ? await db.termsRevision.findUnique({ where: { version: settings.termsVersion } }) : null;
  if (!revision || revision.text !== settings?.termsText || !revision.text.trim()) {
    throw new TermsError("TERMS_UNAVAILABLE", "Current terms are unavailable. Contact support.");
  }
  return revision;
}

export async function lockCurrentTerms(tx: Prisma.TransactionClient, exclusive = false) {
  const rows = exclusive
    ? await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "BusinessSetting" WHERE "id" = 'default' FOR UPDATE`
    : await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "BusinessSetting" WHERE "id" = 'default' FOR SHARE`;
  if (rows.length !== 1) throw new TermsError("TERMS_UNAVAILABLE", "Current terms are unavailable. Contact support.");
  return getCurrentTerms(tx);
}

export async function getCurrentTermsState(db: PrismaClient, userId: string) {
  return db.$transaction(async (tx) => {
    const revision = await lockCurrentTerms(tx);
    const acceptance = await tx.termsAcceptance.findUnique({ where: { userId_revisionId: { userId, revisionId: revision.id } } });
    return { revision, acceptance };
  });
}

export async function acceptCurrentTerms(db: PrismaClient, input: { userId: string; revisionId: string; source: OrderSource }) {
  return db.$transaction(async (tx) => {
    if (!(await lockCheckoutCustomer(tx, input.userId))) throw new TermsError("CUSTOMER_NOT_FOUND", "Customer unavailable");
    const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { isBlocked: true } });
    if (user.isBlocked) throw new TermsError("USER_BLOCKED", "Customer suspended");
    const revision = await lockCurrentTerms(tx);
    if (input.revisionId !== revision.id) throw new TermsError("TERMS_CHANGED", "Terms have changed. Review the new version before accepting.");
    let receipt = await tx.termsAcceptance.findUnique({ where: { userId_revisionId: { userId: input.userId, revisionId: revision.id } } });
    if (!receipt) {
      receipt = await tx.termsAcceptance.create({ data: { userId: input.userId, revisionId: revision.id, source: input.source } });
      await recordAuditLog(tx, {
        actorType: input.source === "BOT" ? "BOT" : "SYSTEM",
        actorId: input.userId,
        action: "TERMS_ACCEPTED",
        targetType: "TermsAcceptance",
        targetId: receipt.id,
        details: { version: revision.version, source: input.source }
      });
    }
    await tx.user.update({ where: { id: input.userId }, data: { acceptedTermsAt: receipt.acceptedAt, acceptedTermsVersion: revision.version } });
    return { acceptedTermsAt: receipt.acceptedAt, acceptedTermsVersion: revision.version, revisionId: revision.id };
  });
}

export async function requireCurrentAcceptance(tx: Prisma.TransactionClient, userId: string) {
  const revision = await lockCurrentTerms(tx);
  const receipt = await tx.termsAcceptance.findUnique({ where: { userId_revisionId: { userId, revisionId: revision.id } } });
  if (!receipt) throw new TermsError("TERMS_NOT_ACCEPTED", "Review and accept current Terms & Conditions before checkout.");
  return { revision, receipt };
}

export async function publishTerms(db: PrismaClient, input: { adminId: string; adminRole: AdminRole; expectedRevisionId: string; text: string; reason: string }) {
  assertPermission(input.adminRole, "settings:write");
  const text = input.text.trim();
  const reason = input.reason.trim();
  if (text.length < 10 || text.length > 5000 || reason.length < 10 || reason.length > 400) {
    throw new TermsError("INVALID_TERMS", "Supply reviewed terms and publication reason.");
  }
  return db.$transaction(async (tx) => {
    const current = await lockCurrentTerms(tx, true);
    if (current.id !== input.expectedRevisionId) throw new TermsError("TERMS_CHANGED", "Another version was published. Refresh before editing.");
    if (text === current.text) throw new TermsError("UNCHANGED_TERMS", "No changes to publish.");
    const id = randomUUID();
    const next = await tx.termsRevision.create({
      data: { id, version: `v-${id}`, text, publishedAt: new Date(), publishedByAdminId: input.adminId, publicationReason: reason }
    });
    await tx.businessSetting.update({ where: { id: "default" }, data: { termsVersion: next.version, termsText: next.text, updatedByAdminId: input.adminId } });
    await recordAuditLog(tx, {
      actorType: "ADMIN",
      actorId: input.adminId,
      actorRole: input.adminRole,
      action: "TERMS_PUBLISHED",
      targetType: "TermsRevision",
      targetId: next.id,
      details: { previousVersion: current.version, version: next.version }
    });
    return next;
  });
}
