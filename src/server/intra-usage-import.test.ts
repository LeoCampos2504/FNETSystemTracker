import { describe, expect, it } from 'vitest';
import { parseUsageRows } from './intra-usage-import';

const header = ['F. Factura', 'Factura', 'F. Carga', 'F. Uso', 'Proveedor', 'Producto', 'Region', 'Tarea', 'Tipo', 'CellID', 'Cant.Fact.', 'Cant.Usada', 'Importe', 'Stock', 'Fact. Liq.', 'Estado', 'Acción'];
const line = (over: Record<number, unknown> = {}) => Object.assign(['16/11/2026', '0004-00001277', '08/12/2026', '27/11/2026', 'FNET SYSTEM SRL', 'Tercerizados', 'BLAP - BAS - TRENQUE LAUQUEN', 'Abrir', 'P', 'BA00172', 1, 1, 139150, 0, 'NO', 'Descargado', null], over);

describe('Intra "Insumos" export', () => {
  it('reads the purchase and use dates below the title row', () => {
    const [row] = parseUsageRows([[' \nInsumos\n'], header, line()]);
    expect(row).toMatchObject({ purchaseDate: '2026-11-16', date: '2026-11-27', loadedAt: '2026-12-08', invoice: '0004-00001277', site: 'BA00172', operation: 'BAS', used: 1, downloaded: true, link: null, fuel: false, duplicate: false });
  });
  it('counts approved uses and long notes as downloaded, rejections as not', () => {
    const rows = parseUsageRows([header, line({ 15: 'Aprobado' }), line({ 15: 'Descargado[OBS] ' + 'x'.repeat(400) }), line({ 15: 'Fecha: 02-12-2026 Rechazado - alguien' })]);
    expect(rows.map(row => row.downloaded)).toEqual([true, true, false]);
    expect(rows[1].status.length).toBe(300);
  });
  it('marks repeated rows and rejects files without the headers', () => {
    expect(parseUsageRows([header, line(), line()]).every(row => row.duplicate)).toBe(true);
    expect(() => parseUsageRows([['Fecha', 'Factura'], ['x', 'y']])).toThrow('INTRA_USAGE_HEADERS');
  });
});
