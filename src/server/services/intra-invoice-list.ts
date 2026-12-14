import type { IntraInvoiceReport } from '@/lib/intra-invoice-list';
import type { getPrismaClient } from '../prisma';

export const intraInvoiceResource = 'intra:invoice-list:v1';
export const intraInvoiceEvent = 'INTRA_INVOICE_LIST';
type Reader = Pick<ReturnType<typeof getPrismaClient>, '$queryRaw'>;

/** Last imported Intra invoice list, kept in the audit log like the transaction listing. */
export async function latestIntraInvoices(db: Reader) {
  const [row] = await db.$queryRaw<{ detail: IntraInvoiceReport }[]>`SELECT detail FROM ops_events WHERE resource_key=${intraInvoiceResource} AND action=${intraInvoiceEvent} ORDER BY created_at DESC,id DESC LIMIT 1`;
  return row?.detail ?? null;
}
