import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { Material, SiteFuelLoad } from '@/contracts/operations';
import { fold, siteCodeKey, zoneCode } from './filters';
import { milli } from './intra-stock';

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

type Source = { id: string; formCode: string; link: string | null; site: string; project: string; product: string; duplicate?: boolean };

// Remove typographic separators only. Product words, digits, units and dimensions must still match.
export const materialProduct = (value: string) => fold(value).replace(/[()_;:]/g, ' ').replace(/\s+/g, ' ').trim();

export function matchIntraTransactions(rows: IntraTransaction[], fuel: SiteFuelLoad[], materials: Material[]) {
  const candidates: Source[] = [
    ...fuel.map(load => ({ id: load.id, formCode: load.formCode, link: load.link, site: load.siteCode, project: load.project, product: load.fuel ?? '', duplicate: load.possibleDuplicate })),
    ...materials.flatMap(item => {
      const project = item.review?.project || (item.projects.length === 1 ? item.projects[0] : '');
      return [{ id: item.key, formCode: item.formulario, link: item.link ?? null, site: item.siteCode, project, product: item.description }];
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
  for (const row of rows) {
    const form = row.link && sytexFormLink(row.link);
    if (!form) continue;
    const group = byForm.get(JSON.stringify([form.id, siteCodeKey(row.site), row.operation])) ?? [];
    const fuelKind = fuelProduct(row.product);
    const uncertainFuel = fuelKind ? group.filter(candidate => !candidate.product.trim()) : [];
    const matching = group.filter(candidate => {
      if (!fuelKind) return materialProduct(row.product) === materialProduct(candidate.product);
      const other = fuelProduct(candidate.product);
      return other?.family === fuelKind.family && (!fuelKind.grade || !other.grade || other.grade === fuelKind.grade);
    });
    if (matching.length > 1 || matching[0]?.duplicate || row.duplicate || uncertainFuel.length) {
      ambiguous.push(row.row);
      const ids = [...new Set([...matching, ...uncertainFuel].map(candidate => candidate.id))];
      ids.forEach(id => reviewSources.add(id));
      // A matching form, site and operation identify the report evidence even
      // when several physical loads could account for the same movement.
      if (ids.length) formEvidence[row.row] = ids;
    }
    else if (matching.length === 1) links[row.row] = { id: matching[0].id, formCode: matching[0].formCode };
    else if (!fuelKind && group.length) {
      // A correct FO and site are useful to review a different product label, but never assign its quantity.
      ambiguous.push(row.row);
      formEvidence[row.row] = group.map(candidate => candidate.id);
      group.forEach(candidate => reviewSources.add(candidate.id));
    }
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
