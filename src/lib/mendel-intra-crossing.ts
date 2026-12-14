import type { IntraTransaction, IntraUsage } from '@/contracts/intra-transactions';
import { fold } from './filters';
import { invoiceNumberKey } from './intra-transactions';

/** Only these Mendel budgets are loaded to Intra: every CIVIL zone and COMBUSTIBLE. */
export const crossingFrom = '2026-09-01';
export const inCrossingScope = (budget: string | null | undefined) => {
  const name = fold(budget ?? '');
  return name.startsWith('civil') || name === 'combustible';
};

export type CrossingPurchase = {
  transactionId: string; date: string; user: string | null; merchant: string | null;
  amount: number; currency: string; budget: string | null; invoice: string | null; status: string | null;
  /** Comment typed in Mendel ("Notas" column of the export). */
  comment?: string | null;
};
export type CrossingState = 'UPLOADED' | 'NOT_UPLOADED' | 'NO_INVOICE';
export type CrossingRow = CrossingPurchase & {
  state: CrossingState;
  /** Intra lines found for the invoice, in the transaction listing or the "Insumos" export. */
  lines: number; downloaded: number; products: string[]; rejected: number;
};

/** Crosses each Mendel purchase with the Intra listing by invoice number (0004-00011178 = 00004-00011178). */
export function crossMendelWithIntra(purchases: CrossingPurchase[], listing: IntraTransaction[], usage: IntraUsage[] = []) {
  const byInvoice = new Map<string, IntraTransaction[]>();
  for (const line of [...listing, ...usage]) {
    const key = invoiceNumberKey(line.invoice);
    if (!key) continue;
    const group = byInvoice.get(key) ?? [];
    group.push(line);
    byInvoice.set(key, group);
  }
  return purchases
    .filter(purchase => purchase.date >= crossingFrom && inCrossingScope(purchase.budget) && !/rechaz/i.test(purchase.status ?? ''))
    .map((purchase): CrossingRow => {
      const key = invoiceNumberKey(purchase.invoice);
      if (!key) return { ...purchase, state: 'NO_INVOICE', lines: 0, downloaded: 0, products: [], rejected: 0 };
      const found = byInvoice.get(key) ?? [];
      return {
        ...purchase, state: found.length ? 'UPLOADED' : 'NOT_UPLOADED', lines: found.length,
        downloaded: found.filter(line => line.downloaded && !line.duplicate).length,
        rejected: found.filter(line => /rechazado/i.test(line.status)).length,
        products: [...new Set(found.map(line => line.product))].slice(0, 4),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}
