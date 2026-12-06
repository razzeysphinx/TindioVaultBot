import { NextResponse, type NextRequest } from "next/server";
import { getDecryptedDeliveryForCustomer } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireMiniAppUser } from "@/lib/server-auth";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const delivery = await getDecryptedDeliveryForCustomer(getPrisma(), {
    orderId: id,
    userId: auth.user.id
  });

  if (!delivery) {
    return jsonError(404, "DELIVERY_NOT_FOUND", "No delivery payload available for this order");
  }

  return NextResponse.json({ ok: true, delivery }, { headers: { "Cache-Control": "private, no-store" } });
}
