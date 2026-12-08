import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { Material } from '@/contracts/operations';
import { materialProduct } from './intra-transactions';
import { milli } from './intra-stock';
import { materialProject, supplyReviewInput } from './supply-review';

export const supplyDischargeLabels = {
  unavailable: 'Sin listado',
  included: 'No corresponde',
  absent: 'Sin coincidencia',
  pending: 'Sin descarga',
  partial: 'Parcial',
  complete: 'Completa',
  review: 'Revisar cruce',
} as const;
export type SupplyDischargeStatus = keyof typeof supplyDischargeLabels;

/** Only uniquely matched movements count towards an insumo. The report and the manual control are independent. */
export function supplyDischarge(
  item: Pick<Material, 'quantity' | 'review' | 'description'>,
  matched: readonly IntraTransaction[],
  candidates: readonly IntraTransaction[],
  hasReport: boolean,
) {
  const expected = item.quantity === null ? null : milli(Number(item.quantity));
  const posted = matched.filter(row => row.downloaded && !row.duplicate);
  const downloaded = posted.reduce((total, row) => total + milli(row.used), 0);
  const invoices = [...new Set(posted.map(row => row.invoice))];
  const discrepancy = candidates.some(row => !matched.length || materialProduct(row.product) === materialProduct(item.description)) || matched.some(row => row.adjustment !== 0 || row.duplicate);
  const included = item.review?.classification === 'INCLUIDO';
  let status: SupplyDischargeStatus = 'unavailable';
  if (included) status = matched.length || candidates.length ? 'review' : 'included';
  else if (hasReport) {
    if (discrepancy || downloaded > 0 && (expected === null || downloaded > expected)) status = 'review';
    else if (!matched.length) status = 'absent';
    else if (downloaded === 0) status = 'pending';
    else status = downloaded === expected ? 'complete' : 'partial';
  }
  return {
    status, downloaded: downloaded / 1000,
    remaining: expected !== null && !included && ['complete', 'partial', 'pending'].includes(status) ? (expected - downloaded) / 1000 : null,
    invoiceToConfirm: status === 'complete' && invoices.length === 1 ? invoices[0] : null,
  };
}

/** The existing review is the source of truth. When preconditions are missing, the row must open the review form. */
export function inlineSupplyReview(item: Material, invoiceToConfirm: string | null) {
  if (item.changed || !materialProject(item) || item.review?.classification !== 'NO_INCLUIDO') return null;
  if (item.review.intraStatus === 'DESCARGADO') {
    return supplyReviewInput(item, 'NO_INCLUIDO', false, item.review.invoiceNumber);
  }
  if (invoiceToConfirm && item.review.invoiceNumber && item.review.invoiceNumber !== invoiceToConfirm) return null;
  const invoice = item.review.invoiceNumber || invoiceToConfirm;
  if (!invoice || item.quantity === null || Number(item.quantity) <= 0) return null;
  // The entered invoice belongs to the manual control. A new report must never replace it implicitly.
  return supplyReviewInput(item, 'NO_INCLUIDO', true, invoice);
}
