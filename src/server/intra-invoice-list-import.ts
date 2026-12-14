import { readSheet } from 'read-excel-file/node';
import type { IntraInvoice } from '@/lib/intra-invoice-list';
import { fold } from '@/lib/filters';
import { inspectIntraXlsx, intraCivilDate } from './intra-stock-import';
import { SupplyError } from './services/supply-control';

/** The Intra "Listado de facturas" export: one row per invoice already loaded, with the analyst review. */
export const INTRA_INVOICE_FILE_LIMIT = 5 * 1024 * 1024;
const required = ['region', 'zona', 'subzona', 'fecha_fact', 'fecha_carga', 'nrofactura', 'montototal', 'estadoanalista'];
const maxRows = 20000;
const invalid = (code: string): never => { throw new SupplyError(code, 422); };
const cell = (value: unknown, max = 500) => {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return text.length > max ? invalid('INTRA_TRANSACTION_ROW') : text;
};
const amount = (value: unknown) => {
  if (value === null || value === undefined || value === '') return 0;
  const number = typeof value === 'number' ? value : Number(String(value).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(number) ? number : invalid('INTRA_NUMBER_INVALID');
};

export function parseInvoiceRows(sheet: unknown[][]): IntraInvoice[] {
  if (sheet.length > maxRows + 1 || sheet.some(row => row.length > 40)) invalid('INTRA_TRANSACTION_LIMIT');
  const labels = (sheet[0] ?? []).map(value => fold(cell(value)));
  if (required.some(label => labels.filter(value => value === label).length !== 1)) invalid('INTRA_INVOICE_HEADERS');
  const rows = sheet.slice(1).flatMap((values, index) => {
    if (values.every(value => value === null || value === undefined || value === '')) return [];
    const get = (key: string) => values[labels.indexOf(key)];
    const invoice = cell(get('nrofactura'));
    if (!invoice || !/\d\s*-\s*\d/.test(invoice)) invalid('INTRA_TRANSACTION_ROW');
    return [{
      row: index + 2, invoice, region: cell(get('region')), zone: cell(get('zona')), subZone: cell(get('subzona')),
      invoiceDate: intraCivilDate(get('fecha_fact')), loadedAt: intraCivilDate(get('fecha_carga')),
      total: amount(get('montototal')), certifiable: amount(get('montocertificable')),
      approvedDownload: fold(cell(get('descargaaprobada'))) === 'si', settled: fold(cell(get('liquidada'))) === 'si',
      analystStatus: cell(get('estadoanalista')).toUpperCase(), analystComment: cell(get('comentarioanalista')),
      contractorComment: cell(get('comentcontratista')),
    }];
  });
  if (!rows.length) invalid('INTRA_TRANSACTION_ROW');
  return rows;
}

export async function parseInvoiceXlsx(bytes: Uint8Array) {
  inspectIntraXlsx(bytes, maxRows + 2, INTRA_INVOICE_FILE_LIMIT);
  try { return parseInvoiceRows(await readSheet(Buffer.from(bytes), { trim: false })); }
  catch (error) { if (error instanceof SupplyError) throw error; return invalid('INTRA_TRANSACTION_ROW'); }
}
