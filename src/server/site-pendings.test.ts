import { describe, expect, it } from 'vitest';
import type { SitePendingRow } from '@/lib/site-pendings';
import { alertsFor } from './site-pendings';
import type { FuelDb } from './fuel-reports';

const pending = (over: Partial<SitePendingRow> = {}): SitePendingRow => ({
  id: 'p1', siteCode: 'JU053', siteName: 'Sitio 53', zone: 'LS', formCode: 'FO-26-100001', description: 'Pintura gris plomo', status: 'ABIERTO', reporterName: 'Técnico',
  createdAt: '2026-12-10T12:00:00.000Z', resolvedAt: null, resolvedByName: null, resolutionNote: '', canManage: true, ...over,
});
const dbWith = (forms: unknown[]): FuelDb => ({ query: async <T,>() => forms as T[] });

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
  it('does nothing without open pendings', async () => {
    expect(await alertsFor(dbWith([]), [])).toEqual([]);
  });
});
