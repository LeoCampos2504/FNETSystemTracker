import { NextResponse } from 'next/server';
import { hasAllowedRequestOrigin } from '@/server/request-origin';
import { FUEL_PHOTO_LIMIT, FuelReportError } from '@/server/fuel-reports';
import { allowTicketReading, readFuelTicket } from '@/server/fuel-ticket-reader';
import { boundedFuelUpload, fuelFailure, fuelHeaders, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';
/** Multipart with the "ticket" photo; answers the fields read from it. Nothing is saved. */
export async function POST(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    if (!hasAllowedRequestOrigin(request)) throw new FuelReportError('INVALID_ORIGIN', 403);
    if (!allowTicketReading(session.user.id)) throw new FuelReportError('TOO_MANY_REQUESTS', 429);
    const form = await boundedFuelUpload(request, FUEL_PHOTO_LIMIT + 65536);
    const ticket = form.get('ticket');
    if (!(ticket instanceof File)) throw new FuelReportError('TICKET_PHOTO_REQUIRED', 422);
    return NextResponse.json({ reading: await readFuelTicket(new Uint8Array(await ticket.arrayBuffer())) }, { headers: fuelHeaders });
  } catch (e) { return fuelFailure(e); }
}
