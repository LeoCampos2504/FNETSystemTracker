import { NextResponse } from 'next/server';
import { getPrismaClient } from '@/server/prisma';
import { hasAllowedRequestOrigin } from '@/server/request-origin';
import { createFuelReport, FUEL_MAX_EXTRA, FUEL_PHOTO_LIMIT, FuelReportError, listFuelReports } from '@/server/fuel-reports';
import { boundedFuelUpload, fuelFailure, fuelHeaders, fuelRunner, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    const params = new URL(request.url).searchParams;
    const result = await listFuelReports(fuelRunner(getPrismaClient()), session.user, { status: (params.get('estado') ?? undefined) as never, zone: params.get('zona') ?? undefined, subZone: params.get('subzona') ?? undefined, from: params.get('desde') ?? undefined, to: params.get('hasta') ?? undefined });
    return NextResponse.json({ ...result, user: { name: session.user.name, role: session.user.role } }, { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
/** Multipart: "data" (JSON of the load), "ticket" (photo) and up to 4 "extra" photos. */
export async function POST(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    if (!hasAllowedRequestOrigin(request)) throw new FuelReportError('INVALID_ORIGIN', 403);
    const form = await boundedFuelUpload(request, FUEL_PHOTO_LIMIT * (FUEL_MAX_EXTRA + 1) + 65536);
    const ticket = form.get('ticket'), extras = form.getAll('extra');
    if (!(ticket instanceof File) || extras.some(f => !(f instanceof File))) throw new FuelReportError('TICKET_PHOTO_REQUIRED', 422);
    let data: unknown; try { data = JSON.parse(String(form.get('data') ?? '')); } catch { throw new FuelReportError('INPUT_INVALID', 422); }
    const read = async (f: File) => ({ bytes: new Uint8Array(await f.arrayBuffer()), name: f.name });
    const [main, files] = await Promise.all([read(ticket), Promise.all((extras as File[]).map(read))]);
    const result = await getPrismaClient().$transaction(tx => createFuelReport(fuelRunner(tx), session.user, data as never, main, files), { timeout: 20000 });
    return NextResponse.json(result, { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
