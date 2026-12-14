import { NextResponse } from 'next/server';
import type { IntraInvoiceReport } from '@/lib/intra-invoice-list';
import { intraHash, readIntraUpload } from '@/server/intra-stock-import';
import { INTRA_INVOICE_FILE_LIMIT, parseInvoiceXlsx } from '@/server/intra-invoice-list-import';
import { requireOperationsSession } from '@/server/operations-http';
import { getPrismaClient } from '@/server/prisma';
import { hasAllowedRequestOrigin } from '@/server/request-origin';
import { assertIntraAdmin } from '@/server/services/intra-stock';
import { latestIntraInvoices, intraInvoiceEvent, intraInvoiceResource } from '@/server/services/intra-invoice-list';
import { audit, fail } from '@/server/services/operations';
import { privateHeaders, supplyFailure } from '@/server/supply-http';

export const dynamic = 'force-dynamic';

/** Imports the Intra invoice list: which invoices are already loaded and what the analyst said. */
export async function POST(request: Request) {
  const session = await requireOperationsSession();
  if (!session.ok) return session.response;
  try {
    assertIntraAdmin(session.actor);
    if (!hasAllowedRequestOrigin(request)) fail('INVALID_ORIGIN', 403);
    const action = new URL(request.url).searchParams.get('action');
    if (action !== 'preview' && action !== 'import') fail('INPUT_INVALID', 422);
    const rows = await parseInvoiceXlsx(await readIntraUpload(request, INTRA_INVOICE_FILE_LIMIT));
    const db = getPrismaClient();
    const fingerprint = intraHash(rows);
    if (action === 'preview') {
      const previous = await latestIntraInvoices(db);
      const dates = rows.map(row => row.invoiceDate).sort();
      return NextResponse.json({
        count: rows.length, reviewed: rows.filter(row => row.analystStatus).length, approved: rows.filter(row => row.analystStatus === 'APROBADO').length,
        from: dates[0], to: dates[dates.length - 1], previous: previous?.fingerprint ?? '',
      }, { headers: privateHeaders });
    }
    const previous = request.headers.get('x-intra-previous') ?? '';
    let fileName: string;
    try { fileName = decodeURIComponent(request.headers.get('x-file-name') ?? 'Listado_Factura.xlsx'); }
    catch { return supplyFailure(new Error('Nombre de archivo inválido')); }
    const saved = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${intraInvoiceResource}))) AS lock`;
      const current = await latestIntraInvoices(tx);
      if (current?.fingerprint === fingerprint) return false;
      if ((current?.fingerprint ?? '') !== previous) fail('STALE_VERSION');
      await audit(tx, session.actor, intraInvoiceResource, intraInvoiceEvent, {
        fingerprint, fileName: fileName.replace(/[^\p{L}\p{N} _().-]/gu, '_').slice(0, 150),
        importedAt: new Date().toISOString(), rows,
      } satisfies IntraInvoiceReport);
      return true;
    }, { timeout: 30000 });
    return NextResponse.json({ saved }, { headers: privateHeaders });
  } catch (error) { return supplyFailure(error); }
}
