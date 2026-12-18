import type { IntraTransaction, IntraUsage } from '@/contracts/intra-transactions';
import { fold, siteCodeKey } from './filters';
import { invoiceNumberKey } from './intra-transactions';
import { invoiceMatcher, type IntraInvoice } from './intra-invoice-list';
import { includedSupplyTerms, intraLoadedProducts, loadedProductHints, toolsLabel } from './intra-supply-catalog';

/** Only these Mendel budgets are loaded to Intra: every CIVIL zone and COMBUSTIBLE (BIM and generator only). */
export const crossingFrom = '2026-09-01';
export const inCrossingScope = (budget: string | null | undefined) => {
  const name = fold(budget ?? '');
  return name.startsWith('civil') || name === 'combustible';
};

const mealPattern = /\b(almuerzos?|cenas?|comidas?|desayunos?|meriendas?|viandas?|refrigerios?|menu|viaticos?)\b/;
const toyotaPattern = /\btoyota\b/;
// Fuel is loaded only for the BIM tank or a generator. Mendel comments glue words ("Tanque BIMNCantidad").
const bimPattern = /\bbim(?!estr)/;
const generatorFuelPattern = /\bpara (el |un |los )?(ge(?![a-z])|grupos?\b|generador)|\b(nafta|combustible|gas ?oil|diesel)( \w+){0,2} (ge(?![a-z])|grupos? (electrogeno|portatil)|generador)/;
const generatorPattern = /\bge(?![a-z])|\bgrupos? (electrogenos?|portatil)|\bgenerador/;
const vehiclePattern = /\b(camionetas?|hilux|fiorino|vehiculos?|patente)\b/;
const fuelForSite = (text: string) => bimPattern.test(text) || generatorFuelPattern.test(text) || (generatorPattern.test(text) && !vehiclePattern.test(text));
const fuelComment = (purchase: Pick<CrossingPurchase, 'comment' | 'description' | 'observation'>) => fold([purchase.comment, purchase.observation, purchase.description].join(' '));
/** Mendel drops line breaks, gluing the signature or the form number to the last word ("motoguadañaok - Eugenia"). */
const unglue = (text: string) => fold(text).replace(/ok ?- ?(?=eugenia)/g, ' ok - ').replace(/(?=(fo|ta)-\d{2}-\d)/g, ' ');
/** Why a Mendel purchase is outside the Intra cross-check (null when it belongs in it). */
export function outOfScopeReason(purchase: Pick<CrossingPurchase, 'budget' | 'comment' | 'description' | 'merchant' | 'status' | 'observation' | 'requiresIntra' | 'manualUploaded'>) {
  if (/rechaz/i.test(purchase.status ?? '')) return null; // rejected purchases are dropped, not reported
  if (!inCrossingScope(purchase.budget)) return purchase.budget || 'Sin presupuesto';
  const text = unglue([purchase.comment, purchase.observation, purchase.description, purchase.merchant].join(' '));
  if (toyotaPattern.test(text)) return 'Toyota';
  if (mealPattern.test(text)) return 'Almuerzos y comidas';
  // A fuel purchase with no comment stays in the cross-check to be confirmed; hand marks always win.
  const marked = purchase.requiresIntra === true || purchase.manualUploaded === true;
  if (fold(purchase.budget ?? '') === 'combustible' && !marked && fuelComment(purchase) && !fuelForSite(text)) return 'Combustible fuera del BIM y GE';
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
  /** Manual "Descargado en Intra" of the purchase control. */
  manualDownloaded?: boolean | null;
  /** FNET observation typed by hand in the purchase control. */
  observation?: string | null;
};

/** The observation says the purchase is an included supply ("incluido", "insumos incluidos"), not "no incluido". */
export const observationSaysIncluded = (text: string | null | undefined) => {
  const folded = fold(text ?? '');
  return /\bincluid[oa]s?\b/.test(folded) && !/\bno (esta |est[aá] )?incluid[oa]s?\b/.test(folded);
};
/** Hand-written observations that decide on their own: a tool or a charge to the person is not loaded. */
export const observationNotLoadedReason = (text: string | null | undefined) => {
  if (observationSaysIncluded(text)) return 'Tu observación dice que es incluido';
  const folded = fold(text ?? '');
  if (/\bherramientas?\b/.test(folded)) return 'Tu observación dice herramienta';
  return /\bdescuento\b/.test(folded) ? 'Tu observación dice descuento' : null;
};
export const observationSaysUploaded = (text: string | null | undefined) => {
  const folded = fold(text ?? '');
  return /\bsubid[ao]s?\b/.test(folded) && !/\bno (fue |esta )?subid[ao]s?\b/.test(folded);
};
export type CrossingState = 'UPLOADED' | 'NOT_UPLOADED' | 'NO_INVOICE' | 'INCLUDED' | 'DOUBTFUL';

/** Days around the purchase date in which an Intra use of the same site counts as a possible match. */
export const doubtfulWindowDays = 10;
/** Site codes ("ST00165", "BA469") and Sytex forms ("FO-26-799573") written in the Mendel text. */
export function sitesAndForms(text: string | null | undefined) {
  const folded = unglue(text ?? '');
  const sites = [...new Set([...folded.matchAll(/\b(st|ba|sf|ca|no|pc|ne|cu|ml)\s?-?(\d{3,6})\b/g)].map(found => siteCodeKey(found[1].toUpperCase() + found[2].padStart(5, '0'))))];
  const forms = [...new Set([...folded.matchAll(/\bfo\s*[-+]?\s*(\d{2})\s*[-+]?\s*(\d{5,7})\b/g)].map(found => `FO-${found[1]}-${found[2]}`))];
  return { sites, forms };
}
const dayNumber = (date: string) => Math.floor(Date.parse(date.slice(0, 10) + 'T00:00:00Z') / 86_400_000);
export type CrossingRow = CrossingPurchase & {
  state: CrossingState;
  /** Intra lines found for the invoice, in the transaction listing or the "Insumos" export. */
  lines: number; downloaded: number; products: string[]; rejected: number;
  /** Why it is an included supply (not loaded to Intra), or what to double-check. */
  reason: string | null;
  /** Sites and forms found in the Mendel comment, description and observation. */
  sites: string[]; forms: string[];
  /** What decided the state: the Intra listing, a hand mark, an observation, keywords or nothing. */
  source: CrossingSource;
  /** The invoice of the Intra invoice list that matched, with the analyst review (approximate = point of sale differs by a digit). */
  intraInvoice?: { invoice: string; region: string; zone: string; subZone: string; analystStatus: string; analystComment: string; contractorComment: string; approximate: boolean } | null;
};
export type CrossingSource = 'LISTING' | 'SITE_DATE' | 'INVOICE_LIST' | 'INVOICE_LIST_APPROX' | 'MANUAL_UPLOADED' | 'OBSERVATION' | 'MANUAL_NOT_REQUIRED' | 'KEYWORDS' | 'NONE';

const includedPatterns = includedSupplyTerms.map(term => ({ label: term.label, regex: new RegExp('\\b(' + term.pattern + ')\\b') }));
const loadedHints = new RegExp('\\b(' + loadedProductHints + ')\\b');
// Herbicides and poisons are in the Intra catalog but are never loaded; "General" and "Generico" are placeholders.
const loadedNames = new RegExp('\\b(' + intraLoadedProducts.map(name => fold(name))
  .filter(name => name.length >= 4 && !/herbicida|veneno|cipermetrina|^general$|^generico$/.test(name))
  .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(es|s)?\\b');

/**
 * The text says the purchase is an included supply (not loaded to Intra). It is only reported when
 * nothing else in the text is a product that does get loaded: one such product is enough to load it.
 */
export function includedSupplyReason(text: string) {
  const folded = unglue(text);
  let rest = folded, named = folded, first: string | null = null;
  for (const term of includedPatterns) {
    // Repairs and spare parts of a tool are not the tool itself.
    if (term.label === toolsLabel && /reparaci|repuesto|arreglo|service/.test(folded)) continue;
    const found = rest.match(term.regex);
    if (!found) continue;
    first ??= term.label;
    rest = rest.replace(new RegExp(term.regex.source, 'g'), ' ');
    if (term.label === toolsLabel) named = named.replace(new RegExp(term.regex.source, 'g'), ' ');
  }
  if (!first) return null;
  if (loadedNames.test(named) || loadedHints.test(rest)) return null;
  return first;
}

/** Crosses each Mendel purchase with the Intra listing by invoice number (0004-00011178 = 00004-00011178). */
export function crossMendelWithIntra(purchases: CrossingPurchase[], listing: IntraTransaction[], usage: IntraUsage[] = [], invoices: IntraInvoice[] = []) {
  const matchInvoice = invoiceMatcher(invoices);
  const byInvoice = new Map<string, IntraTransaction[]>();
  for (const line of [...listing, ...usage]) {
    const key = invoiceNumberKey(line.invoice);
    if (!key) continue;
    const group = byInvoice.get(key) ?? [];
    group.push(line);
    byInvoice.set(key, group);
  }
  const sitedLines = ([...listing, ...usage] as Array<IntraTransaction & { purchaseDate?: string }>).filter(line => line.site);
  return purchases
    .filter(purchase => purchase.date >= crossingFrom && !/rechaz/i.test(purchase.status ?? '') && outOfScopeReason(purchase) === null)
    .map((purchase): CrossingRow => {
      const row = classify(purchase);
      if (row.state !== 'NOT_UPLOADED' && row.state !== 'NO_INVOICE') return { ...row, ...mentioned(purchase) };
      // Fallback when the invoice does not match: same site in Intra within ±10 days. Only doubtful, never uploaded.
      const text = mentioned(purchase), day = dayNumber(purchase.date);
      const near = text.sites.length && purchase.manualUploaded !== false ? sitedLines.filter(line => text.sites.includes(siteCodeKey(line.site)) && Math.abs(dayNumber(line.purchaseDate || line.date) - day) <= doubtfulWindowDays) : [];
      if (!near.length) return { ...row, ...text };
      const invoices = [...new Set(near.map(line => line.invoice))].slice(0, 3).join(', ');
      return { ...row, ...text, state: 'DOUBTFUL', source: 'SITE_DATE', reason: `Solo coincide el sitio y la fecha (±${doubtfulWindowDays} días) con ${invoices} de Intra: revisar`, lines: near.length, downloaded: near.filter(line => line.downloaded && !line.duplicate).length, products: [...new Set(near.map(line => line.product))].slice(0, 4) };
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  function mentioned(purchase: CrossingPurchase) { return sitesAndForms([purchase.comment, purchase.observation, purchase.description].join(' ')); }
  function classify(purchase: CrossingPurchase): Omit<CrossingRow, 'sites' | 'forms'> {
      const key = invoiceNumberKey(purchase.invoice);
      const found = key ? byInvoice.get(key) ?? [] : [];
      const empty = { lines: 0, downloaded: 0, products: [] as string[], rejected: 0 };
      if (!found.length) {
        // The Intra invoice list is one more automatic source: what was marked by hand still wins over it.
        const { matches, ambiguous } = matchInvoice(purchase.invoice);
        const first = matches[0] ?? null;
        const match = first ? { invoice: first.invoice.invoice, region: first.invoice.region, zone: first.invoice.zone, subZone: first.invoice.subZone, analystStatus: first.invoice.analystStatus, analystComment: first.invoice.analystComment, contractorComment: first.invoice.contractorComment, approximate: first.approximate } : null;
        const manual = { ...empty, intraInvoice: match };
        // What was marked by hand in the purchase control always wins over the automatic guess.
        if (purchase.manualUploaded === true) return { ...purchase, ...manual, state: 'UPLOADED', source: 'MANUAL_UPLOADED', reason: 'Marcada a mano como subida' };
        const notLoaded = observationNotLoadedReason(purchase.observation);
        if (notLoaded) return { ...purchase, ...manual, state: 'INCLUDED', source: 'OBSERVATION', reason: notLoaded };
        if (observationSaysUploaded(purchase.observation) && purchase.manualUploaded !== false) return { ...purchase, ...manual, state: 'UPLOADED', source: 'MANUAL_UPLOADED', reason: 'Tu observación dice que está subida' };
        if (purchase.requiresIntra === false) return { ...purchase, ...manual, state: 'INCLUDED', source: 'MANUAL_NOT_REQUIRED', reason: 'Marcado a mano: no se carga en Intra' };
        if (match) return { ...purchase, ...empty, state: 'UPLOADED', source: match.approximate ? 'INVOICE_LIST_APPROX' : 'INVOICE_LIST', reason: match.approximate ? `Coincidencia aproximada con ${match.invoice} de Intra: revisar` : null, intraInvoice: match };
        const unclearFuel = fold(purchase.budget ?? '') === 'combustible' && !fuelComment(purchase);
        const guess = purchase.requiresIntra === true || purchase.manualUploaded === false ? null : includedSupplyReason([purchase.comment, purchase.description].join(' '));
        if (guess) return { ...purchase, ...empty, state: 'INCLUDED', source: 'KEYWORDS', reason: 'Insumo incluido detectado: ' + guess };
        return { ...purchase, ...empty, state: key ? 'NOT_UPLOADED' : 'NO_INVOICE', source: 'NONE', reason: unclearFuel ? 'Combustible sin comentario: confirmar si es del BIM o GE' : ambiguous.length ? 'Podría ser ' + [...new Set(ambiguous.map(item => item.invoice))].join(' o ') + ' de Intra: confirmar' : null };
      }
      return {
        ...purchase, state: 'UPLOADED', source: 'LISTING', reason: purchase.manualUploaded === false ? 'Figura en Intra, pero la marcaste como no cargada: revisar' : null, lines: found.length,
        downloaded: found.filter(line => line.downloaded && !line.duplicate).length,
        rejected: found.filter(line => /rechazado/i.test(line.status)).length,
        products: [...new Set(found.map(line => line.product))].slice(0, 4),
      };
  }
}
