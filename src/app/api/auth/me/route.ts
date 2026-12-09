import { NextResponse } from "next/server";
import { UserRole } from "@/contracts";
import { getCurrentSessionUser, getFuelSessionUser } from "@/server/services/auth-sessions";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await getCurrentSessionUser();
    // A technician session only opens the fuel load screen; the main app sends it there.
    if (!user && (await getFuelSessionUser())?.role === UserRole.TECHNICIAN) return NextResponse.json({ code: "TECHNICIAN_SESSION" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    if (!user) return NextResponse.json({ code: "UNAUTHENTICATED" }, { status: 401, headers: { "Cache-Control": "no-store" } });
    if (user.role !== UserRole.ADMIN && user.role !== UserRole.COORDINATOR) return NextResponse.json({ code: "ROLE_SCOPE_NOT_READY" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ user }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ code: "AUTH_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
