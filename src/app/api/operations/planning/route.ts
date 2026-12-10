import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOperationsSession } from '@/server/operations-http';
import { getPrismaClient } from '@/server/prisma';
import { privateHeaders, readInput, supplyFailure } from '@/server/supply-http';
import { planDaySchema, planningInputSchema } from '@/lib/visit-planning';
import { applyPlanning, lookupSite, planningReport, planningZones, plannedVisits, rescheduleTray, type PlanDb } from '@/server/visit-planning';
export const dynamic = 'force-dynamic';
const runner = (client: { $queryRawUnsafe<T>(sql: string, ...values: unknown[]): Promise<T> }): PlanDb => ({ query: <T,>(sql: string, values: unknown[] = []) => client.$queryRawUnsafe<T[]>(sql, ...values) });
const zoneParam = z.string().trim().toUpperCase().max(40);
/**
 * Coordinators' planning (Cronograma): ?kind=zones | site&site=&day= | day&day=&zone= | tray&zone= | report&from=&to=&zone=.
 * Each read is limited to the requested day, week, zone or site.
 */
export async function GET(request: Request) {
  const a = await requireOperationsSession(); if (!a.ok) return a.response;
  try {
    const p = new URL(request.url).searchParams, kind = p.get('kind'), db = runner(getPrismaClient()), user = a.actor.user, zone = zoneParam.parse(p.get('zone') ?? '');
    const value = kind === 'site' ? await lookupSite(db, user, z.string().trim().max(40).parse(p.get('site') ?? ''), planDaySchema.parse(p.get('day')))
      : kind === 'day' ? { items: await plannedVisits(db, user, planDaySchema.parse(p.get('day')), planDaySchema.parse(p.get('day')), zone) }
      : kind === 'tray' ? await rescheduleTray(db, user, zone)
      : kind === 'report' ? await planningReport(db, user, planDaySchema.parse(p.get('from')), planDaySchema.parse(p.get('to')), zone)
      : { zones: await planningZones(db, user) };
    return NextResponse.json(value, { headers: privateHeaders });
  } catch (e) { return supplyFailure(e); }
}
export async function POST(request: Request) {
  const a = await requireOperationsSession(); if (!a.ok) return a.response;
  try {
    const input = await readInput(request, planningInputSchema);
    const result = await getPrismaClient().$transaction(tx => applyPlanning(runner(tx), a.actor.user, input));
    return NextResponse.json(result, { headers: privateHeaders });
  } catch (e) { return supplyFailure(e); }
}
