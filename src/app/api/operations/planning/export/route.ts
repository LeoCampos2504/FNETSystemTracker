import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOperationsSession } from '@/server/operations-http';
import { operationalWorkbook } from '@/server/operations-xlsx';
import { getPrismaClient } from '@/server/prisma';
import { privateHeaders, supplyFailure } from '@/server/supply-http';
import { planDaySchema, weekOf } from '@/lib/visit-planning';
import { planningReport, type PlanDb } from '@/server/visit-planning';
import { planningWorkbookSheets } from '@/server/visit-planning-export';
export const dynamic = 'force-dynamic';
/** Excel of the planning: ?period=day|week&day=YYYY-MM-DD&zone= (empty zone = general report of every zone). */
export async function GET(request: Request) {
  const a = await requireOperationsSession(); if (!a.ok) return a.response;
  try {
    const p = new URL(request.url).searchParams, period = z.enum(['day', 'week']).parse(p.get('period') ?? 'day'), day = planDaySchema.parse(p.get('day'));
    const zone = z.string().trim().toUpperCase().max(40).parse(p.get('zone') ?? '');
    const range = period === 'week' ? weekOf(day) : { from: day, to: day };
    const db: PlanDb = { query: <T,>(sql: string, values: unknown[] = []) => getPrismaClient().$queryRawUnsafe<T[]>(sql, ...values) };
    const report = await planningReport(db, a.actor.user, range.from, range.to, zone);
    const bytes = operationalWorkbook(planningWorkbookSheets(report, { generatedBy: a.actor.user.name, generatedAt: new Date().toISOString(), period }));
    const name = `FNET-cronograma-${period === 'week' ? 'semana-' + range.from : day}-${(zone || 'general').normalize('NFD').replace(/[^A-Za-z0-9_-]+/g, '_')}.xlsx`;
    return new NextResponse(new Uint8Array(bytes), { headers: { ...privateHeaders, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"` } });
  } catch (e) { return supplyFailure(e); }
}
