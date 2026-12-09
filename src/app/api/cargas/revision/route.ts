import { NextResponse } from 'next/server';
import { getPrismaClient } from '@/server/prisma';
import { readInput } from '@/server/supply-http';
import { fuelReviewSchema } from '@/lib/fuel-reports';
import { reviewFuelReport } from '@/server/fuel-reports';
import { fuelFailure, fuelHeaders, fuelRunner, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';
/** Reviewers mark OK / OBSERVADA / ANULADA; technicians may only withdraw (ANULADA) their own open load. */
export async function POST(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    const input = await readInput(request, fuelReviewSchema);
    const result = await getPrismaClient().$transaction(tx => reviewFuelReport(fuelRunner(tx), session.user, input));
    return NextResponse.json(result, { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
