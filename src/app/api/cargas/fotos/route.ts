import { NextResponse } from 'next/server';
import { getPrismaClient } from '@/server/prisma';
import { fuelPhotoExport } from '@/server/fuel-reports';
import { fuelFailure, fuelHeaders, fuelRunner, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';
/** List of photos for the OneDrive copy (execution/cargas_fotos_onedrive.py). ?desde=ISO returns only newer uploads. */
export async function GET(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    const photos = await fuelPhotoExport(fuelRunner(getPrismaClient()), session.user, new URL(request.url).searchParams.get('desde'));
    return NextResponse.json({ photos }, { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
