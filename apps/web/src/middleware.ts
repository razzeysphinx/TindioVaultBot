import { NextResponse, type NextRequest } from "next/server";

export function middleware(req: NextRequest) {
  if (process.env.TINDIOVAULT_HOSTED_TEST !== "true" && process.env.TINDIOVAULT_OWNER_PILOT !== "true") {
    return NextResponse.next();
  }
  const path = req.nextUrl.pathname;
  if (
    path === "/admin" ||
    path.startsWith("/admin/") ||
    path === "/api/admin" ||
    path.startsWith("/api/admin/")
  ) {
    return new NextResponse("Not found", {
      status: 404,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow"
      }
    });
  }
  const response = NextResponse.next();
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export const config = {
  matcher: ["/", "/miniapp/:path*", "/admin/:path*", "/api/admin/:path*"]
};
