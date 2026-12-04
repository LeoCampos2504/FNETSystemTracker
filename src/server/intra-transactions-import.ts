import { readSheet } from 'read-excel-file/node';
import type { IntraTransaction } from '@/contracts/intra-transactions';
import { fold } from '@/lib/filters';
import { intraScopeParts } from '@/lib/intra-stock';
import { fuelProduct, sytexFormLink } from '@/lib/intra-transactions';
import { inspectIntraXlsx, intraCivilDate, intraHash, intraQuantity } from './intra-stock-import';
import { SupplyError } from './services/supply-control';

const required = ['fecha', 'factura', 'producto', 'region', 'tarea', 'cellid', 'acronimo', 'cant.fact.', 'cant.usada', 'cant.ajuste', 'estado'];
const maxRows = 5000;
const invalid = (code: string): never => { throw new SupplyError(code, 422); };
const cell = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

export function parseTransactionRows(sheet: unknown[][]): IntraTransaction[] {
  if (sheet.length > maxRows + 1 || sheet.some(row => row.length > 30)) invalid('INTRA_TRANSACTION_LIMIT');
  const labels = (sheet[0] ?? []).map(value => fold(cell(value)));
  if (required.some(label => labels.filter(value => value === label).length !== 1)) invalid('INTRA_TRANSACTION_HEADERS');
  const occurrences = new Map<string, number>();
  const rows = sheet.slice(1).flatMap((values, index) => {
    if (values.every(value => value === null || value === undefined || value === '')) return [];
    const get = (key: string) => values[labels.indexOf(key)];
    const invoice = cell(get('factura')), product = cell(get('producto')), scope = cell(get('region'));
    const site = cell(get('acronimo')) || cell(get('cellid'));
    const status = cell(get('estado'));
    if (!invoice || !product || !scope || !site || !status ||
      [invoice, product, scope, site, status].some(value => value.length > 300)) invalid('INTRA_TRANSACTION_ROW');
    let operation: string;
    try { operation = intraScopeParts(scope).operation; } catch { return invalid('INTRA_TRANSACTION_ROW'); }
    const form = sytexFormLink(cell(get('tarea')));
    const rawAdjustment = get('cant.ajuste');
    const negative = cell(rawAdjustment).startsWith('-');
    const adjustment = negative ? -intraQuantity(cell(rawAdjustment).slice(1)) : intraQuantity(rawAdjustment);
    const base = {
      date: intraCivilDate(get('fecha')), invoice, product, scope, operation, site, cell: cell(get('cellid')).slice(0, 100),
      link: form?.url ?? null, billed: intraQuantity(get('cant.fact.')), used: intraQuantity(get('cant.usada')),
      adjustment, status, downloaded: fold(status) === 'descargado', fuel: !!fuelProduct(product),
    };
    const identity = intraHash([base.date, invoice, fold(product), fold(scope), site.toUpperCase(), form?.id ?? cell(get('tarea')), base.billed, base.used, adjustment, fold(status)]);
    occurrences.set(identity, (occurrences.get(identity) ?? 0) + 1);
    return [{ ...base, row: index + 2, identity }];
  });
  if (!rows.length) invalid('INTRA_TRANSACTION_ROW');
  return rows.map(({ identity, ...row }) => ({ ...row, duplicate: (occurrences.get(identity) ?? 0) > 1 }));
}

export async function parseTransactionXlsx(bytes: Uint8Array) {
  inspectIntraXlsx(bytes, maxRows + 1);
  try { return parseTransactionRows(await readSheet(Buffer.from(bytes), { trim: false })); }
  catch (error) { if (error instanceof SupplyError) throw error; return invalid('INTRA_TRANSACTION_ROW'); }
}
