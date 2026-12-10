import { NextResponse, type NextRequest } from "next/server";
import { databaseIsConfigured } from "@/server/services/database-availability";
import { getWorkspaceData } from "@/server/services/synced-data";
import { requireGlobalDataSession } from "@/server/operations-http";

export const dynamic = "force-dynamic";

/** Main screen data: tasks, quotations and metrics, without the insumos, fuel loads and pending rows. */
export async function GET(request: NextRequest) {
  const authorization = await requireGlobalDataSession();
  if (!authorization.ok) return authorization.response;
  if (!databaseIsConfigured()) {
    return NextResponse.json({ code: "DATABASE_NOT_CONFIGURED", message: "DATABASE_URL no está configurada en el servidor." }, { status: 503 });
  }
  try {
    return NextResponse.json(await getWorkspaceData(request.nextUrl.searchParams.get("fresh") === "1"), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ code: "DATABASE_UNAVAILABLE", message: "No fue posible consultar PostgreSQL." }, { status: 503 });
  }
}
