import { describe, expect, it } from 'vitest';
import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { Material } from '@/contracts/operations';
import { stockCandidates, suggestedMoves, supplyDischarge, supplyDischargeView } from './supply-discharge';

const item = (over: Partial<Material> & { classification?: string; intraStatus?: string; invoice?: string } = {}): Material => {
  const { classification = 'NO_INCLUIDO', intraStatus = 'PENDIENTE', invoice = '', ...rest } = over;
  return { key: 'k1', formulario: 'FO-26-104512', group: '[#1] Insumo', index: '1.1A', description: 'Batería 12V', quantity: '2', siteCode: 'ST00078', siteName: 'Moreno', technician: 'Ana', image: null, imageDeclared: false, projects: ['BAS - Buenos Aires'], source: 'Sytex', syncedAt: '2026-11-05T00:00:00.000Z', editedAt: '2026-11-05T00:00:00.000Z', hash: 'h',
    review: { project: 'BAS - Buenos Aires', classification, intraStatus, invoiceNumber: invoice, countedQuantity: null, intraQuantity: null, notes: '', version: 1, sourceHash: 'h', updatedAt: '', updatedBy: '' },
    files: [], changed: false, missing: true, difference: null, ...rest } as Material;
};
const move = (over: Partial<IntraTransaction> = {}): IntraTransaction => ({ row: 1, date: '2026-12-01', invoice: '0004-00011178', product: 'Batería 12V', scope: 'BAS', operation: 'BAS', site: 'ST078', cell: '', link: null, billed: 10, used: 2, adjustment: 0, status: 'Aprobado', downloaded: true, duplicate: false, fuel: false, ...over });

describe('supply discharge status', () => {
  it('confirms the download when the listing covers the Sytex quantity', () => {
    const result = supplyDischarge(item(), [move()], [], true, false);
    expect(result).toEqual({ status: 'downloaded', excel: 2, invoice: '0004-00011178' });
  });
  it('keeps the manual OK when the listing has nothing yet', () => {
    expect(supplyDischarge(item({ intraStatus: 'DESCARGADO', invoice: 'A-1' }), [], [], true, false).status).toBe('manual');
    expect(supplyDischarge(item({ intraStatus: 'DESCARGADO', invoice: 'A-1' }), [], [], false, false).status).toBe('manual');
  });
  it('flags partial downloads, excess and changes in Sytex', () => {
    expect(supplyDischarge(item(), [move({ used: 1 })], [], true, false).status).toBe('partial');
    expect(supplyDischarge(item(), [move({ used: 3 })], [], true, false).status).toBe('review');
    expect(supplyDischarge(item({ changed: true }), [move()], [], true, false).status).toBe('review');
    expect(supplyDischarge(item(), [move()], [], true, true).status).toBe('review');
    expect(supplyDischarge(item({ classification: 'INCLUIDO', intraStatus: 'NO_CORRESPONDE' }), [move()], [], true, false).status).toBe('review');
  });
  it('accepts distilled water in liters against 5 L jugs', () => {
    const water = item({ description: 'Agua destilada', quantity: '2' });
    expect(supplyDischarge(water, [move({ product: 'Agua destilada', used: 10 })], [], true, false).status).toBe('downloaded');
    expect(supplyDischarge(water, [move({ product: 'Agua destilada', used: 2 })], [], true, false).status).toBe('downloaded');
  });
  it('separates suggestions, undefined, included and missing listing', () => {
    expect(supplyDischarge(item(), [], [move()], true, false)).toMatchObject({ status: 'suggested', invoice: '0004-00011178' });
    expect(supplyDischarge(item({ classification: 'PENDIENTE' }), [], [], true, false).status).toBe('undefined');
    expect(supplyDischarge(item({ classification: 'INCLUIDO', intraStatus: 'NO_CORRESPONDE' }), [], [], true, false).status).toBe('included');
    expect(supplyDischarge(item(), [], [], true, false).status).toBe('pending');
    expect(supplyDischarge(item(), [], [], false, false).status).toBe('unknown');
  });
  it('maps every status to one summary card', () => {
    expect(supplyDischargeView('unknown')).toBe('toDownload');
    expect(supplyDischargeView('suggested')).toBe('review');
    expect(supplyDischargeView('manual')).toBe('manual');
  });
});

describe('suggested moves without a Sytex link', () => {
  it('matches site without leading zeros, zone and material, skipping linked rows', () => {
    const items = [item(), item({ key: 'k2', description: 'Cable' }), item({ key: 'k3', siteCode: 'ST079' })];
    const found = suggestedMoves([move(), move({ row: 2 })], new Set([2]), items);
    expect([...found.keys()]).toEqual(['k1']);
    expect(found.get('k1')?.map(row => row.row)).toEqual([1]);
  });
});

describe('stock candidates', () => {
  it('lists pending insumos of the same zone and material, oldest first', () => {
    const items = [
      item({ key: 'new', editedAt: '2026-12-02T00:00:00.000Z' }),
      item({ key: 'old', editedAt: '2026-11-01T00:00:00.000Z' }),
      item({ key: 'done', intraStatus: 'DESCARGADO', invoice: 'A-1' }),
      item({ key: 'other', projects: ['NON'], review: null }),
    ];
    const status = (row: Material) => supplyDischarge(row, [], [], true, false).status;
    expect(stockCandidates(move(), items, status).map(c => c.item.key)).toEqual(['old', 'new']);
  });
});

describe('stock candidates and purchase date', () => {
  const status = (row: Material) => supplyDischarge(row, [], row.key === 'seen' ? [move()] : [], true, false).status;
  const items = [
    item({ key: 'before', editedAt: '2026-11-10T00:00:00.000Z' }),
    item({ key: 'same-day', editedAt: '2026-11-14T15:00:00.000Z' }),
    item({ key: 'after', editedAt: '2026-11-20T00:00:00.000Z' }),
    item({ key: 'seen', editedAt: '2026-11-21T00:00:00.000Z' }),
  ];
  it('only proposes forms from the purchase on, and never a possible download', () => {
    expect(stockCandidates(move(), items, status, '2026-11-14').map(c => c.item.key)).toEqual(['same-day', 'after']);
    expect(stockCandidates(move(), items, status).map(c => c.item.key)).toEqual(['before', 'same-day', 'after']);
  });
});

describe('suggestions within dates', () => {
  it('only proposes a use within about four months of the form', () => {
    const items = [item({ key: 'jan', editedAt: '2026-01-15T00:00:00.000Z' }), item({ key: 'nov', editedAt: '2026-11-20T00:00:00.000Z' })];
    expect([...suggestedMoves([move({ row: -5, date: '2026-11-25' })], new Set(), items).keys()]).toEqual(['nov']);
  });
});
