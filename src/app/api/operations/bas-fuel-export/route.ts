import { requireAdminSession } from "@/server/services/auth-sessions";
import { hasAllowedRequestOrigin } from "@/server/request-origin";
import { basFuelExportStatus, downloadBasFuel, startBasFuelExport } from "@/server/services/bas-fuel-export";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request) {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;
  if (new URL(request.url).searchParams.has("csv")) {
    const csv = downloadBasFuel(auth.user.id);
    if (!csv) return Response.json({ code: "EXPORT_UNAVAILABLE" }, { headers, status: 404 });
    return new Response(csv, { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="Combustible_BAS_Sytex.csv"' } });
  }
  return Response.json(basFuelExportStatus(auth.user.id), { headers });
}

export async function POST(request: Request) {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;
  if (!hasAllowedRequestOrigin(request)) return Response.json({ code: "INVALID_ORIGIN" }, { headers, status: 403 });
  return Response.json(startBasFuelExport(auth.user.id), { headers });
}
