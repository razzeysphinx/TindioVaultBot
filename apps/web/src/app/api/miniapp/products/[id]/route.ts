import { NextResponse, type NextRequest } from "next/server";
import { getPublicProduct } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS, jsonError, requireMiniAppUser } from "@/lib/server-auth";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireMiniAppUser(req);
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const product = await getPublicProduct(getPrisma(), id);
  if (!product) {
    return jsonError(404, "NOT_FOUND", "Product not found or lacks resale authorization");
  }
  return NextResponse.json({ ok: true, product }, { headers: NO_STORE_HEADERS });
}
