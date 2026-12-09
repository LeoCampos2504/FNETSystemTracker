import { NextResponse } from 'next/server';
import { getPrismaClient } from '@/server/prisma';
import { FuelReportError, siteOfForm } from '@/server/fuel-reports';
import { fuelFailure, fuelHeaders, fuelRunner, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';
/** Site of a Sytex form (?codigo=FO-26-123456) so the load form can show where the generator is. */
export async function GET(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    const code = (new URL(request.url).searchParams.get('codigo') ?? '').trim().toUpperCase();
    if (!/^FO-\d{2}-\d{5,6}$/.test(code)) throw new FuelReportError('INPUT_INVALID', 422);
    return NextResponse.json({ site: await siteOfForm(fuelRunner(getPrismaClient()), code) }, { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
