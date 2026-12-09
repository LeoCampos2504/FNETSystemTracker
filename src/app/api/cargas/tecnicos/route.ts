import { NextResponse } from 'next/server';
import { hash } from 'bcryptjs';
import { getPrismaClient } from '@/server/prisma';
import { readInput } from '@/server/supply-http';
import { fuelTechnicianSchema } from '@/lib/fuel-reports';
import { listFuelTechnicians, saveFuelTechnician } from '@/server/fuel-reports';
import { fuelFailure, fuelHeaders, fuelRunner, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    return NextResponse.json({ technicians: await listFuelTechnicians(fuelRunner(getPrismaClient()), session.user) }, { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
/** Admin only: create technician accounts (email + password) and set their zone or disable them. */
export async function POST(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    if (session.user.role !== 'ADMIN') return NextResponse.json({ code: 'FORBIDDEN' }, { status: 403, headers: fuelHeaders });
    const input = await readInput(request, fuelTechnicianSchema);
    const payload = input.action === 'create' ? { action: 'create' as const, email: input.email, name: input.name, zone: input.zone, subZone: input.subZone, passwordHash: await hash(input.password, 12) } : input;
    const result = await getPrismaClient().$transaction(tx => saveFuelTechnician(fuelRunner(tx), session.user, payload));
    return NextResponse.json(result, { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
