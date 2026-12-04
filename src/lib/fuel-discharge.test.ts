import { describe, expect, it } from 'vitest';
import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { SiteFuelLoad } from '@/contracts/operations';
import { fuelDischarge } from './fuel-discharge';

const load: SiteFuelLoad = {
  id: 'load', formCode: 'FO-01', link: null, siteCode: 'ST01', siteName: 'Sitio de prueba',
  project: 'NON - MPC', date: null, liters: 100, fuel: 'Gasoil', levelBefore: '30',
  levelAfter: '70', hourmeter: '123', origin: 'PREVENTIVO', source: 'Sytex',
};
const move: IntraTransaction = {
  row: 2, date: '2026-11-12', invoice: '01-001', product: 'Gasoil estándar',
  scope: 'ARG - NON - Salta', operation: 'NON', site: 'ST01', cell: 'ST01',
  link: null, billed: 100, used: 40, adjustment: 0, status: 'Descargado',
  downloaded: true, duplicate: false, fuel: true,
};
const ok = { ok: true, version: 1, sourceHash: 'hash', updatedAt: null, updatedBy: null };

describe('estados de descarga de combustible', () => {
  it('difiere entre listado ausente, carga pendiente y OK de datos histórico', () => {
    expect(fuelDischarge(load, [], false, false).status).toBe('unknown');
    expect(fuelDischarge({ ...load, review: ok }, [], true, false)).toMatchObject({ status: 'pending', pending: 100 });
  });

  it('muestra descargas parciales y suma dos facturas sin imputar rechazos', () => {
    const rejected = { ...move, row: 3, used: 100, downloaded: false, status: 'Rechazado' };
    expect(fuelDischarge(load, [move, rejected], true, false)).toMatchObject({ status: 'partial', excel: 40, pending: 60 });
    expect(fuelDischarge(load, [move, rejected, { ...move, row: 4, invoice: '01-002', used: 60 }], true, false))
      .toMatchObject({ status: 'downloaded', excel: 100, pending: 0 });
  });

  it('filtra por el listado sin confundir una factura rechazada con una carga ausente', () => {
    const linked = { ...load, link: 'https://fv.sytex.io/d/f/00000000-0000-4000-8000-000000000001' };
    const rejected = { ...move, downloaded: false, status: 'Rechazado' };
    expect(fuelDischarge(linked, [], true, false).listing).toBe('unlisted');
    expect(fuelDischarge(linked, [rejected], true, false).listing).toBe('listed');
    expect(fuelDischarge({ ...linked, downloadReview: ok }, [move, rejected], true, false).listing).toBe('partial');
    expect(fuelDischarge(linked, [move, { ...move, used: 60 }], true, false).listing).toBe('downloaded');
    expect(fuelDischarge(linked, [], false, false).listing).toBe('unknown');
    expect(fuelDischarge(linked, [], true, true).listing).toBe('unknown');
    expect(fuelDischarge(load, [], true, false).listing).toBe('unknown');
  });

  it('refleja el OK manual sin inventar litros en el listado', () => {
    expect(fuelDischarge({ ...load, downloadReview: ok }, [move], true, false))
      .toMatchObject({ status: 'manual', excel: 40, pending: null });
    expect(fuelDischarge(load, [{ ...move, used: 110 }], true, false))
      .toMatchObject({ status: 'review', pending: null });
    expect(fuelDischarge(load, [], true, true)).toMatchObject({ status: 'review', pending: null });
  });
});
