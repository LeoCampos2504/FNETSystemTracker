import { describe, expect, it } from 'vitest';
import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { Material } from '@/contracts/operations';
import { matchIntraTransactions } from './intra-transactions';
import { inlineSupplyReview, supplyDischarge } from './supply-discharge';

const link = 'https://fv.sytex.io/es/1/d/f/00000000-0000-4000-8000-000000000001';
const item: Material = {
  key: 'item', formulario: 'FO-26-000001', group: '[#1] Insumos', index: '1.3', description: 'Filtro Aire GE',
  quantity: '4', siteCode: 'BA00360', siteName: 'Sitio ficticio', technician: '', image: null, imageDeclared: false,
  projects: ['BAS - MPC'], source: 'Export Sytex', syncedAt: '2026-12-01', hash: 'source', formStatus: 'Aprobado',
  editedAt: '2026-12-01', provider: '', link, review: {
    project: 'BAS - MPC', classification: 'NO_INCLUIDO', intraStatus: 'PENDIENTE', invoiceNumber: '',
    countedQuantity: null, intraQuantity: null, version: 2, notes: 'Nota previa', sourceHash: 'source', updatedAt: '2026-12-01',
    updatedBy: 'test-id',
  }, changed: false, missing: true, difference: null, files: [],
};
const row: IntraTransaction = {
  row: 2, date: '2026-12-01', invoice: '0001-00000001', product: 'Filtro Aire (GE)', site: 'BA360', cell: '1',
  scope: 'ARG - BAS - Buenos Aires', operation: 'BAS', link, billed: 7, used: 2, adjustment: 0,
  status: 'Descargado', downloaded: true, duplicate: false, fuel: false,
};

describe('cruce y revisión de descargas de insumos', () => {
  it('asigna por FO, sitio, operación y producto sin ocultar un movimiento de nombre distinto', () => {
    const other = { ...row, row: 3, product: 'Filtro Aire AA' };
    const result = matchIntraTransactions([row, other, { ...row, row: 4, operation: 'BAM' }, { ...row, row: 5, site: 'BA361' }], [], [item]);
    expect(result.links).toEqual({ 2: { id: item.key, formCode: item.formulario } });
    expect(result.formEvidence).toEqual({ 3: [item.key] });
    expect(supplyDischarge(item, [row], [other], true)).toMatchObject({ status: 'partial', downloaded: 2, remaining: 2 });
    expect(supplyDischarge(item, [], [other], true)).toMatchObject({ status: 'review', downloaded: 0, remaining: null });
  });
  it('mantiene varios movimientos, contabiliza solo los descargados y recalcula al reemplazar el listado', () => {
    const rejected = { ...row, row: 3, used: 4, downloaded: false, status: 'Rechazado' };
    const full = { ...row, row: 4, invoice: '0002-00000002' };
    expect(supplyDischarge(item, [row, rejected], [], true)).toEqual({ status: 'partial', downloaded: 2, remaining: 2, invoiceToConfirm: null });
    expect(supplyDischarge(item, [row, full, rejected], [], true)).toEqual({ status: 'complete', downloaded: 4, remaining: 0, invoiceToConfirm: null });
    const manual = { ...item, review: { ...item.review!, intraStatus: 'DESCARGADO', invoiceNumber: row.invoice } };
    expect(supplyDischarge(manual, [], [], true).status).toBe('absent');
    expect(inlineSupplyReview(manual, full.invoice)).toMatchObject({ intraStatus: 'PENDIENTE', invoiceNumber: row.invoice, version: 2 });
  });
  it('deja diferencias, filas duplicadas e incluidos por contrato fuera de la confirmación automática', () => {
    const duplicate = { ...row, duplicate: true };
    const included = { ...item, review: { ...item.review!, classification: 'INCLUIDO' } };
    expect(supplyDischarge(item, [], [duplicate], true)).toMatchObject({ status: 'review', downloaded: 0, invoiceToConfirm: null });
    expect(supplyDischarge(item, [{ ...row, used: 5 }], [], true).status).toBe('review');
    expect(supplyDischarge(included, [], [], true).status).toBe('included');
    expect(supplyDischarge(included, [row], [], true).status).toBe('review');
    expect(inlineSupplyReview(included, row.invoice)).toBeNull();
  });
  it('reutiliza el control versionado solo con una factura confiable y conserva la nota y clasificación', () => {
    const report = supplyDischarge(item, [{ ...row, used: 4 }], [], true);
    expect(inlineSupplyReview(item, report.invoiceToConfirm)).toMatchObject({
      invoiceNumber: row.invoice, intraStatus: 'DESCARGADO', countedQuantity: '4', intraQuantity: '4',
      notes: 'Nota previa', version: 2, sourceHash: 'source', classification: 'NO_INCLUIDO',
    });
    expect(inlineSupplyReview(item, null)).toBeNull();
    expect(inlineSupplyReview({ ...item, changed: true }, row.invoice)).toBeNull();
    expect(inlineSupplyReview({ ...item, review: { ...item.review!, invoiceNumber: 'otra' } }, row.invoice)).toBeNull();
  });
});
