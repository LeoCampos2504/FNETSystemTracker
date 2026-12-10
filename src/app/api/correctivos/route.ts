import { NextResponse } from "next/server";
import { databaseIsConfigured } from "@/server/services/database-availability";
import { getSyncedCounts, getSyncedTasks } from "@/server/services/synced-data";
import { requireGlobalDataSession } from "@/server/operations-http";

export const dynamic = "force-dynamic";

export async function GET() {
  const authorization = await requireGlobalDataSession();
  if (!authorization.ok) return authorization.response;
  if (!databaseIsConfigured()) return NextResponse.json({ code: "DATABASE_NOT_CONFIGURED" }, { status: 503 });
  try { const [counts, tasks] = await Promise.all([getSyncedCounts(), getSyncedTasks()]); return NextResponse.json({ source: "postgresql", count: counts.correctivos, items: tasks.filter((task) => task.type === "CORRECTIVE") }, { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ code: "DATABASE_UNAVAILABLE" }, { status: 503 }); }
}
