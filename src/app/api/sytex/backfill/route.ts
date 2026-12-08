import { requireAdminSession } from "@/server/services/auth-sessions";
import { hasAllowedRequestOrigin } from "@/server/request-origin";
import { startSytexBackfill, sytexBackfillStatus } from "@/server/services/sytex-backfill";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET() {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;
  return Response.json(sytexBackfillStatus(), { headers });
}

/** Body: { zone: "BAS", from?: "2026-01-01" }. Only administrators; one backfill at a time. */
export async function POST(request: Request) {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;
  if (!hasAllowedRequestOrigin(request)) return Response.json({ code: "INVALID_ORIGIN" }, { headers, status: 403 });
  const body = await request.json().catch(() => ({})) as { zone?: unknown; from?: unknown };
  const zone = typeof body.zone === "string" ? body.zone.trim().toUpperCase() : "";
  const from = typeof body.from === "string" ? body.from : undefined;
  return Response.json(startSytexBackfill(auth.user.id, zone, from), { headers });
}
