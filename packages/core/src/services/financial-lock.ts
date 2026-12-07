import type { Prisma } from "@tindiovault/db";
import { lockCheckoutCustomer } from "./checkout-safety.js";

export async function lockFinancialOrder(tx: Prisma.TransactionClient, orderId: string) {
  const identity = await tx.order.findUnique({ where: { id: orderId }, select: { userId: true } });
  if (!identity || !(await lockCheckoutCustomer(tx, identity.userId))) throw new Error("Order not found");
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
  if (rows.length !== 1) throw new Error("Order not found");
}
