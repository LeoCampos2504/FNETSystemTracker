import { NextResponse } from 'next/server';
import { getPrismaClient } from '@/server/prisma';
import { hasAllowedRequestOrigin } from '@/server/request-origin';
import { FuelReportError } from '@/server/fuel-reports';
import { createSitePending, listSitePendings, siteNameOf, updateSitePending } from '@/server/site-pendings';
import { fuelFailure, fuelHeaders, fuelRunner, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';

/** Pendings the technicians write down per site, listed with the warnings for sites that have a new form. */
export async function GET(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    const params = new URL(request.url).searchParams;
    const site = params.get('sitio');
    if (site !== null) return NextResponse.json({ siteName: await siteNameOf(fuelRunner(getPrismaClient()), site.trim().slice(0, 40)) }, { headers: fuelHeaders });
    return NextResponse.json(await listSitePendings(fuelRunner(getPrismaClient()), session.user, { zone: params.get('zona') ?? undefined, status: params.get('estado') ?? undefined }), { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
export async function POST(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    if (!hasAllowedRequestOrigin(request)) throw new FuelReportError('INVALID_ORIGIN', 403);
    return NextResponse.json(await createSitePending(fuelRunner(getPrismaClient()), session.user, await request.json().catch(() => null)), { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
export async function PATCH(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    if (!hasAllowedRequestOrigin(request)) throw new FuelReportError('INVALID_ORIGIN', 403);
    return NextResponse.json(await updateSitePending(fuelRunner(getPrismaClient()), session.user, await request.json().catch(() => null)), { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
