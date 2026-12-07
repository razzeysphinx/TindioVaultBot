import { NextResponse } from "next/server";
import { ADMIN_SESSION_COOKIE_NAME, getEnv } from "@tindiovault/core";
import { NO_STORE_HEADERS, jsonError } from "@/lib/server-auth";

export async function POST() {
  const env = getEnv();
  if (env.TINDIOVAULT_HOSTED_TEST) {
    return jsonError(404, "NOT_FOUND", "Not found");
  }
  const res = NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  res.cookies.set(ADMIN_SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
    maxAge: 0
  });
  return res;
}
