import { invoiceNumberKey } from './intra-transactions';

/** One invoice of the Intra "Listado de facturas" (already loaded in Intra, with its analyst review). */
export type IntraInvoice = {
  row: number; invoice: string; region: string; zone: string; subZone: string;
  invoiceDate: string; loadedAt: string; total: number; certifiable: number;
  approvedDownload: boolean; settled: boolean;
  /** APROBADO / REVISION / RECHAZADO, or empty when the analyst has not reviewed it yet. */
  analystStatus: string; analystComment: string; contractorComment: string;
};
export type IntraInvoiceReport = { fingerprint: string; fileName: string; importedAt: string; rows: IntraInvoice[] };

export type InvoiceMatch = { invoice: IntraInvoice; approximate: boolean };
export type InvoiceMatcher = (invoice: string | null | undefined) => { matches: InvoiceMatch[]; ambiguous: IntraInvoice[] };

/**
 * Mendel and Intra often differ by one digit of the point of sale ("286-00046046" vs
 * "9286-00046046", or "14535-00000800" vs "4535-00000800"). The number after the dash must match
 * exactly and the shorter point of sale (3 digits or more) must be the end of the longer one.
 * Those matches are flagged as approximate. If several different Intra invoices fit, nothing is
 * chosen and they are reported as ambiguous.
 */
export function invoiceMatcher(invoices: IntraInvoice[]): InvoiceMatcher {
  const exact = new Map<string, IntraInvoice[]>(), byNumber = new Map<string, IntraInvoice[]>();
  for (const invoice of invoices) {
    const key = invoiceNumberKey(invoice.invoice);
    if (!key) continue;
    const number = key.split('-')[1];
    exact.set(key, [...(exact.get(key) ?? []), invoice]);
    byNumber.set(number, [...(byNumber.get(number) ?? []), invoice]);
  }
  return value => {
    const key = invoiceNumberKey(value);
    if (!key) return { matches: [], ambiguous: [] };
    const hit = exact.get(key);
    if (hit) return { matches: hit.map(invoice => ({ invoice, approximate: false })), ambiguous: [] };
    const [point, number] = key.split('-');
    const fits = (byNumber.get(number) ?? []).filter(invoice => {
      const other = (invoiceNumberKey(invoice.invoice) ?? '').split('-')[0];
      const [short, long] = point.length <= other.length ? [point, other] : [other, point];
      return short.length >= 3 && short !== long && long.endsWith(short);
    });
    const points = new Set(fits.map(invoice => invoiceNumberKey(invoice.invoice)));
    if (points.size > 1) return { matches: [], ambiguous: fits };
    return { matches: fits.map(invoice => ({ invoice, approximate: true })), ambiguous: [] };
  };
}
