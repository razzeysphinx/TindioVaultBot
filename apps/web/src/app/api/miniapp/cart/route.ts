import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { clearCart, getCart, setCartItemQuantity } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { jsonError, requireMiniAppUser } from "@/lib/server-auth";

const updateCartSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(0).max(20)
});

export async function GET(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;
  const cart = await getCart(getPrisma(), auth.user.id);
  return NextResponse.json({ ok: true, cart });
}

export async function PUT(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  try {
    const body = updateCartSchema.parse(await req.json());
    const cart = await setCartItemQuantity(getPrisma(), {
      userId: auth.user.id,
      productId: body.productId,
      quantity: body.quantity
    });
    return NextResponse.json({ ok: true, cart });
  } catch (err) {
    return jsonError(400, "CART_ERROR", err instanceof Error ? err.message : "Invalid cart update");
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;
  await clearCart(getPrisma(), auth.user.id);
  const cart = await getCart(getPrisma(), auth.user.id);
  return NextResponse.json({ ok: true, cart });
}
