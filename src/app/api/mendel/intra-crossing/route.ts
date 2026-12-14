import { NextResponse } from 'next/server';
import type { IntraTransactionReport } from '@/contracts/intra-transactions';
import { crossMendelWithIntra, crossingFrom, inCrossingScope, type CrossingPurchase } from '@/lib/mendel-intra-crossing';
import { operationalDateKey } from '@/lib/operational-timezone';
import { getPrismaClient } from '@/server/prisma';
import { requireAdminSession } from '@/server/services/auth-sessions';
import { latestIntraUsage } from '@/server/services/intra-usage';

export const dynamic = 'force-dynamic';

export async function GET() {
  const authorization = await requireAdminSession();
  if (!authorization.ok) return authorization.response;
  try {
    const db = getPrismaClient();
    const [purchases, [latestReport], usage] = await Promise.all([
      db.$queryRaw<{ id: string; date: Date; user: string | null; merchant: string | null; amount: string; currency: string; budget: string | null; status: string | null; invoice: string | null; comment: string | null; description: string | null; requires: boolean | null }[]>`
        SELECT t.transaction_id AS id, t.transaction_date AS date, t.user_name AS "user", t.merchant, t.total_amount::text AS amount, t.currency, t.budget, t.transaction_status AS status,
               COALESCE(NULLIF(d.manual_invoice,''), NULLIF(d.source_invoice,'')) AS invoice, c.comment, d.source_description AS description, d.requires_intra AS requires
        FROM mendel_transactions t LEFT JOIN mendel_purchase_details d ON d.transaction_id = t.transaction_id
        LEFT JOIN mendel_purchase_source_comments c ON c.transaction_id = t.transaction_id
        WHERE t.transaction_date >= ${new Date(crossingFrom + 'T00:00:00-03:00')}`,
      db.$queryRaw<{ detail: IntraTransactionReport }[]>`SELECT detail FROM ops_events WHERE resource_key='intra:transaction-report:v1' AND action='INTRA_TRANSACTION_REPORT' ORDER BY created_at DESC,id DESC LIMIT 1`,
      latestIntraUsage(db),
    ]);
    const items: CrossingPurchase[] = purchases.map(row => ({
      transactionId: row.id, date: operationalDateKey(row.date), user: row.user, merchant: row.merchant,
      amount: Number(row.amount), currency: row.currency, budget: row.budget, invoice: row.invoice, status: row.status, comment: row.comment, description: row.description, requiresIntra: row.requires,
    }));
    const excluded = new Map<string, number>();
    for (const item of items) {
      if (inCrossingScope(item.budget) || /rechaz/i.test(item.status ?? '')) continue;
      const name = item.budget || 'Sin presupuesto';
      excluded.set(name, (excluded.get(name) ?? 0) + 1);
    }
    return NextResponse.json({
      excluded: [...excluded].map(([budget, count]) => ({ budget, count })).sort((a, b) => b.count - a.count),
      rows: crossMendelWithIntra(items, latestReport?.detail.rows ?? [], usage?.rows ?? []), from: crossingFrom,
      intra: { listing: latestReport?.detail ? { fileName: latestReport.detail.fileName, importedAt: latestReport.detail.importedAt } : null, usage: usage ? { fileName: usage.fileName, importedAt: usage.importedAt } : null },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ code: 'CROSSING_UNAVAILABLE' }, { status: 500 });
  }
}
