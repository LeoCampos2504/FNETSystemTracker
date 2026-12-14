import { describe, expect, it } from 'vitest';
import { invoiceMatcher, type IntraInvoice } from './intra-invoice-list';

const inv = (invoice: string): IntraInvoice => ({ row: 2, invoice, region: 'BLAP', zone: 'BA', subZone: 'X', invoiceDate: '2026-12-01', loadedAt: '2026-12-02', total: 0, certifiable: 0, approvedDownload: false, settled: false, analystStatus: 'APROBADO', analystComment: '', contractorComment: '' });
const match = invoiceMatcher([inv('9286-00046046'), inv('4535-00000800'), inv('0003-00000083'), inv('0026-00000083'), inv('918-00025781')]);

describe('Intra invoice list matcher', () => {
  it('matches exactly ignoring zero padding', () => {
    expect(match('00004-00000800').matches).toEqual([]);
    expect(match('09286-00046046').matches[0]).toMatchObject({ approximate: false });
  });
  it('matches approximately when the point of sale differs by a leading digit', () => {
    expect(match('286-00046046').matches[0]).toMatchObject({ approximate: true });
    expect(match('14535-00000800').matches[0]).toMatchObject({ approximate: true });
    expect(match('0918-00025781').matches[0]).toMatchObject({ approximate: false });
    expect(match('6918-00025781').matches[0]).toMatchObject({ approximate: true });
  });
  it('does not guess when the point of sale is unrelated or several fit', () => {
    expect(match('00001-00000800').matches).toEqual([]);
    expect(match('00002-00000083').matches).toEqual([]);
    expect(match('0003-00000083').matches[0]).toMatchObject({ approximate: false });
    expect(match('00300-00000083').ambiguous).toEqual([]);
    expect(match(null)).toEqual({ matches: [], ambiguous: [] });
  });
});
