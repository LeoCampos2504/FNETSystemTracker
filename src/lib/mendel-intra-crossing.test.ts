import { describe, expect, it } from 'vitest';
import type { IntraTransaction } from '@/contracts/intra-transactions';
import { crossMendelWithIntra, inCrossingScope, type CrossingPurchase } from './mendel-intra-crossing';

const purchase = (over: Partial<CrossingPurchase>): CrossingPurchase => ({ transactionId: 'T', date: '2026-10-05', user: 'Ana', merchant: 'YPF', amount: 100, currency: 'ARS', budget: 'CIVIL - NOA', invoice: '00351-00000352', status: 'CONFIRMADA', ...over });
const line = (over: Partial<IntraTransaction>): IntraTransaction => ({ row: 1, date: '2026-10-06', invoice: '0351-00000352', product: 'Gasoil Estandar', scope: '', operation: '', site: '', cell: '', link: null, billed: 10, used: 1, adjustment: 0, status: 'Descargado', downloaded: true, duplicate: false, fuel: true, ...over });

describe('crossMendelWithIntra', () => {
  it('matches invoices written with different padding', () => {
    const [row] = crossMendelWithIntra([purchase({})], [line({})]);
    expect(row).toMatchObject({ state: 'UPLOADED', lines: 1, downloaded: 1 });
  });
  it('marks an invoice absent from Intra as not uploaded and a purchase without invoice apart', () => {
    const rows = crossMendelWithIntra([purchase({ transactionId: 'A', invoice: '0001-00000009' }), purchase({ transactionId: 'B', invoice: null })], [line({})]);
    expect(rows.map(row => [row.transactionId, row.state]).sort()).toEqual([['A', 'NOT_UPLOADED'], ['B', 'NO_INVOICE']]);
  });
  it('keeps only CIVIL and COMBUSTIBLE purchases from September, without rejected ones', () => {
    const rows = crossMendelWithIntra([
      purchase({ transactionId: 'viaticos', budget: 'VIATICOS' }), purchase({ transactionId: 'old', date: '2026-08-31' }),
      purchase({ transactionId: 'rej', status: 'RECHAZADA' }), purchase({ transactionId: 'fuel', budget: 'COMBUSTIBLE' }),
    ], []);
    expect(rows.map(row => row.transactionId)).toEqual(['fuel']);
    expect(inCrossingScope('FLOTA VEHICULOS')).toBe(false);
  });
});
