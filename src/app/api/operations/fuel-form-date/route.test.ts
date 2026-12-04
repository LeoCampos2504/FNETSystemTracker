import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  session: vi.fn(), control: vi.fn(), preventive: vi.fn(), corrective: vi.fn(), historical: vi.fn(), save: vi.fn(),
}));
vi.mock('@/server/prisma', () => ({
  getPrismaClient: () => ({ preventivos: { findUnique: mock.preventive }, correctivos: { findUnique: mock.corrective } }),
}));
vi.mock('@/server/operations-http', () => ({ requireOperationsSession: mock.session }));
vi.mock('@/server/services/site-control', async importOriginal => ({
  ...await importOriginal<typeof import('@/server/services/site-control')>(), siteControl: mock.control,
}));
vi.mock('@/server/services/sytex-sync', () => ({ historicalFormDateAnswers: mock.historical }));
vi.mock('@/server/services/sytex-supply-imports', () => ({ saveSytexSupplyExport: mock.save }));
import { POST } from './route';

const formCode = 'FO-26-000001';
const answer = {
  formCode, siteCode: 'ST1', siteName: 'Prueba', topic: 'EJECUCION', group: 'General', index: '1.1',
  question: 'Fecha y Hora de Inicio de tareas', answer: '2026-08-10 10:38', reportedAt: '',
};
const request = () => new Request('https://fnet.invalid/api/operations/fuel-form-date', {
  method: 'POST', body: JSON.stringify({ id: 'n8n:1' }),
});

beforeEach(() => {
  vi.resetAllMocks();
  mock.session.mockResolvedValue({ ok: true, actor: { allowed: null, user: { role: 'ADMIN', id: 'admin' } } });
  mock.control.mockResolvedValue({ fuel: [{ id: 'n8n:1', formCode, siteCode: 'ST00001', date: null }] });
  mock.preventive.mockResolvedValue({ sytex_proyecto_id: 7, fecha_plan: new Date('2026-08-01') });
  mock.corrective.mockResolvedValue(null);
  mock.historical.mockResolvedValue([answer]);
  mock.save.mockResolvedValue({ importId: 'saved' });
});

describe('historical fuel form date recovery', () => {
  it('uses the actual date from the matching FO and saves only date evidence', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ date: '2026-08-10T13:38:00.000Z' });
    expect(mock.historical).toHaveBeenCalledWith(formCode, 7, '2026-08');
    expect(mock.save).toHaveBeenCalledWith(expect.objectContaining({ items: [], siteAnswers: [answer] }),
      expect.any(String), 'Fecha histórica de Sytex', 'admin');
  });

  it('leaves the database alone when the export only has a date for another site', async () => {
    mock.historical.mockResolvedValue([{ ...answer, siteCode: 'ST00002' }]);
    const response = await POST(request());
    expect(await response.json()).toEqual({ code: 'FUEL_FORM_DATE_ANSWER_MISSING' });
    expect(mock.save).not.toHaveBeenCalled();
  });

  it('does not search an inferred month if the original scope is unknown', async () => {
    mock.preventive.mockResolvedValue(null);
    const response = await POST(request());
    expect(await response.json()).toEqual({ code: 'FUEL_FORM_DATE_SCOPE_MISSING' });
    expect(mock.historical).not.toHaveBeenCalled();
    expect(mock.save).not.toHaveBeenCalled();
  });

  it('limits recovery to administrators with global operations access', async () => {
    mock.session.mockResolvedValue({ ok: true, actor: { allowed: ['NON'], user: { role: 'COORDINATOR', id: 'coordinator' } } });
    expect((await POST(request())).status).toBe(403);
    expect(mock.historical).not.toHaveBeenCalled();
  });
});
