import type { IntraTransaction, IntraUsage } from '@/contracts/intra-transactions';
import { fold } from './filters';
import { invoiceNumberKey } from './intra-transactions';
import { includedSupplyTerms, intraLoadedProducts, loadedProductHints } from './intra-supply-catalog';

/** Only these Mendel budgets are loaded to Intra: every CIVIL zone and COMBUSTIBLE. */
export const crossingFrom = '2026-09-01';
export const inCrossingScope = (budget: string | null | undefined) => {
  const name = fold(budget ?? '');
  return name.startsWith('civil') || name === 'combustible';
};

const mealPattern = /\b(almuerzos?|cenas?|comidas?|desayunos?|meriendas?|viandas?|refrigerios?|menu|viaticos?)\b/;
const toyotaPattern = /\btoyota\b/;
/** Why a Mendel purchase is outside the Intra cross-check (null when it belongs in it). */
export function outOfScopeReason(purchase: Pick<CrossingPurchase, 'budget' | 'comment' | 'description' | 'merchant' | 'status' | 'observation'>) {
  if (/rechaz/i.test(purchase.status ?? '')) return null; // rejected purchases are dropped, not reported
  if (!inCrossingScope(purchase.budget)) return purchase.budget || 'Sin presupuesto';
  const text = fold([purchase.comment, purchase.observation, purchase.description, purchase.merchant].join(' '));
  if (toyotaPattern.test(text)) return 'Toyota';
  if (mealPattern.test(text)) return 'Almuerzos y comidas';
  return null;
}

export type CrossingPurchase = {
  transactionId: string; date: string; user: string | null; merchant: string | null;
  amount: number; currency: string; budget: string | null; invoice: string | null; status: string | null;
  /** Comment typed in Mendel ("Notas" column of the export). */
  comment?: string | null;
  /** Mendel invoice description ("Descripcion" column). */
  description?: string | null;
  /** Manual "Debe cargarse en Intra" of the purchase: true / false / not decided. */
  requiresIntra?: boolean | null;
  /** Manual "Subido a Intra" of the purchase control: true / false / not confirmed. */
  manualUploaded?: boolean | null;
  /** FNET observation typed by hand in the purchase control. */
  observation?: string | null;
};

/** The observation says the purchase is an included supply ("incluido", "insumos incluidos"), not "no incluido". */
export const observationSaysIncluded = (text: string | null | undefined) => {
  const folded = fold(text ?? '');
  return /\bincluid[oa]s?\b/.test(folded) && !/\bno (esta |est[aá] )?incluid[oa]s?\b/.test(folded);
};
export type CrossingState = 'UPLOADED' | 'NOT_UPLOADED' | 'NO_INVOICE' | 'INCLUDED';
export type CrossingRow = CrossingPurchase & {
  state: CrossingState;
  /** Intra lines found for the invoice, in the transaction listing or the "Insumos" export. */
  lines: number; downloaded: number; products: string[]; rejected: number;
  /** Why it is an included supply (not loaded to Intra), or what to double-check. */
  reason: string | null;
  /** What decided the state: the Intra listing, a hand mark, an observation, keywords or nothing. */
  source: CrossingSource;
};
export type CrossingSource = 'LISTING' | 'MANUAL_UPLOADED' | 'OBSERVATION' | 'MANUAL_NOT_REQUIRED' | 'KEYWORDS' | 'NONE';

const includedPatterns = includedSupplyTerms.map(term => ({ label: term.label, regex: new RegExp('\\b(' + term.pattern + ')\\b') }));
const loadedHints = new RegExp('\\b(' + loadedProductHints + ')\\b');
const loadedNames = intraLoadedProducts.map(name => fold(name).trim()).filter(name => name.length >= 4);

/**
 * The text says the purchase is an included supply (not loaded to Intra). It is only reported when
 * nothing else in the text is a product that does get loaded: one such product is enough to load it.
 */
export function includedSupplyReason(text: string) {
  const folded = fold(text);
  let rest = folded, first: string | null = null;
  for (const term of includedPatterns) {
    const found = rest.match(term.regex);
    if (!found) continue;
    first ??= term.label;
    rest = rest.replace(new RegExp(term.regex.source, 'g'), ' ');
  }
  if (!first) return null;
  if (loadedNames.some(name => folded.includes(name)) || loadedHints.test(rest)) return null;
  return first;
}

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
    .filter(purchase => purchase.date >= crossingFrom && !/rechaz/i.test(purchase.status ?? '') && outOfScopeReason(purchase) === null)
    .map((purchase): CrossingRow => {
      const key = invoiceNumberKey(purchase.invoice);
      const found = key ? byInvoice.get(key) ?? [] : [];
      const empty = { lines: 0, downloaded: 0, products: [] as string[], rejected: 0 };
      if (!found.length) {
        // What was marked by hand in the purchase control always wins over the automatic guess.
        if (purchase.manualUploaded === true) return { ...purchase, ...empty, state: 'UPLOADED', source: 'MANUAL_UPLOADED', reason: 'Marcada a mano como subida' };
        if (observationSaysIncluded(purchase.observation)) return { ...purchase, ...empty, state: 'INCLUDED', source: 'OBSERVATION', reason: 'Tu observación dice que es incluido' };
        if (purchase.requiresIntra === false) return { ...purchase, ...empty, state: 'INCLUDED', source: 'MANUAL_NOT_REQUIRED', reason: 'Marcado a mano: no se carga en Intra' };
        const guess = purchase.requiresIntra === true || purchase.manualUploaded === false ? null : includedSupplyReason([purchase.comment, purchase.description].join(' '));
        if (guess) return { ...purchase, ...empty, state: 'INCLUDED', source: 'KEYWORDS', reason: 'Insumo incluido detectado: ' + guess };
        return { ...purchase, ...empty, state: key ? 'NOT_UPLOADED' : 'NO_INVOICE', source: 'NONE', reason: null };
      }
      return {
        ...purchase, state: 'UPLOADED', source: 'LISTING', reason: null, lines: found.length,
        downloaded: found.filter(line => line.downloaded && !line.duplicate).length,
        rejected: found.filter(line => /rechazado/i.test(line.status)).length,
        products: [...new Set(found.map(line => line.product))].slice(0, 4),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}
