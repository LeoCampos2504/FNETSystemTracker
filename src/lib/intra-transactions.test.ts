import { describe, expect, it } from 'vitest';
import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { SiteFuelLoad } from '@/contracts/operations';
import { invoiceBalances, matchIntraTransactions, sytexFormLink, transactionInvoiceKey } from './intra-transactions';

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
