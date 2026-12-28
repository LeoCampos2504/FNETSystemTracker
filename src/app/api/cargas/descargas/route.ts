import { NextResponse } from 'next/server';
import { getPrismaClient } from '@/server/prisma';
import { hasAllowedRequestOrigin } from '@/server/request-origin';
import { addFuelDischarge, FuelReportError, removeFuelDischarge } from '@/server/fuel-reports';
import { fuelFailure, fuelHeaders, fuelRunner, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';

/** Fuel of a load used at another site: register it with its Sytex form, or take it back. */
export async function POST(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    if (!hasAllowedRequestOrigin(request)) throw new FuelReportError('INVALID_ORIGIN', 403);
    const input = await request.json().catch(() => null);
    return NextResponse.json(await getPrismaClient().$transaction(tx => addFuelDischarge(fuelRunner(tx), session.user, input)), { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
export async function DELETE(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    if (!hasAllowedRequestOrigin(request)) throw new FuelReportError('INVALID_ORIGIN', 403);
    const id = new URL(request.url).searchParams.get('id') ?? '';
    return NextResponse.json(await getPrismaClient().$transaction(tx => removeFuelDischarge(fuelRunner(tx), session.user, id)), { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
