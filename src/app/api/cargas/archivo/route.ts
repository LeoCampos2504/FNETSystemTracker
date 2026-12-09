import { getPrismaClient } from '@/server/prisma';
import { fuelReportFile } from '@/server/fuel-reports';
import { fuelFailure, fuelHeaders, fuelRunner, requireFuelSession } from '@/server/fuel-report-http';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try {
    const session = await requireFuelSession(); if (!session.ok) return session.response;
    const params = new URL(request.url).searchParams;
    const file = await fuelReportFile(fuelRunner(getPrismaClient()), session.user, params.get('id') ?? '');
    const disposition = params.get('descargar') ? 'attachment' : 'inline';
    return new Response(new Uint8Array(file.content), { headers: { ...fuelHeaders, 'Content-Type': file.mime_type, 'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(file.file_name)}`, 'Content-Security-Policy': "sandbox; default-src 'none'" } });
  } catch (e) { return fuelFailure(e); }
}
