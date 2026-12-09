import { describe, expect, it } from 'vitest';
import type { IntraTransaction, IntraUsage } from '@/contracts/intra-transactions';
import type { Material, SiteFuelLoad } from '@/contracts/operations';
import { invoiceBalances, invoiceNumberKey, matchIntraTransactions, purchaseDates, sytexFormLink, transactionInvoiceKey, usageOutsideListing } from './intra-transactions';

const formId = '00000000-0000-4000-8000-000000000001';
const link = 'https://fv.sytex.io/es/1/d/f/' + formId;
const row: IntraTransaction = {
  row: 2, date: '2026-11-12', invoice: '0001-00000001', product: 'Gas Oil Estándar',
  scope: 'ARG - NON - Salta', operation: 'NON', site: 'ST00263', cell: 'ST263',
  link, billed: 500, used: 125.125, adjustment: 0, status: 'Descargado',
  downloaded: true, duplicate: false, fuel: true,
};
const load: SiteFuelLoad = {
  id: 'load', formCode: 'FO-26-000001', link, siteCode: 'ST263', siteName: 'Prueba',
  project: 'NON - MPC Operaciones', date: null, liters: 500, fuel: 'Diésel común',
  levelBefore: null, levelAfter: null, hourmeter: null, origin: '', source: 'Sytex',
};

describe('Intra transaction reconciliation', () => {
  it('counts split downloads once and keeps rejected quantities out of the total', () => {
    const rows = [row, { ...row, row: 3, used: 74.875 }, { ...row, row: 4, used: 50, status: 'Fecha: 30-11-2026 Rechazado', downloaded: false }];
    expect(invoiceBalances(rows).get(transactionInvoiceKey(row))).toEqual({ billed: 500, downloaded: 200, remaining: 300 });
    expect(Object.keys(matchIntraTransactions(rows, [load], []).links)).toEqual(['2', '3', '4']);
  });

  it.each([{ billed: 900 }, { adjustment: 10 }, { used: 450 }, { duplicate: true }])('keeps uncertain stock for review (%j)', change => {
    expect(invoiceBalances([row, { ...row, ...change, row: 3 }]).get(transactionInvoiceKey(row))?.remaining).toBeNull();
  });

  it('shows the invoice for the verified form/site while leaving overlapping loads unallocated', () => {
    const other = { ...load, id: 'other', fuel: null, possibleDuplicate: true };
    const result = matchIntraTransactions([row, { ...row, row: 3, site: 'ST264' }], [load, other], []);
    expect(result.links).toEqual({});
    expect(result.formEvidence).toEqual({ 2: ['load', 'other'] });
    expect(result.ambiguous).toEqual([2]);
  });

  it('requires the form, site, region and compatible product to agree', () => {
    expect(matchIntraTransactions([row], [load], []).links[2]?.id).toBe('load');
    for (const change of [{ siteCode: 'ST264' }, { project: 'BAM - Operaciones' }, { fuel: 'Gasoil premium' }, { link: null }]) {
      expect(matchIntraTransactions([row], [{ ...load, ...change }], []).links).toEqual({});
    }
    expect(matchIntraTransactions([row], [load, { ...load, id: 'other' }], [])).toMatchObject({ links: {}, ambiguous: [2], reviewSources: ['load', 'other'] });
    expect(matchIntraTransactions([{ ...row, duplicate: true }], [load], []).links).toEqual({});
    expect(sytexFormLink('https://claro.sytex.io.ejemplo.invalid/d/f/' + formId)).toBeNull();
  });
});

describe('Intra material reconciliation', () => {
  const sytexLink = 'https://claro.sytex.io/d/f/' + formId;
  const material = (key: string, description: string, quantity: string | null = '1'): Material => ({
    key, formulario: 'FO-26-715771', group: '[#1] Insumo', index: '1', description, quantity, siteCode: 'BA00172', siteName: 'Trenque Lauquen',
    technician: 'Ana', image: null, imageDeclared: false, projects: ['BAS - MPC'], source: 'Sytex', syncedAt: '2026-11-27T00:00:00.000Z', hash: 'h',
    link: sytexLink, review: null, files: [], changed: false, missing: true, difference: null,
  });
  const move = (product: string, used = 1, rowNumber = 2): IntraTransaction => ({ ...row, row: rowNumber, product, used, billed: 10, fuel: false,
    scope: 'BLAP - BAS - TRENQUE LAUQUEN', operation: 'BAS', site: 'BA00172', cell: 'BA00172', invoice: '0004-00001277' });

  it('links catalog products to the names technicians write in Sytex', () => {
    const result = matchIntraTransactions([move('Bateria 12v 110 Amp')], [], [material('bat', 'Batería 110 moura')]);
    expect(result.links[2]?.id).toBe('bat');
  });

  it('uses the quantity when two materials of the form share a family', () => {
    const items = [material('red', 'Cable rojo de 4mm', '2'), material('black', 'Cable negro 4mm', '3')];
    expect(matchIntraTransactions([move('Cable unipolar', 3)], [], items).links[2]?.id).toBe('black');
    expect(matchIntraTransactions([move('Cable unipolar', 5)], [], items)).toMatchObject({ links: {}, ambiguous: [2] });
  });

  it('assigns "Tercerizados" to the one material of the form the catalog lacks', () => {
    const items = [material('wc', 'Baño químico'), material('bat', 'Batería 110 moura'), material('ins', 'Insecticida', '2')];
    expect(matchIntraTransactions([move('Tercerizados')], [], items).links[2]?.id).toBe('wc');
    const twoServices = [...items, material('other', 'Desmalezado')];
    expect(matchIntraTransactions([move('Tercerizados')], [], twoServices)).toMatchObject({ links: {}, ambiguous: [] });
  });
});

describe('Intra purchase dates', () => {
  const sale = (invoice: string, product = 'Filtro AA 50x50x5', scope = 'BLAP - BAM - JUNIN'): IntraTransaction => ({ ...row, invoice, product, scope, date: '2026-12-01', fuel: false });
  it('normalizes invoice numbers', () => {
    expect(invoiceNumberKey('00004-00011178')).toBe(invoiceNumberKey('0004-00011178'));
    expect(invoiceNumberKey('FC A 4-11178')).toBe('4-11178');
    expect(invoiceNumberKey('sin factura')).toBeNull();
  });
  it('takes the Intra stock invoice date first and Mendel as fallback', () => {
    const rows = [sale('0001-00005046'), sale('0004-00001277', 'Tercerizados', 'BLAP - BAS - TRENQUE LAUQUEN'), sale('0009-00000001')];
    const stock = [{ invoice: '0001-00005046', product: 'Filtro AA 50x50x5', scope: 'BLAP - BAM - JUNIN', date: '2026-06-20' }];
    const mendel = [{ invoice: '0001-00005046', date: '2026-06-18' }, { invoice: '00004-00001277', date: '2026-11-16' }, { invoice: '0004-00001277', date: '2026-11-20' }];
    const dates = purchaseDates(rows, stock, mendel);
    expect(dates[transactionInvoiceKey(rows[0])]).toEqual({ date: '2026-06-20', source: 'INTRA' });
    expect(dates[transactionInvoiceKey(rows[1])]).toEqual({ date: '2026-11-16', source: 'MENDEL' });
    expect(dates[transactionInvoiceKey(rows[2])]).toBeUndefined();
  });
});

describe('Intra "Insumos" export in the cross', () => {
  const use = (over: Partial<IntraUsage> = {}): IntraUsage => ({ ...row, row: 9, invoice: '0001-00005046', product: 'Filtro AA 50x50x5', scope: 'BLAP - BAM - JUNIN', operation: 'BAM', site: 'BA00110', link: null, used: 2, fuel: false, date: '2026-06-02', purchaseDate: '2026-06-01', loadedAt: '2026-06-10', ...over });
  it('takes the purchase date of the export before the stock file and Mendel', () => {
    const listing = [{ ...use(), row: 2 } as IntraTransaction];
    const dates = purchaseDates(listing, [{ invoice: '0001-00005046', product: 'Filtro AA 50x50x5', scope: 'BLAP - BAM - JUNIN', date: '2026-06-20' }], [{ invoice: '0001-00005046', date: '2026-05-30' }], [use(), use({ purchaseDate: '2026-06-05' })]);
    expect(dates[transactionInvoiceKey(listing[0])]).toEqual({ date: '2026-06-01', source: 'INTRA' });
  });
  it('keeps only the uses the listing does not already show', () => {
    const listing = [{ ...use({ invoice: '00001-00005046', site: 'BA110' }), row: 2 } as IntraTransaction];
    const outside = usageOutsideListing([use(), use({ row: 10 }), use({ row: 11, site: 'BA00210' })], listing);
    expect(outside.map(r => r.row)).toEqual([10, 11]);
  });
});
