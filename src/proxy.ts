import { NextRequest, NextResponse } from "next/server";
import { isSessionTokenFormat, SESSION_COOKIE, TECH_SESSION_COOKIE } from "@/server/auth";

const publicApiPaths = new Set(["/api/auth/login", "/api/auth/logout", "/api/auth/me", "/api/health"]);

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname.replace(/\/$/, "") || "/";
  if (publicApiPaths.has(path)) return NextResponse.next();

  // Technician sessions only reach the fuel load API; every route still validates the session itself.
  const fuelPath = path === "/api/cargas" || path.startsWith("/api/cargas/");
  const token = request.cookies.get(SESSION_COOKIE)?.value ?? (fuelPath ? request.cookies.get(TECH_SESSION_COOKIE)?.value : undefined);
  if (!token || !isSessionTokenFormat(token)) {
    return NextResponse.json({ code: "UNAUTHENTICATED" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
