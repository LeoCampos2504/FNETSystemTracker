import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { User } from '@/contracts';
import { planningInputSchema, type PlanningInput } from '@/lib/visit-planning';
import { applyPlanning, lookupSite, planningReport, planningZones, plannedVisits, rescheduleTray, type PlanDb } from './visit-planning';

const admin = { id: '00000000-0000-4000-8000-000000000001', role: 'ADMIN', active: true, name: 'Admin' } as User;
const coordNorth = { ...admin, id: '00000000-0000-4000-8000-000000000002', role: 'COORDINATOR', name: 'Coordinación Norte' } as User;
const coordSouth = { ...admin, id: '00000000-0000-4000-8000-000000000003', role: 'COORDINATOR', name: 'Coordinación Sur' } as User;
const tech = { ...admin, id: '00000000-0000-4000-8000-000000000004', role: 'TECHNICIAN', name: 'Técnico' } as User;
const ctic = { ...admin, id: '00000000-0000-4000-8000-000000000005', role: 'COORDINATOR', name: 'CTIC' } as User;
const migration = (name: string) => readFileSync(new URL(`../../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8');

// PGlite boots a WebAssembly Postgres per test: slow when the whole suite runs in parallel.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
let pg: PGlite, db: PlanDb;
const run = (user: User, input: object) => pg.transaction(t => applyPlanning({ query: async <R,>(sql: string, params: unknown[] = []) => (await t.query<R>(sql, params)).rows }, user, planningInputSchema.parse(input) as PlanningInput));
const plan = (user: User, input: object) => run(user, { action: 'plan', requestKey: crypto.randomUUID(), day: '2026-12-10', zone: 'NON', subZone: '', siteCode: 'ST00213', taskType: 'PREVENTIVO', technicians: ['Ana', 'Beto'], ...input }) as Promise<{ id: string }>;

beforeEach(async () => {
  pg = new PGlite(); db = { query: async <T,>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows };
  await pg.exec(`CREATE TABLE app_users(id UUID PRIMARY KEY, name TEXT, role TEXT);
    CREATE TABLE ops_ctic_users(user_id UUID PRIMARY KEY);
    CREATE TABLE preventivos(codigo TEXT, proyecto TEXT, codigos_sitios_afectados TEXT, nombres_sitios_afectados TEXT, nombre TEXT, asignado_a TEXT, usuario_colaborador TEXT, estado TEXT, fecha_plan TIMESTAMPTZ, enlace TEXT);
    CREATE TABLE correctivos(LIKE preventivos);
    CREATE TABLE sytex_supply_imports(id UUID PRIMARY KEY, imported_at TIMESTAMPTZ);
    CREATE TABLE sytex_supply_form_contexts(id UUID, import_id UUID, code TEXT, type TEXT, project TEXT, site_code TEXT, site_name TEXT, description TEXT, technicians JSONB);
    CREATE TABLE sytex_form_states(id UUID, import_id UUID, code TEXT, status TEXT, plan_date DATE);
    CREATE TABLE sytex_task_dates(id UUID, import_id UUID, code TEXT, sub_zone TEXT NOT NULL DEFAULT '');
    INSERT INTO preventivos VALUES ('FO-26-100001','NON - MPC Mantenimiento Preventivo','ST00213','Metán Centro','Preventivo mensual','Ana','Beto','Abierto','2026-12-01T12:00:00Z','https://claro.sytex.io/d/f/0b8e7a3c-1111-4a2b-9c3d-1234567890ab'),
      ('FO-26-100002','NON - MPC Mantenimiento Preventivo','ST00213','Metán Centro','Preventivo de noviembre',NULL,NULL,'Abierto','2026-11-01T12:00:00Z',NULL),
      ('FO-26-100003','NON - MPC Mantenimiento Preventivo','ST00300','Orán','Preventivo',NULL,NULL,'Aprobado','2026-12-01T12:00:00Z',NULL),
      ('FO-26-100004','BAS - MPC Mantenimiento Preventivo','ST00500','Tandil',NULL,NULL,NULL,'Abierto','2026-12-01T12:00:00Z',NULL);
    INSERT INTO correctivos VALUES ('TA-26-000777','NON - MCC Mantenimiento Correctivo','ST00213','Metán Centro','Sin energía','Carla',NULL,'Abierto',NULL,NULL);
    INSERT INTO sytex_supply_imports VALUES ('10000000-0000-4000-8000-000000000001','2026-12-08T10:00:00Z');
    INSERT INTO sytex_task_dates VALUES (gen_random_uuid(),'10000000-0000-4000-8000-000000000001','FO-26-100001','Metán');`);
  for (const u of [admin, coordNorth, coordSouth, tech, ctic]) await pg.query('INSERT INTO app_users VALUES($1,$2,$3)', [u.id, u.name, u.role]);
  await pg.query('INSERT INTO ops_ctic_users VALUES($1)', [ctic.id]);
  for (const name of ['20261005_add_coordinator_operations', '20261005_add_visit_shifts', '20261212_add_visit_planning']) await pg.exec(migration(name));
});
afterEach(async () => { await pg.close(); });

it('fills a planning row from the site code alone: name, zone, sub-zone, open forms and technicians', async () => {
  const site = await lookupSite(db, coordNorth, 'st213', '2026-12-10');
  expect(site).toMatchObject({ siteCode: 'ST00213', siteName: 'Metán Centro', zone: 'NON', subZone: 'Metán' });
  // November's preventive is no longer offered; the corrective task is.
  expect(site.forms.map(f => f.code).sort()).toEqual(['FO-26-100001', 'TA-26-000777']);
  expect(site.forms.find(f => f.code === 'FO-26-100001')).toMatchObject({ technicians: ['Ana', 'Beto'], formLink: 'https://claro.sytex.io/d/f/0b8e7a3c-1111-4a2b-9c3d-1234567890ab' });
  expect((await planningZones(db, coordNorth)).map(z => z.zone)).toEqual(['BAS', 'NON']);
});

it('takes project, type and link from the Sytex form and refuses a form of another site', async () => {
  const { id } = await plan(coordNorth, { taskCode: 'FO-26-100001', subZone: 'Metán' });
  const [v] = await plannedVisits(db, coordNorth, '2026-12-10', '2026-12-10');
  expect(v).toMatchObject({ id, zone: 'NON', subZone: 'Metán', project: 'NON - MPC Mantenimiento Preventivo', taskCode: 'FO-26-100001', status: 'PLANIFICADO', addedDuringDay: false });
  expect(v.formLink).toContain('claro.sytex.io');
  await expect(plan(coordNorth, { siteCode: 'ST00300', taskCode: 'FO-26-100001' })).rejects.toMatchObject({ code: 'TASK_SITE_MISMATCH' });
  await expect(plan(coordNorth, { taskCode: 'FO-26-100001' })).rejects.toMatchObject({ code: 'VISIT_ALREADY_PLANNED' });
  // Without form the visit goes to the zone's project of that type.
  await plan(coordNorth, { siteCode: 'ST00999', taskType: 'CORRECTIVO', addedDuringDay: true });
  expect((await plannedVisits(db, coordNorth, '2026-12-10', '2026-12-10')).find(x => x.siteCode === 'ST00999')).toMatchObject({ project: 'NON - MCC Mantenimiento Correctivo', addedDuringDay: true });
});

it('every coordinator edits every zone, but technicians and CTIC accounts cannot plan', async () => {
  const { id } = await plan(coordNorth, { siteCode: 'ST00500', zone: 'BAS', taskCode: 'FO-26-100004' });
  await expect(run(coordSouth, { action: 'update', id, version: 0, status: 'REALIZADO', outcome: 'OK' })).resolves.toEqual({ saved: true });
  for (const user of [tech, ctic]) {
    await expect(plan(user, { siteCode: 'ST00600' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(plannedVisits(db, user, '2026-12-10', '2026-12-10')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(lookupSite(db, user, 'ST00213', '2026-12-10')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  }
});

it('a site not visited goes to the tray with its reason and is reprogrammed to another day keeping the history', async () => {
  const { id } = await plan(coordNorth, { taskCode: 'FO-26-100001', subZone: 'Metán' });
  await expect(run(coordNorth, { action: 'update', id, version: 0, status: 'CANCELADO' })).rejects.toMatchObject({ code: 'NOT_DONE_REASON_REQUIRED' });
  await run(coordNorth, { action: 'notDone', id, version: 0, reason: 'Salió correctivo FO-26-200000' });
  const tray = await rescheduleTray(db, coordSouth, 'NON');
  expect(tray.pending).toHaveLength(1);
  expect(tray.pending[0]).toMatchObject({ siteCode: 'ST00213', originalDay: '2026-12-10', reason: 'Salió correctivo FO-26-200000', status: 'PENDIENTE', subZone: 'Metán', taskCode: 'FO-26-100001', createdBy: 'Coordinación Norte' });
  expect((await lookupSite(db, coordNorth, 'ST00213', '2026-12-12')).pendingReschedules).toHaveLength(1);
  const r = tray.pending[0];
  const { id: newId } = await run(coordSouth, { action: 'reschedule', id: r.id, version: r.version, day: '2026-12-12', requestKey: crypto.randomUUID() }) as { id: string };
  expect((await rescheduleTray(db, coordNorth)).pending).toEqual([]);
  const [moved] = await plannedVisits(db, coordNorth, '2026-12-12', '2026-12-12');
  expect(moved).toMatchObject({ id: newId, siteCode: 'ST00213', taskCode: 'FO-26-100001', status: 'PLANIFICADO', technicians: ['Ana', 'Beto'], rescheduledFrom: { originalDay: '2026-12-10', reason: 'Salió correctivo FO-26-200000' } });
  const [original] = await plannedVisits(db, coordNorth, '2026-12-10', '2026-12-10');
  expect(original).toMatchObject({ status: 'CANCELADO', outcome: 'Salió correctivo FO-26-200000', reschedule: { status: 'REPROGRAMADO', newDay: '2026-12-12' } });
  // Once reprogrammed it cannot be undone from the original visit, and removing the new one sends it back to the tray.
  await expect(run(coordNorth, { action: 'update', id, version: original.version, status: 'REALIZADO' })).rejects.toMatchObject({ code: 'ALREADY_RESCHEDULED' });
  await run(coordNorth, { action: 'remove', id: newId, version: moved.version });
  expect((await rescheduleTray(db, coordNorth)).pending.map(p => p.siteCode)).toEqual(['ST00213']);
  const events = await db.query<{ action: string }>('SELECT action FROM ops_events ORDER BY created_at');
  expect(events.map(e => e.action)).toEqual(expect.arrayContaining(['VISIT_PLANNED', 'VISIT_NOT_DONE', 'VISIT_REMOVED']));
});

it('undoing a "No realizado" by mistake takes the site out of the tray; a discarded site keeps its note', async () => {
  const { id } = await plan(coordNorth, {});
  await run(coordNorth, { action: 'notDone', id, version: 0, reason: 'Sin acceso al sitio' });
  await run(coordNorth, { action: 'update', id, version: 1, status: 'REALIZADO', outcome: 'Se hizo a la tarde' });
  expect((await rescheduleTray(db, coordNorth)).pending).toEqual([]);
  const { id: other } = await plan(coordNorth, { siteCode: 'ST00300' });
  await run(coordNorth, { action: 'notDone', id: other, version: 0, reason: 'Lluvia' });
  const [p] = (await rescheduleTray(db, coordNorth)).pending;
  await run(coordNorth, { action: 'discard', id: p.id, version: p.version, note: 'Lo hizo otra cuadrilla' });
  const tray = await rescheduleTray(db, coordNorth);
  expect(tray.pending).toEqual([]);
  expect(tray.resolved[0]).toMatchObject({ status: 'DESCARTADO', note: 'Lo hizo otra cuadrilla', resolvedBy: 'Coordinación Norte' });
});

it('a closed day cannot be changed from the planning', async () => {
  const { id } = await plan(coordNorth, {});
  await pg.query(`INSERT INTO ops_days(day,project,closed_by,snapshot) VALUES ('2026-12-10','NON - MPC Mantenimiento Preventivo',$1,'[]')`, [admin.id]);
  await expect(run(coordNorth, { action: 'notDone', id, version: 0, reason: 'Lluvia' })).rejects.toMatchObject({ code: 'DAY_CLOSED' });
  expect((await plannedVisits(db, coordNorth, '2026-12-10', '2026-12-10'))[0].closed).toBe(true);
});

it('weekly report per zone and in general: planned, added, done, not done, reprogrammed and waiting', async () => {
  const a = await plan(coordNorth, {});
  await plan(coordNorth, { siteCode: 'ST00300' });
  await plan(coordNorth, { siteCode: 'ST00999', taskType: 'CORRECTIVO', addedDuringDay: true });
  await plan(coordNorth, { siteCode: 'ST00500', zone: 'BAS', day: '2026-12-11' });
  await run(coordNorth, { action: 'update', id: a.id, version: 0, status: 'REALIZADO' });
  const b = (await plannedVisits(db, coordNorth, '2026-12-10', '2026-12-10')).find(v => v.siteCode === 'ST00300')!;
  await run(coordNorth, { action: 'notDone', id: b.id, version: b.version, reason: 'Salió correctivo' });
  const week = await planningReport(db, coordNorth, '2026-12-07', '2026-12-13');
  expect(week.summary.find(s => s.zone === 'NON')).toEqual({ zone: 'NON', planned: 2, added: 1, done: 1, notDone: 1, rescheduled: 0, waiting: 1, open: 1 });
  expect(week.summary.at(-1)).toMatchObject({ zone: 'TOTAL', planned: 3, added: 1 });
  expect(week.byDay.map(d => d.day + d.zone)).toEqual(['2026-12-10NON', '2026-12-11BAS']);
  expect(week.reschedules).toHaveLength(1);
  const bas = await planningReport(db, coordNorth, '2026-12-07', '2026-12-13', 'BAS');
  expect(bas.visits.map(v => v.siteCode)).toEqual(['ST00500']);
  expect(bas.reschedules).toEqual([]);
  await expect(planningReport(db, coordNorth, '2026-11-01', '2026-12-31')).rejects.toMatchObject({ code: 'INPUT_INVALID' });
});
