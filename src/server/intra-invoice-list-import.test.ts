import { describe, expect, it } from 'vitest';
import { parseInvoiceRows } from './intra-invoice-list-import';

const header = ['Proveedor', 'Region', 'Zona', 'SubZona', 'Fecha_Fact', 'Fecha_Carga', 'NroFactura', 'MontoCertificable', 'MontoTotal', 'MarkUp15', 'Stock', 'DescargaAprobada', 'Liquidada', 'ComentContratista', 'EstadoAnalista', 'ComentarioAnalista'];
const line = ['FNET SYSTEM SRL', 'LSUR', 'LS', 'Venado Tuerto', '13/12/2026', '14/12/2026', '9286-00046046', 214249.66, 0, 0, 100, 'NO', 'NO', 'Remito Importado Automaticamente', 'REVISION', 'Falta cargar imagen del Remito'];

describe('Intra invoice list', () => {
  it('reads the invoice, its location and the analyst review', () => {
    const [row] = parseInvoiceRows([header, line]);
    expect(row).toMatchObject({ invoice: '9286-00046046', region: 'LSUR', subZone: 'Venado Tuerto', invoiceDate: '2026-12-13', loadedAt: '2026-12-14', certifiable: 214249.66, analystStatus: 'REVISION', analystComment: 'Falta cargar imagen del Remito' });
  });
  it('accepts an unreviewed invoice and rejects other files', () => {
    expect(parseInvoiceRows([header, [...line.slice(0, 14), null, null]])[0].analystStatus).toBe('');
    expect(() => parseInvoiceRows([['Fecha', 'Factura'], ['x', 'y']])).toThrow('INTRA_INVOICE_HEADERS');
    expect(() => parseInvoiceRows([header, Object.assign([...line], { 6: 'sin numero' })])).toThrow('INTRA_TRANSACTION_ROW');
  });
});
