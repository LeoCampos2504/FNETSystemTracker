import { NextResponse } from 'next/server';
import { getPrismaClient } from '@/server/prisma';
import { weeklyFuelReport } from '@/server/fuel-reports';
import { fuelFailure, fuelHeaders, fuelRunner, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';
/** Weekly fuel report (?semana=YYYY-MM-DD, any day of the week; default: the current week). */
export async function GET(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    const day = new URL(request.url).searchParams.get('semana') || new Date().toISOString().slice(0, 10);
    return NextResponse.json(await weeklyFuelReport(fuelRunner(getPrismaClient()), session.user, day), { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
