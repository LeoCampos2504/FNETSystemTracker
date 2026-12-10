import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@/contracts';
import type { OperationsActor } from './operations';

const fake = vi.hoisted(() => ({ ready: true, existing: [] as unknown[], subZones: [] as unknown[], queries: [] as string[], executes: [] as { sql: string; values: unknown[] }[] }));
vi.mock('./operations', () => ({ fail: (code: string, status = 409) => { throw Object.assign(Error(code), { code, status }); } }));
vi.mock('@/server/prisma', () => {
  const query = async (strings: TemplateStringsArray) => {
    const sql = strings.join('?');
    fake.queries.push(sql);
    if (sql.includes('to_regclass')) return [{ ready: fake.ready }];
    if (sql.includes('SELECT proyecto AS project')) return [{ project: 'NON - MPC Mantenimiento Preventivo' }, { project: 'BAS - MCC Correctivo' }, { project: 'NON - MCC Correctivo' }];
    if (sql.includes('SELECT name FROM')) return [{ name: 'Ana Pérez' }, { name: ' ana  pérez ' }, { name: 'Beto Gómez' }, { name: 'Caro Díaz' }];
    if (sql.includes('SELECT DISTINCT sub_zone')) return fake.subZones;
    if (sql.includes('FOR UPDATE')) return fake.existing;
    return [];
  };
  const db = { $queryRaw: query, $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { fake.executes.push({ sql: strings.join('?'), values }); return 1; } };
  return { getPrismaClient: () => ({ ...db, $transaction: async (run: (tx: unknown) => unknown) => run(db) }) };
});
import { clearGuardDays, guardDirectory, programGuardDays, resetGuardDirectory, setGuardDay } from './guard-days';

const user = { id: '00000000-0000-4000-8000-000000000001', name: 'Coordinación', email: 'c@example.invalid', role: UserRole.COORDINATOR, active: true, technicianId: null, coordinatorId: null };
// A coordinator limited to one BAS project still edits NON guards: guards are shared by all coordination.
const coordinator: OperationsActor = { user, allowed: ['BAS - MCC Correctivo'] };
const crews = [{ crew: 'Cuadrilla 1', technicians: ['ana pérez', 'Beto Gómez'] }];
beforeEach(() => { resetGuardDirectory(); fake.ready = true; fake.existing = []; fake.subZones = []; fake.queries = []; fake.executes = []; });

describe('guard day service', () => {
  it('derives zones and names with DISTINCT queries, without duplicates, and caches them', async () => {
    expect(await guardDirectory()).toMatchObject({ zones: ['BAS', 'NON'], technicians: ['Ana Pérez', 'Beto Gómez', 'Caro Díaz'] });
    const count = fake.queries.length;
    await guardDirectory();
    expect(fake.queries).toHaveLength(count);
  });
  it('keeps CTIC read-only', async () => {
    await expect(programGuardDays({ user, allowed: null, ctic: true }, { zone: 'NON', from: '2026-12-02', to: '2026-12-08', crews, weekday: 3 })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(fake.executes).toEqual([]);
  });
  it('programs a rotation for every day in one statement and audits each day', async () => {
    fake.subZones = [{ sub_zone: 'Salta' }];
    fake.existing = [{ zone: 'NON', sub_zone: 'Salta', day: new Date('2026-12-03'), crew: 'Vieja', technicians: ['Caro Díaz'], relief: false, replaced: [], note: '', version: 1, updated_at: new Date(), updated_by_name: null }];
    const result = await programGuardDays(coordinator, { zone: 'non', subZone: ' salta ', from: '2026-12-02', to: '2026-12-15', crews: [...crews, { crew: '', technicians: ['Caro Díaz'] }], weekday: 3 });
    expect(result).toEqual({ saved: true, days: 14, overwritten: 1, zone: 'NON', subZone: 'Salta' });
    const insert = fake.executes.find(e => e.sql.includes('INSERT INTO ops_guard_days'))!;
    const plan = JSON.parse(String(insert.values.find(v => typeof v === 'string' && v.startsWith('['))));
    expect(plan[0]).toEqual({ day: '2026-12-02', crew: 'Cuadrilla 1', technicians: ['Ana Pérez', 'Beto Gómez'] });
    expect(plan[7]).toEqual({ day: '2026-12-09', crew: '', technicians: ['Caro Díaz'] });
    const audit = fake.executes.find(e => e.sql.includes('INSERT INTO ops_events'))!;
    const events = JSON.parse(String(audit.values.find(v => typeof v === 'string' && v.startsWith('['))));
    expect(events).toHaveLength(14);
    expect(events[1]).toMatchObject({ key: 'guard-day:NON|Salta|2026-12-03', detail: { before: { crew: 'Vieja' }, after: { crew: 'Cuadrilla 1' } } });
  });
  it('refuses unknown technicians or zones, repeated members, long ranges and missing storage before writing', async () => {
    await expect(programGuardDays(coordinator, { zone: 'NON', from: '2026-12-02', to: '2026-12-08', crews: [{ crew: '', technicians: ['Nadie'] }], weekday: 3 })).rejects.toMatchObject({ code: 'GUARD_TECHNICIAN_UNKNOWN' });
    await expect(programGuardDays(coordinator, { zone: 'XYZ', from: '2026-12-02', to: '2026-12-08', crews, weekday: 3 })).rejects.toMatchObject({ code: 'GUARD_ZONE_UNKNOWN' });
    await expect(programGuardDays(coordinator, { zone: 'NON', from: '2026-12-02', to: '2026-12-08', crews: [{ crew: '', technicians: ['Ana Pérez', 'ana perez'] }], weekday: 3 })).rejects.toMatchObject({ code: 'DUPLICATE_TECHNICIANS' });
    await expect(programGuardDays(coordinator, { zone: 'NON', from: '2026-01-01', to: '2026-06-30', crews, weekday: 3 })).rejects.toMatchObject({ code: 'GUARD_PERIOD_INVALID' });
    fake.ready = false;
    await expect(programGuardDays(coordinator, { zone: 'NON', from: '2026-12-02', to: '2026-12-08', crews, weekday: 3 })).rejects.toMatchObject({ code: 'GUARD_STORAGE_PENDING' });
    expect(fake.executes).toEqual([]);
  });
  it('records a relief: who covered, whom they replaced and the note; refuses stale versions', async () => {
    fake.existing = [{ zone: 'NON', sub_zone: '', day: new Date('2026-12-03'), crew: 'Cuadrilla 1', technicians: ['Ana Pérez', 'Beto Gómez'], relief: false, replaced: [], note: '', version: 2, updated_at: new Date(), updated_by_name: null }];
    await expect(setGuardDay(coordinator, { zone: 'NON', day: '2026-12-03', technicians: ['Caro Díaz'], relief: true, note: 'Ana enferma', version: 1 })).rejects.toMatchObject({ code: 'STALE_VERSION' });
    expect(await setGuardDay(coordinator, { zone: 'NON', day: '2026-12-03', technicians: ['Caro Díaz'], relief: true, note: 'Ana enferma', version: 2 })).toEqual({ saved: true });
    const insert = fake.executes.find(e => e.sql.includes('INSERT INTO ops_guard_days'))!;
    expect(insert.values).toEqual(expect.arrayContaining(['["Caro Díaz"]', true, '["Ana Pérez","Beto Gómez"]', 'Ana enferma']));
    expect(fake.executes.some(e => e.sql.includes('INSERT INTO ops_events') && e.values.includes('GUARD_DAY_SET'))).toBe(true);
  });
  it('clears loaded days with audit, and says when there was nothing to clear', async () => {
    await expect(clearGuardDays(coordinator, { zone: 'NON', from: '2026-12-02', to: '2026-12-03' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    fake.existing = [{ zone: 'NON', sub_zone: '', day: new Date('2026-12-03'), crew: '', technicians: ['Caro Díaz'], relief: false, replaced: [], note: '', version: 1, updated_at: new Date(), updated_by_name: null }];
    expect(await clearGuardDays(coordinator, { zone: 'NON', from: '2026-12-02', to: '2026-12-03' })).toEqual({ removed: 1 });
    expect(fake.executes.map(e => e.sql.includes('DELETE FROM ops_guard_days') || e.values.includes('GUARD_DAY_CLEARED'))).toEqual([true, true]);
  });
});
