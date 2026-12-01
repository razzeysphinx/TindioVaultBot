import { NextResponse, type NextRequest } from "next/server";
import { listUserOrders } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { requireMiniAppUser } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const orders = await listUserOrders(getPrisma(), auth.user.id, 30);
  return NextResponse.json({ ok: true, orders });
}
