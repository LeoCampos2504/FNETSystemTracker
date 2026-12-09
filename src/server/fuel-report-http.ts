import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { getFuelSessionUser } from './services/auth-sessions';
import { FuelReportError, type FuelDb } from './fuel-reports';
import { SupplyError } from './services/supply-control';

export const fuelHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
export async function requireFuelSession() {
  const user = await getFuelSessionUser();
  if (!user?.active) return { ok: false as const, response: NextResponse.json({ code: 'UNAUTHENTICATED' }, { status: 401, headers: fuelHeaders }) };
  return { ok: true as const, user };
}
export const fuelRunner = (client: { $queryRawUnsafe<T>(sql: string, ...values: unknown[]): Promise<T> }): FuelDb => ({ query: <T>(sql: string, values: unknown[] = []) => client.$queryRawUnsafe<T[]>(sql, ...values) });
export function fuelFailure(error: unknown) {
  if (error instanceof FuelReportError || error instanceof SupplyError) return NextResponse.json({ code: error.code }, { status: error.status, headers: fuelHeaders });
  if (error instanceof ZodError) return NextResponse.json({ code: 'INPUT_INVALID', fields: error.issues.map(i => ({ path: i.path.join('.'), message: i.message })) }, { status: 422, headers: fuelHeaders });
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  const meta = error && typeof error === 'object' && 'meta' in error ? error.meta as { code?: string } : undefined;
  if (['23505', 'P2002'].includes(meta?.code ?? code)) return NextResponse.json({ code: 'DUPLICATE_TICKET' }, { status: 409, headers: fuelHeaders });
  if ((meta?.code ?? code) === '42P01') return NextResponse.json({ code: 'FUEL_STORAGE_PENDING' }, { status: 503, headers: fuelHeaders });
  console.error('Fuel reports unavailable', error instanceof Error ? error.name : 'UnknownError');
  return NextResponse.json({ code: 'FUEL_UNAVAILABLE' }, { status: 503, headers: fuelHeaders });
}
/** Reads a multipart body without letting it grow past the photo limits. */
export async function boundedFuelUpload(request: Request, limit: number) {
  const reader = request.body?.getReader(); if (!reader) throw new FuelReportError('INPUT_INVALID', 422);
  let length = 0; const chunks: Uint8Array[] = [];
  for (;;) { const r = await reader.read(); if (r.done) break; length += r.value.length; if (length > limit) { await reader.cancel(); throw new FuelReportError('FILE_TOO_LARGE', 413); } chunks.push(r.value); }
  const bounded = new Request(request.url, { method: 'POST', headers: { 'Content-Type': request.headers.get('content-type') ?? '' }, body: Buffer.concat(chunks) });
  return bounded.formData();
}
