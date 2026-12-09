import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { Material } from '@/contracts/operations';
import { fold, siteCodeKey, zoneCode } from './filters';
import { milli } from './intra-stock';
import { materialProject } from './supply-review';
import { hasCatalogFamily, isOutsourced, materialFamilies, materialFamily, sameMaterial } from './supply-family';

/** Where an insumo stands against the Intra transaction listing, as the control screen shows it. */
export type SupplyDischargeStatus = 'undefined' | 'included' | 'downloaded' | 'manual' | 'partial' | 'suggested' | 'review' | 'pending' | 'unknown';

export const supplyDischargeLabels: Record<SupplyDischargeStatus, string> = {
  undefined: 'Sin definir si es incluido',
  included: 'Incluido · no corresponde',
  downloaded: 'Descargado según Intra',
  manual: 'Descargado · OK manual',
  partial: 'Descarga parcial',
  suggested: 'Posible descarga · confirmar',
  review: 'Revisar cruce o cantidad',
  pending: 'Pendiente · sin descarga en listado',
  unknown: 'Pendiente · sin listado de Intra',
};

/** Groups of the summary cards. Each insumo counts in exactly one, besides "all". */
export type SupplyDischargeView = 'all' | 'toDownload' | 'downloaded' | 'manual' | 'partial' | 'review' | 'undefined' | 'included';
export const supplyDischargeView = (status: SupplyDischargeStatus): Exclude<SupplyDischargeView, 'all'> =>
  status === 'pending' || status === 'unknown' ? 'toDownload'
    : status === 'suggested' ? 'review'
      : status;

/**
 * Quantities Intra may hold for what Sytex declares. Distilled water is declared in
 * 5 L jugs in Sytex and downloaded in liters in Intra, so both readings are accepted.
 */
export function expectedIntraQuantities(item: Pick<Material, 'description' | 'quantity'>) {
  if (item.quantity === null || !Number.isFinite(Number(item.quantity))) return [];
  const quantity = milli(Number(item.quantity));
  return /agua destilada/.test(fold(item.description)) ? [quantity, quantity * 5] : [quantity];
}

const confirmed = (moves: IntraTransaction[]) => moves.filter(row => row.downloaded && !row.duplicate).reduce((sum, row) => sum + milli(row.used), 0);

export function supplyDischarge(item: Material, moves: IntraTransaction[], suggested: IntraTransaction[], report: boolean, ambiguous: boolean) {
  const review = item.review;
  const excel = confirmed(moves);
  const expected = expectedIntraQuantities(item);
  const manual = !item.changed && review?.classification === 'NO_INCLUIDO' && review.intraStatus === 'DESCARGADO';
  let status: SupplyDischargeStatus;
  const included = review?.classification === 'INCLUIDO';
  // An insumo included by contract with a download in Intra needs a second look.
  if (included && !item.changed && !ambiguous && excel === 0) status = 'included';
  else if (included || item.changed || ambiguous || moves.some(row => row.adjustment !== 0) || (excel > 0 && (!expected.length || excel > Math.max(...expected)))) status = 'review';
  else if (report && excel > 0 && expected.includes(excel)) status = 'downloaded';
  else if (manual) status = 'manual';
  else if (report && excel > 0) status = 'partial';
  else if (report && confirmed(suggested) > 0) status = 'suggested';
  else if (!review || review.classification === 'PENDIENTE') status = 'undefined';
  else status = report ? 'pending' : 'unknown';
  // The invoice to propose for a manual OK: the one already written, else the listing's.
  const invoice = review?.invoiceNumber || [...moves, ...suggested].find(row => row.downloaded && !row.duplicate)?.invoice || '';
  return { status, excel: excel / 1000, invoice };
}

/**
 * Listing movements whose Sytex link did not resolve (the tracker lacks half of the
 * forms' links) are proposed for the insumos of the same site, zone and material.
 * They are only suggestions: they never count as a confirmed download.
 */
const DAY = 86400000;
/** A use of Intra and a form in Sytex are compared only within about four months of each other. */
const near = (use: string, item: Material) => {
  const formDay = Date.parse((item.editedAt || item.syncedAt).slice(0, 10)), useDay = Date.parse(use);
  return !Number.isFinite(formDay) || !Number.isFinite(useDay) || Math.abs(useDay - formDay) <= 120 * DAY;
};

export function suggestedMoves(rows: IntraTransaction[], linked: Set<number>, items: Material[]) {
  const families = materialFamilies(items);
  const bySite = new Map<string, Material[]>();
  for (const item of items) {
    const project = materialProject(item);
    if (!project || !item.siteCode) continue;
    const key = JSON.stringify([siteCodeKey(item.siteCode), zoneCode(project)]);
    bySite.set(key, [...bySite.get(key) ?? [], item]);
  }
  const result = new Map<string, IntraTransaction[]>();
  for (const row of rows) {
    if (linked.has(row.row) || !row.site) continue;
    const here = bySite.get(JSON.stringify([siteCodeKey(row.site), row.operation.trim().toUpperCase()])) ?? [];
    // "Tercerizados": any material of the site the Intra catalog has no product for, with that quantity.
    const found = (isOutsourced(row.product)
      ? here.filter(item => !hasCatalogFamily(item.description) && item.quantity !== null && milli(Number(item.quantity)) === milli(row.used))
      : here.filter(item => sameMaterial(row.product, families.get(item.key)!, false))).filter(item => near(row.date, item));
    for (const item of found) result.set(item.key, [...result.get(item.key) ?? [], row]);
  }
  return result;
}

export type StockCandidate = { item: Material; status: SupplyDischargeStatus };

/**
 * Insumos still to download that could use an invoice's remaining stock in Intra:
 * same zone and material, oldest first. With the purchase date known, only forms dated (last edit
 * in Sytex) on or after it: stock bought later cannot have been used before. A "posible descarga"
 * is left out: the listing already shows a download for it.
 */
export function stockCandidates(row: Pick<IntraTransaction, 'product' | 'operation'>, items: Material[], status: (item: Material) => SupplyDischargeStatus, boughtOn?: string | null): StockCandidate[] {
  const zone = row.operation.trim().toUpperCase(), outsourced = isOutsourced(row.product);
  return items
    .filter(item => materialProject(item) && zoneCode(materialProject(item)) === zone
      && (!boughtOn || (item.editedAt || item.syncedAt).slice(0, 10) >= boughtOn)
      && (outsourced ? !hasCatalogFamily(item.description) : sameMaterial(row.product, materialFamily(item.description), false)))
    .map(item => ({ item, status: status(item) }))
    .filter(({ status }) => status === 'pending' || status === 'unknown' || status === 'undefined' || status === 'partial')
    .sort((a, b) => (a.item.editedAt ?? a.item.syncedAt).localeCompare(b.item.editedAt ?? b.item.syncedAt));
}
