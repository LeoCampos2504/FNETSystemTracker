import { describe, expect, it } from 'vitest';
import type { SitePendingRow } from '@/lib/site-pendings';
import { alertsFor } from './site-pendings';
import type { FuelDb } from './fuel-reports';

const pending = (over: Partial<SitePendingRow> = {}): SitePendingRow => ({
  id: 'p1', siteCode: 'JU053', siteName: 'Sitio 53', zone: 'LS', formCode: 'FO-26-100001', description: 'Pintura gris plomo', status: 'ABIERTO', reporterName: 'Técnico',
  createdAt: '2026-12-10T12:00:00.000Z', resolvedAt: null, resolvedByName: null, resolutionNote: '', canManage: true, ...over,
});
const dbWith = (forms: unknown[], sytex: unknown[] = []): FuelDb => ({ query: async <T,>(sql: string) => (sql.includes('pendientes_visita') ? sytex : forms) as T[] });

describe('site pending alerts', () => {
  it('warns when a new open form of the same site appears', async () => {
    const alerts = await alertsFor(dbWith([{ codigo: 'FO-27-000010', nombre: 'Preventivo enero', sitios: 'JU0053', estado: 'Abierto', fecha_plan: '2027-01-05T00:00:00Z', asignado: 'Ana' }]), [pending()]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ formCode: 'FO-27-000010', siteCode: 'JU053', technicians: 'Ana' });
    expect(alerts[0].pendings[0].description).toBe('Pintura gris plomo');
  });
  it('ignores the form where it was noted, closed forms and other sites', async () => {
    const forms = [
      { codigo: 'FO-26-100001', nombre: 'El mismo', sitios: 'JU053', estado: 'Abierto', fecha_plan: '2026-12-20T00:00:00Z', asignado: null },
      { codigo: 'FO-27-000011', nombre: 'Cerrado', sitios: 'JU053', estado: 'Aprobado', fecha_plan: '2027-01-05T00:00:00Z', asignado: null },
      { codigo: 'FO-27-000012', nombre: 'Otro sitio', sitios: 'JU054', estado: 'Abierto', fecha_plan: '2027-01-05T00:00:00Z', asignado: null },
      { codigo: 'FO-26-000013', nombre: 'Anterior', sitios: 'JU053', estado: 'Abierto', fecha_plan: '2026-11-05T00:00:00Z', asignado: null },
    ];
    expect(await alertsFor(dbWith(forms), [pending()])).toEqual([]);
  });
  it('also counts the pendings noted in Sytex forms, and limits by zone', async () => {
    const sytex = [{ id: 7, formulario: 'FO-26-100050', codigo_sitio: 'JU081', nombre_sitio: 'Sitio 81', pregunta: 'Pendientes', respuesta: 'Sí', comentarios: 'Falta pintura TCA', ultima_edicion_el: '2026-12-12T10:00:00Z', ultima_edicion_por: 'Técnico Sytex' }];
    const forms = [{ codigo: 'FO-27-000020', nombre: 'Preventivo', sitios: 'JU081', estado: 'Abierto', fecha_plan: '2027-01-10T00:00:00Z', asignado: 'Ana', proyecto: 'LS - MPC' }];
    const alerts = await alertsFor(dbWith(forms, sytex), []);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].pendings[0]).toMatchObject({ source: 'SYTEX', formCode: 'FO-26-100050' });
    expect(alerts[0].pendings[0].description).toContain('Falta pintura TCA');
    expect(await alertsFor(dbWith(forms, sytex), [], 'NON')).toEqual([]);
    expect(await alertsFor(dbWith(forms, sytex), [], 'LS')).toHaveLength(1);
  });
  it('does nothing without pendings', async () => {
    expect(await alertsFor(dbWith([]), [])).toEqual([]);
  });
});
