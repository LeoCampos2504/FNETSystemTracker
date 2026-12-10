import { NextResponse, type NextRequest } from "next/server";
import { parseTaskListQuery } from "@/lib/task-list";
import { databaseIsConfigured } from "@/server/services/database-availability";
import { requireGlobalDataSession } from "@/server/operations-http";
import { listTasks } from "@/server/services/task-list";

export const dynamic = "force-dynamic";

/** "Tareas" screen: Sytex tasks by realization date, filtered and paged on the server. */
export async function GET(request: NextRequest) {
  const authorization = await requireGlobalDataSession();
  if (!authorization.ok) return authorization.response;
  if (!databaseIsConfigured()) return NextResponse.json({ code: "DATABASE_NOT_CONFIGURED" }, { status: 503 });
  try {
    const params = request.nextUrl.searchParams;
    return NextResponse.json(await listTasks(parseTaskListQuery(params), params.get("fresh") === "1"), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ code: "DATABASE_UNAVAILABLE", message: "No fue posible consultar PostgreSQL." }, { status: 503 });
  }
}
