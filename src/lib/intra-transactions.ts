import type { IntraTransaction, IntraUsage } from '@/contracts/intra-transactions';
import type { Material, SiteFuelLoad } from '@/contracts/operations';
import { fold, siteCodeKey, zoneCode } from './filters';
import { milli } from './intra-stock';
import { hasCatalogFamily, isOutsourced, materialFamilies, sameMaterial } from './supply-family';

export function sytexFormLink(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !/^(?:[a-z0-9-]+\.)+sytex\.io$/i.test(url.hostname)) return null;
    const path = url.pathname.match(/^(?:\/[a-z]{2}\/\d+)?\/d\/f\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/?$/i);
    if (!path) return null;
    const orgId = url.searchParams.get('org_id');
    url.search = orgId && /^\d{1,12}$/.test(orgId) ? '?org_id=' + orgId : '';
    url.hash = '';
    return { id: path[1].toLowerCase(), url: url.href };
  } catch {
    return null;
  }
}

export function fuelProduct(value: string) {
  const description = fold(value);
  if (/^(gasoil|gas oil|diesel)\b/.test(description) && !/filtro|aceite|bidon|envase|capacidad/.test(description)) {
    return { family: 'diesel', grade: /premium|infinia|euro/.test(description) ? 'premium' : /estandar|comun|grado\s*2/.test(description) ? 'standard' : '' };
  }
  if (/^nafta\b/.test(description)) return { family: 'nafta', grade: /premium|infinia/.test(description) ? 'premium' : /super|estandar/.test(description) ? 'standard' : '' };
  return null;
}

type Source = { id: string; formCode: string; link: string | null; site: string; project: string; product: string; duplicate?: boolean; family?: string; quantity?: number | null };

export function matchIntraTransactions(rows: IntraTransaction[], fuel: SiteFuelLoad[], materials: Material[]) {
  const families = materialFamilies(materials);
  const candidates: Source[] = [
    ...fuel.map(load => ({ id: load.id, formCode: load.formCode, link: load.link, site: load.siteCode, project: load.project, product: load.fuel ?? '', duplicate: load.possibleDuplicate })),
    ...materials.flatMap(item => {
      const project = item.review?.project || (item.projects.length === 1 ? item.projects[0] : '');
      return [{ id: item.key, formCode: item.formulario, link: item.link ?? null, site: item.siteCode, project, product: item.description,
        family: families.get(item.key), quantity: item.quantity === null || !Number.isFinite(Number(item.quantity)) ? null : milli(Number(item.quantity)) }];
    }),
  ];
  const byForm = new Map<string, Source[]>();
  for (const candidate of candidates) {
    const form = candidate.link && sytexFormLink(candidate.link);
    if (!form || !candidate.site || !candidate.project) continue;
    const key = JSON.stringify([form.id, siteCodeKey(candidate.site), zoneCode(candidate.project)]);
    const group = byForm.get(key) ?? [];
    group.push(candidate);
    byForm.set(key, group);
  }
  const links: Record<number, { id: string; formCode: string }> = {};
  const ambiguous: number[] = [];
  const reviewSources = new Set<string>();
  const formEvidence: Record<number, string[]> = {};
  const groupOf = (row: IntraTransaction) => {
    const form = row.link && sytexFormLink(row.link);
    return form ? byForm.get(JSON.stringify([form.id, siteCodeKey(row.site), row.operation])) ?? [] : null;
  };
  const outsourced: IntraTransaction[] = [];
  const filled = new Set<string>();
  for (const row of rows) {
    const group = groupOf(row);
    if (!group) continue;
    const fuelKind = fuelProduct(row.product);
    if (!fuelKind && isOutsourced(row.product)) { outsourced.push(row); continue; }
    const uncertainFuel = fuelKind ? group.filter(candidate => !candidate.product.trim()) : [];
    let matching = group.filter(candidate => {
      if (!fuelKind) return candidate.family !== undefined && sameMaterial(row.product, candidate.family, true);
      const other = fuelProduct(candidate.product);
      return other?.family === fuelKind.family && (!fuelKind.grade || !other.grade || other.grade === fuelKind.grade);
    });
    // Two materials of the same family in one form (black and red cable): the quantity decides.
    // Identical lines (two oil filters of 1) take one download each, in order.
    if (!fuelKind && matching.length > 1) {
      const exact = matching.filter(candidate => candidate.quantity === milli(row.used));
      const free = exact.filter(candidate => !filled.has(candidate.id));
      if (exact.length === 1) matching = exact;
      else if (exact.length > 1 && free.length && !row.duplicate) matching = [free[0]];
    }
    if (!fuelKind && matching.length === 1 && matching[0].quantity === milli(row.used)) filled.add(matching[0].id);
    if (matching.length > 1 || matching[0]?.duplicate || row.duplicate || uncertainFuel.length) {
      ambiguous.push(row.row);
      const ids = [...new Set([...matching, ...uncertainFuel].map(candidate => candidate.id))];
      ids.forEach(id => reviewSources.add(id));
      // A matching form, site and operation identify the report evidence even
      // when several physical loads could account for the same movement.
      if (fuelKind && ids.length) formEvidence[row.row] = ids;
    }
    else if (matching.length === 1) links[row.row] = { id: matching[0].id, formCode: matching[0].formCode };
  }
  // "Tercerizados" names no material: within the same form it is the one material the quantity
  // explains, preferring what the Intra catalog has no product for (a chemical toilet, a service).
  // Otherwise nothing is linked and the screen proposes it for confirmation.
  const taken = new Set(Object.values(links).map(link => link.id));
  for (const row of outsourced) {
    if (row.duplicate) continue;
    const open = (groupOf(row) ?? []).filter(candidate => candidate.family !== undefined && !taken.has(candidate.id) && candidate.quantity === milli(row.used));
    const uncatalogued = open.filter(candidate => !hasCatalogFamily(candidate.product));
    const chosen = open.length === 1 ? open : uncatalogued.length === 1 ? uncatalogued : [];
    if (chosen.length === 1) { links[row.row] = { id: chosen[0].id, formCode: chosen[0].formCode }; taken.add(chosen[0].id); }
  }
  return { links, ambiguous, formEvidence, reviewSources: [...reviewSources] };
}

export const transactionInvoiceKey = (row: Pick<IntraTransaction, 'invoice' | 'product' | 'scope'>) => JSON.stringify([row.invoice, fold(row.product), fold(row.scope)]);

export function invoiceBalances(rows: IntraTransaction[]) {
  const groups = new Map<string, IntraTransaction[]>();
  for (const row of rows) {
    const key = transactionInvoiceKey(row);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return new Map([...groups].map(([key, group]) => {
    const billed = new Set(group.map(row => milli(row.billed)));
    const downloaded = group.filter(row => row.downloaded && !row.duplicate).reduce((sum, row) => sum + milli(row.used), 0);
    const total = milli(group[0].billed);
    const review = billed.size !== 1 || downloaded > total || group.some(row => row.duplicate || row.adjustment !== 0 || (!row.downloaded && !/rechazado/i.test(row.status)));
    return [key, { billed: billed.size === 1 ? total / 1000 : null, downloaded: downloaded / 1000, remaining: review ? null : (total - downloaded) / 1000 }] as const;
  }));
}

/** "0004-00011178", "00004-00011178" and "FC A 4-11178" are the same invoice. */
export function invoiceNumberKey(value: string | null | undefined) {
  const found = (value ?? '').match(/(\d{1,5})\s*-\s*(\d{1,8})(?!\d)/);
  return found ? Number(found[1]) + '-' + Number(found[2]) : null;
}

export type PurchaseDate = { date: string; source: 'INTRA' | 'MENDEL' };

/**
 * When each invoice of the listing was bought. The listing only has the date of each download,
 * so it comes from the Intra "Insumos" export (F. Factura) or the invoice date of the Intra stock
 * file (same invoice, product and region), or failing those from the purchase in Mendel with that
 * invoice number. The earliest wins within each source.
 */
export function purchaseDates(rows: IntraTransaction[], stock: Pick<IntraTransaction, 'invoice' | 'product' | 'scope' | 'date'>[], mendel: { invoice: string | null; date: string }[], usage: Pick<IntraUsage, 'invoice' | 'product' | 'scope' | 'purchaseDate'>[] = []) {
  const fromStock = new Map<string, string>(), fromMendel = new Map<string, string>(), fromUsage = new Map<string, string>(), fromUsageNumber = new Map<string, string>();
  for (const line of usage) {
    const key = transactionInvoiceKey(line), known = fromUsage.get(key), number = invoiceNumberKey(line.invoice), byNumber = number && fromUsageNumber.get(number);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(line.purchaseDate)) continue;
    if (!known || line.purchaseDate < known) fromUsage.set(key, line.purchaseDate);
    if (number && (!byNumber || line.purchaseDate < byNumber)) fromUsageNumber.set(number, line.purchaseDate);
  }
  for (const line of stock) {
    const key = transactionInvoiceKey(line), known = fromStock.get(key);
    if (/^\d{4}-\d{2}-\d{2}$/.test(line.date) && (!known || line.date < known)) fromStock.set(key, line.date);
  }
  for (const purchase of mendel) {
    const key = invoiceNumberKey(purchase.invoice), known = key && fromMendel.get(key);
    if (key && /^\d{4}-\d{2}-\d{2}$/.test(purchase.date) && (!known || purchase.date < known)) fromMendel.set(key, purchase.date);
  }
  const result: Record<string, PurchaseDate> = {};
  for (const row of rows) {
    const key = transactionInvoiceKey(row);
    if (result[key]) continue;
    const number = invoiceNumberKey(row.invoice) ?? '';
    const intra = fromUsage.get(key) ?? fromStock.get(key) ?? fromUsageNumber.get(number), bought = fromMendel.get(number);
    if (intra) result[key] = { date: intra, source: 'INTRA' };
    else if (bought) result[key] = { date: bought, source: 'MENDEL' };
  }
  return result;
}

/**
 * Uses of the "Insumos" export that the transaction listing does not show (mostly before July,
 * when the listing starts): same invoice, product, site and quantity count as the same use.
 */
export function usageOutsideListing(usage: IntraUsage[], listing: IntraTransaction[]) {
  const key = (row: IntraTransaction) => JSON.stringify([invoiceNumberKey(row.invoice) ?? row.invoice, fold(row.product), siteCodeKey(row.site), milli(row.used)]);
  const listed = new Map<string, number>();
  for (const row of listing) listed.set(key(row), (listed.get(key(row)) ?? 0) + 1);
  return usage.filter(row => {
    const left = listed.get(key(row)) ?? 0;
    if (left) listed.set(key(row), left - 1);
    return !left;
  });
}
