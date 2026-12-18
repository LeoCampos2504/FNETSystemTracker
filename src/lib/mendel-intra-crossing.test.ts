import { describe, expect, it } from 'vitest';
import type { IntraTransaction } from '@/contracts/intra-transactions';
import { crossMendelWithIntra, includedSupplyReason, inCrossingScope, outOfScopeReason, type CrossingPurchase } from './mendel-intra-crossing';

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

describe('insumos incluidos', () => {
  it('treats a purchase of included supplies as not loaded to Intra', () => {
    const [row] = crossMendelWithIntra([purchase({ invoice: '0001-00000009', comment: 'Compra de bulones y tuercas para ST00201' })], []);
    expect(row).toMatchObject({ state: 'INCLUDED', reason: 'Insumo incluido detectado: Bulones' });
  });
  it('keeps it pending when the text also names a product that is loaded to Intra', () => {
    const [row] = crossMendelWithIntra([purchase({ invoice: '0001-00000009', comment: 'Bulones y Bomba de agua' })], []);
    expect(row.state).toBe('NOT_UPLOADED');
  });
  it('lets the manual "Debe cargarse en Intra" decide', () => {
    const rows = crossMendelWithIntra([
      purchase({ transactionId: 'no', invoice: '0001-00000009', requiresIntra: false }),
      purchase({ transactionId: 'si', invoice: '0001-00000010', comment: 'tornillos', requiresIntra: true }),
    ], []);
    expect(rows.map(row => [row.transactionId, row.state]).sort()).toEqual([['no', 'INCLUDED'], ['si', 'NOT_UPLOADED']]);
  });
});

describe('fuera del cruce por texto', () => {
  it('leaves lunches and anything that says Toyota out of the cross-check', () => {
    const rows = crossMendelWithIntra([
      purchase({ transactionId: 'almuerzo', invoice: '0001-00000009', comment: 'Almuerzo cuadrilla' }),
      purchase({ transactionId: 'toyota', invoice: '0001-00000010', comment: 'Filtro para Toyota Hilux' }),
      purchase({ transactionId: 'ok', invoice: '0001-00000011', comment: 'Filtro de aire grupo' }),
    ], []);
    expect(rows.map(row => row.transactionId)).toEqual(['ok']);
    expect(outOfScopeReason(purchase({ comment: 'compra toyota' }))).toBe('Toyota');
    expect(outOfScopeReason(purchase({ comment: 'Almuerzo' }))).toBe('Almuerzos y comidas');
  });
});

describe('detección de insumos incluidos con comentarios reales', () => {
  const included = (comment: string) => includedSupplyReason(comment);
  it('does not call "limpieza de radiador con agua desmineralizada y anticongelante" an included supply', () => {
    expect(included('Insumos para preventivo de GEF. limpieza de radiador y puesta de agua desmineralizada y aditivo anticongelante.')).toBeNull();
  });
  it('only counts fuel bought for the brush cutter, not the machine or its repair', () => {
    expect(included('Nafta para desmalezar varios sitios')).toBe('Nafta dezmalezado');
    expect(included('Reparación de desmalezadora')).toBeNull();
    expect(included('Repuesto para maquina de desmalezar')).toBeNull();
  });
  it('keeps the purchase pending when a product that is loaded to Intra shows up', () => {
    expect(included('Cable, toma exterior, mecha, tornillos y tarugos')).toBeNull();
    expect(included('Bulones y filtro de aire')).toBeNull();
  });
  it('still detects plain included supplies', () => {
    expect(included('Estopa para sitio')).toBe('Estopa');
    expect(included('Se compra silicona en cartucho')).toBe('Siliconas y selladores');
    expect(included('Insumos para limpieza en gral')).toBe('Limpieza');
  });
});

describe('marcas a mano del control de compras', () => {
  it('counts a purchase marked by hand as uploaded even if the invoice is not in the Intra listing', () => {
    const [row] = crossMendelWithIntra([purchase({ invoice: '0001-00000009', manualUploaded: true })], []);
    expect(row).toMatchObject({ state: 'UPLOADED', reason: 'Marcada a mano como subida' });
  });
  it('takes the hand-written observation "incluido" as an included supply, but not "no incluido"', () => {
    const rows = crossMendelWithIntra([
      purchase({ transactionId: 'a', invoice: '0001-00000009', observation: 'Insumos incluidos' }),
      purchase({ transactionId: 'b', invoice: '0001-00000010', observation: 'No está incluido, falta subir' }),
    ], []);
    expect(rows.map(row => [row.transactionId, row.state]).sort()).toEqual([['a', 'INCLUDED'], ['b', 'NOT_UPLOADED']]);
  });
  it('does not guess "included" by keywords when it was explicitly marked as not uploaded', () => {
    const [row] = crossMendelWithIntra([purchase({ invoice: '0001-00000009', comment: 'tornillos', manualUploaded: false })], []);
    expect(row.state).toBe('NOT_UPLOADED');
  });
});

describe('Intra invoice list as a source', () => {
  const list = [{ row: 2, invoice: '4535-00000800', region: 'BLAP', zone: 'BA', subZone: 'X', invoiceDate: '2026-12-01', loadedAt: '2026-12-02', total: 0, certifiable: 0, approvedDownload: false, settled: false, analystStatus: 'REVISION', analystComment: 'Falta remito', contractorComment: '' }];
  const base = { transactionId: 't1', date: '2026-12-05', user: null, merchant: 'Easy', amount: 10, currency: 'ARS', budget: 'CIVIL - NOA', invoice: '14535-00000800', status: 'OK' };
  it('marks it uploaded as approximate and keeps the analyst review', () => {
    const [row] = crossMendelWithIntra([base], [], [], list);
    expect(row).toMatchObject({ state: 'UPLOADED', source: 'INVOICE_LIST_APPROX', intraInvoice: { analystStatus: 'REVISION', approximate: true } });
  });
  it('lets the manual marks of the purchase control win, still showing the review', () => {
    const [row] = crossMendelWithIntra([{ ...base, requiresIntra: false }], [], [], list);
    expect(row).toMatchObject({ state: 'INCLUDED', source: 'MANUAL_NOT_REQUIRED', intraInvoice: { analystComment: 'Falta remito' } });
  });
});

describe('combustible solo para BIM y grupo electrógeno', () => {
  const fuel = (comment: string | null, over: Partial<CrossingPurchase> = {}) => outOfScopeReason(purchase({ budget: 'COMBUSTIBLE', comment, ...over }));
  it('keeps BIM and generator loads', () => {
    expect(fuel('Combustible Diesel 500 Operación: Tanque BIMNCantidad: 200 litros')).toBeNull();
    expect(fuel('5 litros de combustible nafta súper para grupo portátil nuevo')).toBeNull();
    expect(fuel('Nafta para el GE del sitio')).toBeNull();
    expect(fuel('Carga de grupo electrógeno')).toBeNull();
    expect(fuel('Gasoil para el grupo, llevado en la camioneta')).toBeNull();
  });
  it('leaves vehicle and unrelated loads out', () => {
    expect(fuel('Combustible infinia diesel a camioneta AD 736 RC para correctivo de GE')).toBe('Combustible fuera del BIM y GE');
    expect(fuel('Carga de combustible en Shell AD715UZ')).toBe('Combustible fuera del BIM y GE');
  });
  it('respects hand marks and flags fuel without comment', () => {
    expect(fuel('Carga YPF', { requiresIntra: true })).toBeNull();
    const [row] = crossMendelWithIntra([purchase({ budget: 'COMBUSTIBLE', invoice: '0001-00000009' })], []);
    expect(row).toMatchObject({ state: 'NOT_UPLOADED', reason: 'Combustible sin comentario: confirmar si es del BIM o GE' });
  });
});

describe('reglas de incluidos confirmadas', () => {
  it('treats herbicides, poisons, brush cutter fuel and tools as not loaded', () => {
    expect(includedSupplyReason('Herbicida para sitio')).toBe('Herbicidas');
    expect(includedSupplyReason('Venenos para ratas')).toBe('Venenos y repelentes');
    expect(includedSupplyReason('Nafta para motoguadaña')).toBe('Nafta dezmalezado');
    expect(includedSupplyReason('Compra de amoladora y llaves combinadas')).toBe('Herramientas');
  });
  it('loads the purchase when something else in it is loaded', () => {
    expect(includedSupplyReason('Pincel, cinta aisladora, precintos y un tacho de pintura')).toBeNull();
    expect(includedSupplyReason('Martillo y jabalina de 1mts')).toBeNull();
  });
  it('does not take part of a word for a product', () => {
    expect(includedSupplyReason('Tornillos, mantenimiento general')).toBe('Tornillos');
    expect(includedSupplyReason('Precintos para relevamiento')).toBe('Precintos');
  });
});

describe('observaciones y marcas a mano', () => {
  const one = (over: Partial<CrossingPurchase>) => crossMendelWithIntra([purchase({ invoice: '0001-00000009', ...over })], [])[0];
  it('does not load tools or charges to the person', () => {
    expect(one({ observation: 'herramienta' })).toMatchObject({ state: 'INCLUDED', reason: 'Tu observación dice herramienta' });
    expect(one({ observation: 'descuento por robo' })).toMatchObject({ state: 'INCLUDED', reason: 'Tu observación dice descuento' });
  });
  it('takes "subida" as uploaded, but not "no subida"', () => {
    expect(one({ observation: 'subida' }).state).toBe('UPLOADED');
    expect(one({ observation: 'no es factura a o c.. no subida' }).state).toBe('NOT_UPLOADED');
  });
  it('keeps the hand mark "Cargada" above any observation and flags a contradiction with Intra', () => {
    expect(one({ observation: 'descuento', manualUploaded: true }).state).toBe('UPLOADED');
    const [row] = crossMendelWithIntra([purchase({ manualUploaded: false })], [line({})]);
    expect(row.reason).toContain('la marcaste como no cargada');
  });
});

describe('palabras pegadas en los comentarios de Mendel', () => {
  it('still reads the word glued to the signature or the form number', () => {
    expect(includedSupplyReason('Nafta para motoguadañaok - Eugenia Salto 9/12')).toBe('Nafta dezmalezado');
    expect(includedSupplyReason('Compra de tornillosFO-26-771537')).toBe('Tornillos');
    expect(outOfScopeReason(purchase({ comment: 'Dos almuerzosok - Eugenia Salto 19/10' }))).toBe('Almuerzos y comidas');
  });
});

describe('dudosas por sitio y fecha', () => {
  const near = (over: Partial<IntraTransaction>) => line({ invoice: '0009-00000001', site: 'ST00165', date: '2026-10-12', ...over });
  it('marks as doubtful when only site and date (±10 days) match', () => {
    const [row] = crossMendelWithIntra([purchase({ invoice: '0001-00000009', comment: 'Correctivo ST165 FO-26-799573' })], [near({})]);
    expect(row).toMatchObject({ state: 'DOUBTFUL', source: 'SITE_DATE', sites: ['ST165'], forms: ['FO-26-799573'] });
  });
  it('does not match outside the window or for another site', () => {
    const rows = crossMendelWithIntra([purchase({ transactionId: 'a', invoice: '0001-00000009', comment: 'ST165' }), purchase({ transactionId: 'b', invoice: '0001-00000009', comment: 'ST999' })], [near({ date: '2026-11-20' }), near({ date: '2026-10-06' })]);
    expect(rows.find(row => row.transactionId === 'a')?.state).toBe('DOUBTFUL');
    expect(rows.find(row => row.transactionId === 'b')?.state).toBe('NOT_UPLOADED');
    expect(crossMendelWithIntra([purchase({ invoice: '0001-00000009', comment: 'ST165' })], [near({ date: '2026-11-20' })])[0].state).toBe('NOT_UPLOADED');
  });
  it('lets the manual mark win over the site/date guess', () => {
    const base = { invoice: '0001-00000009', comment: 'ST165' };
    expect(crossMendelWithIntra([purchase({ ...base, manualUploaded: true })], [near({})])[0].state).toBe('UPLOADED');
    expect(crossMendelWithIntra([purchase({ ...base, requiresIntra: false })], [near({})])[0].state).toBe('INCLUDED');
    expect(crossMendelWithIntra([purchase({ ...base, manualUploaded: false })], [near({})])[0].state).toBe('NOT_UPLOADED');
  });
  it('an invoice match beats the site/date guess', () => {
    expect(crossMendelWithIntra([purchase({ comment: 'ST165' })], [line({ site: 'ST00165' })])[0].state).toBe('UPLOADED');
  });
});
