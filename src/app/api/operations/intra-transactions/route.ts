import { NextResponse } from 'next/server';
import type { IntraTransactionReport } from '@/contracts/intra-transactions';
import { matchIntraTransactions, transactionInvoiceKey } from '@/lib/intra-transactions';
import { intraHash, readIntraUpload } from '@/server/intra-stock-import';
import { parseTransactionXlsx } from '@/server/intra-transactions-import';
import { requireOperationsSession } from '@/server/operations-http';
import { getPrismaClient } from '@/server/prisma';
import { hasAllowedRequestOrigin } from '@/server/request-origin';
import { assertIntraAdmin, intraState } from '@/server/services/intra-stock';
import { audit, fail, materials } from '@/server/services/operations';
import { siteControl } from '@/server/services/site-control';
import { privateHeaders, supplyFailure } from '@/server/supply-http';

export const dynamic = 'force-dynamic';
const resource = 'intra:transaction-report:v1';
const event = 'INTRA_TRANSACTION_REPORT';
type Reader = Pick<ReturnType<typeof getPrismaClient>, '$queryRaw'>;

async function latest(db: Reader) {
  const [row] = await db.$queryRaw<{ detail: IntraTransactionReport }[]>`SELECT detail FROM ops_events WHERE resource_key=${resource} AND action=${event} ORDER BY created_at DESC,id DESC LIMIT 1`;
  return row?.detail ?? null;
}

export async function GET(request: Request) {
  const session = await requireOperationsSession();
  if (!session.ok) return session.response;
  try {
    assertIntraAdmin(session.actor);
    const kind = new URL(request.url).searchParams.get('kind');
    if (kind !== 'fuel' && kind !== 'material') fail('INPUT_INVALID', 422);
    const report = await latest(getPrismaClient());
    if (!report) return NextResponse.json({ report, links: {}, ambiguous: [] }, { headers: privateHeaders });
    const rows = report.rows.filter(row => row.fuel === (kind === 'fuel'));
    const [sources, pending] = await Promise.all([
      kind === 'fuel'
        ? siteControl(session.actor).then(sites => matchIntraTransactions(rows, sites.fuel, []))
        : materials(session.actor).then(items => matchIntraTransactions(rows, [], items)),
      intraState(session.actor),
    ]);
    const stock = new Map<string, number | null>();
    const wanted = new Set(rows.map(transactionInvoiceKey));
    for (const row of pending.records.filter(row => row.present)) {
      const key = transactionInvoiceKey(row);
      if (wanted.has(key)) stock.set(key, !row.duplicate && !stock.has(key) ? row.quantity : null);
    }
    return NextResponse.json({
      report: { ...report, rows }, ...sources,
      stock: Object.fromEntries([...stock].filter((entry): entry is [string, number] => entry[1] !== null)),
    }, { headers: privateHeaders });
  } catch (error) { return supplyFailure(error); }
}

export async function POST(request: Request) {
  const session = await requireOperationsSession();
  if (!session.ok) return session.response;
  try {
    assertIntraAdmin(session.actor);
    if (!hasAllowedRequestOrigin(request)) fail('INVALID_ORIGIN', 403);
    const action = new URL(request.url).searchParams.get('action');
    if (action !== 'preview' && action !== 'import') fail('INPUT_INVALID', 422);
    const rows = await parseTransactionXlsx(await readIntraUpload(request));
    const db = getPrismaClient();
    const fingerprint = intraHash(rows);
    if (action === 'preview') {
      const previous = await latest(db);
      return NextResponse.json({
        count: rows.length, fuel: rows.filter(row => row.fuel).length,
        downloaded: rows.filter(row => row.downloaded).length,
        duplicates: rows.filter(row => row.duplicate).length, previous: previous?.fingerprint ?? '',
      }, { headers: privateHeaders });
    }
    const previous = request.headers.get('x-intra-previous') ?? '';
    let fileName: string;
    try { fileName = decodeURIComponent(request.headers.get('x-file-name') ?? 'Listado_Transaccion.xlsx'); }
    catch { return supplyFailure(new Error('Nombre de archivo inválido')); }
    const saved = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${resource}))) AS lock`;
      const current = await latest(tx);
      if (current?.fingerprint === fingerprint) return false;
      if ((current?.fingerprint ?? '') !== previous) fail('STALE_VERSION');
      await audit(tx, session.actor, resource, event, {
        fingerprint, fileName: fileName.replace(/[^\p{L}\p{N} _().-]/gu, '_').slice(0, 150),
        importedAt: new Date().toISOString(), rows,
      } satisfies IntraTransactionReport);
      return true;
    });
    return NextResponse.json({ saved }, { headers: privateHeaders });
  } catch (error) { return supplyFailure(error); }
}
