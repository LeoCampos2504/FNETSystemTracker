import { readSheet } from 'read-excel-file/node';
import type { IntraUsage } from '@/contracts/intra-transactions';
import { fold } from '@/lib/filters';
import { intraScopeParts } from '@/lib/intra-stock';
import { fuelProduct } from '@/lib/intra-transactions';
import { inspectIntraXlsx, intraCivilDate, intraHash, intraQuantity } from './intra-stock-import';
import { SupplyError } from './services/supply-control';

/**
 * The Intra "Insumos" export: one row per use, with the purchase date (F. Factura) and the date
 * of use (F. Uso) since January. It has a title row above the headers and no link to the form
 * (the "Tarea" column only says "Abrir"). Intra writes it uncompressed, so it is larger than the
 * other Intra files.
 */
export const INTRA_USAGE_FILE_LIMIT = 10 * 1024 * 1024;
const required = ['f. factura', 'factura', 'f. carga', 'f. uso', 'producto', 'region', 'cellid', 'cant.fact.', 'cant.usada', 'estado'];
const maxRows = 20000;
const invalid = (code: string): never => { throw new SupplyError(code, 422); };
const cell = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

export function parseUsageRows(sheet: unknown[][]): IntraUsage[] {
  if (sheet.length > maxRows + 2 || sheet.some(row => row.length > 30)) invalid('INTRA_TRANSACTION_LIMIT');
  const headerAt = sheet.slice(0, 5).findIndex(row => required.every(label => row.some(value => fold(cell(value)) === label)));
  if (headerAt < 0) invalid('INTRA_USAGE_HEADERS');
  const labels = sheet[headerAt].map(value => fold(cell(value)));
  if (required.some(label => labels.filter(value => value === label).length !== 1)) invalid('INTRA_USAGE_HEADERS');
  const occurrences = new Map<string, number>();
  const rows = sheet.slice(headerAt + 1).flatMap((values, index) => {
    if (values.every(value => value === null || value === undefined || value === '')) return [];
    const get = (key: string) => values[labels.indexOf(key)];
    const invoice = cell(get('factura')), product = cell(get('producto')), scope = cell(get('region'));
    const site = cell(get('cellid')), status = cell(get('estado')).slice(0, 300); // Intra appends long [OBS] notes.
    if (!invoice || !product || !scope || !site || !status ||
      [invoice, product, scope, site, status].some(value => value.length > 300)) invalid('INTRA_TRANSACTION_ROW');
    let operation: string;
    try { operation = intraScopeParts(scope).operation; } catch { return invalid('INTRA_TRANSACTION_ROW'); }
    const base = {
      date: intraCivilDate(get('f. uso')), purchaseDate: intraCivilDate(get('f. factura')), loadedAt: intraCivilDate(get('f. carga')),
      invoice, product, scope, operation, site, cell: site.slice(0, 100), link: null,
      billed: intraQuantity(get('cant.fact.')), used: intraQuantity(get('cant.usada')), adjustment: 0, status,
      // "Aprobado" comes after "Descargado" in Intra: both are uses already loaded.
      downloaded: /^(descargado|aprobado)\b/.test(fold(status)), fuel: !!fuelProduct(product),
    };
    const identity = intraHash([base.date, base.purchaseDate, invoice, fold(product), fold(scope), site.toUpperCase(), base.billed, base.used, fold(status)]);
    occurrences.set(identity, (occurrences.get(identity) ?? 0) + 1);
    return [{ ...base, row: headerAt + index + 2, identity }];
  });
  if (!rows.length) invalid('INTRA_TRANSACTION_ROW');
  return rows.map(({ identity, ...row }) => ({ ...row, duplicate: (occurrences.get(identity) ?? 0) > 1 }));
}

export async function parseUsageXlsx(bytes: Uint8Array) {
  inspectIntraXlsx(bytes, maxRows + 3, INTRA_USAGE_FILE_LIMIT);
  try { return parseUsageRows(await readSheet(Buffer.from(bytes), { trim: false })); }
  catch (error) { if (error instanceof SupplyError) throw error; return invalid('INTRA_TRANSACTION_ROW'); }
}
