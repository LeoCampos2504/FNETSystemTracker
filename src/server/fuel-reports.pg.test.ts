import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { User } from '@/contracts';
import { addFuelDischarge, removeFuelDischarge, createFuelReport, fuelPhotoExport, fuelReportFile, listFuelReports, weeklyFuelReport, parseLoadedAt, reviewFuelReport, saveFuelTechnician, type FuelDb } from './fuel-reports';

const admin = { id: '00000000-0000-4000-8000-000000000001', role: 'ADMIN', active: true, name: 'Admin de prueba' } as User;
const coord = { ...admin, id: '00000000-0000-4000-8000-000000000002', role: 'COORDINATOR', name: 'Coordinación' } as User;
const tech = { ...admin, id: '00000000-0000-4000-8000-000000000003', role: 'TECHNICIAN', name: 'Técnico Uno' } as User;
const other = { ...admin, id: '00000000-0000-4000-8000-000000000004', role: 'TECHNICIAN', name: 'Técnico Dos' } as User;
const ctic = { ...admin, id: '00000000-0000-4000-8000-000000000005', role: 'COORDINATOR', name: 'Consulta CTIC' } as User;
const now = new Date('2026-12-09T15:00:00-03:00');
const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n, n + 1, n + 2]);
const base = { zone: 'Salta - Metán', loadedAt: '2026-12-06T09:24', station: 'YPF Machaca Güemes', fuel: 'DIESEL_500' as const, liters: 100, operation: 'GENERADOR' as const, siteCode: 'st00078', sytexForm: 'FO-26-100001', payment: 'YPF_RUTA' as const, ticketNumber: '0427', notes: '' };

let pg: PGlite, db: FuelDb;
const tx = <T,>(fn: (db: FuelDb) => Promise<T>) => pg.transaction(t => fn({ query: async <R,>(sql: string, params: unknown[] = []) => (await t.query<R>(sql, params)).rows }));
const create = (user: User, input: object, photo = jpeg(1), extras: Uint8Array[] = []) =>
  tx(d => createFuelReport(d, user, { requestId: crypto.randomUUID(), ...base, ...input } as never, { bytes: photo, name: 'ticket.jpg' }, extras.map(b => ({ bytes: b, name: 'x.jpg' })), now));

beforeEach(async () => {
  pg = new PGlite(); db = { query: async <T,>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows };
  await pg.exec(`CREATE TABLE app_users(id UUID PRIMARY KEY,email TEXT UNIQUE,name TEXT,password_hash TEXT,role TEXT,active BOOLEAN DEFAULT true,updated_at TIMESTAMPTZ);
    CREATE TABLE app_sessions(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),user_id UUID);
    CREATE TABLE ops_ctic_users(user_id UUID PRIMARY KEY);
    CREATE TABLE preventivos(proyecto TEXT); CREATE TABLE correctivos(proyecto TEXT);
    INSERT INTO preventivos VALUES ('NON - MPC'),('BAS - MPC'),(NULL); INSERT INTO correctivos VALUES ('NON - MCC'),('juj');
    ALTER TABLE preventivos ADD COLUMN codigo TEXT; ALTER TABLE correctivos ADD COLUMN codigo TEXT;
    INSERT INTO preventivos VALUES ('NON - MPC','TA-1'),('NON - MPC','TA-2'),('BAS - MPC','TA-3');
    CREATE TABLE sytex_task_dates(code TEXT, sub_zone TEXT NOT NULL DEFAULT '');
    INSERT INTO sytex_task_dates VALUES ('TA-1','METAN'),('TA-2','Orán'),('TA-3',''),('TA-9','Huérfana');
    CREATE TABLE ops_guard_crews(zone TEXT, sub_zone TEXT NOT NULL DEFAULT '');
    INSERT INTO ops_guard_crews VALUES ('NON','Metán'),('NON','Jujuy');
    CREATE TABLE fnet_mendel_zone_access(zone TEXT);
    CREATE TABLE fnet_mendel_zone_expenses(zone TEXT);
    INSERT INTO fnet_mendel_zone_access VALUES ('BAS'),('SAL');
    CREATE TABLE sytex_supply_form_contexts(code TEXT, site_code TEXT, site_name TEXT, project TEXT DEFAULT '');
    INSERT INTO sytex_supply_form_contexts VALUES ('FO-26-200002','ST00263','Orán Centro');
    CREATE TABLE sytex_supply_imports(id INT, imported_at TIMESTAMPTZ);
    CREATE TABLE sytex_supply_import_items(import_id INT, formulario TEXT, description TEXT, quantity NUMERIC);
    INSERT INTO sytex_supply_imports VALUES (1,'2026-12-01'),(2,'2026-12-05');
    INSERT INTO sytex_supply_import_items VALUES (1,'FO-26-200002','Gas oil',50),(2,'FO-26-200002','Gas oil',100),(2,'FO-26-200002','Filtro',2),(2,'FO-26-300003','Filtro',1);
    CREATE TABLE sytex_site_answers(import_id INT, form_code TEXT, site_code TEXT, site_name TEXT DEFAULT '', topic TEXT DEFAULT '', grupo TEXT DEFAULT '', indice TEXT DEFAULT '', pregunta TEXT DEFAULT '', respuesta TEXT DEFAULT '', reported_at TEXT DEFAULT '');
    INSERT INTO sytex_site_answers(import_id,form_code,site_code) VALUES (2,'FO-26-300003','ST00012');
    INSERT INTO sytex_site_answers(import_id,form_code,site_code,topic,grupo,indice,pregunta,respuesta,reported_at) VALUES (2,'FO-26-400004','ST00444','COMBUSTIBLE','Tanque','1','CANTIDAD DE LITROS DE COMBUSTIBLE CARGADOS','100','2026-12-07T10:00:00');
    INSERT INTO sytex_site_answers(import_id,form_code,site_code,topic,grupo,indice,pregunta,respuesta,reported_at) VALUES (2,'FO-26-400005','ST0444','COMBUSTIBLE','Tanque','1','CANTIDAD DE LITROS DE COMBUSTIBLE CARGADOS','50','2026-12-08T10:00:00');`);
  for (const u of [admin, coord, tech, other, ctic]) await pg.query('INSERT INTO app_users(id,email,name,role) VALUES($1,$2,$3,$4)', [u.id, `${u.id}@x.test`, u.name, u.role]);
  await pg.query('INSERT INTO ops_ctic_users VALUES($1)', [ctic.id]);
  await pg.exec(readFileSync(new URL('../../prisma/migrations/20261209_add_fuel_reports/migration.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../../prisma/migrations/20261210_add_fuel_subzones/migration.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../../prisma/migrations/20261211_add_fuel_mendel_payment/migration.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../../prisma/migrations/20261228_add_fuel_discharges/migration.sql', import.meta.url), 'utf8'));
  for (const t of [tech, other]) await pg.query('INSERT INTO fnet_fuel_technicians(user_id,zone,created_by) VALUES($1,$2,$3)', [t.id, 'Salta - Metán', admin.id]);
});
afterEach(async () => { await pg.close(); });

it('saves a generator load with its ticket photo, normalized site and a self-describing file name', async () => {
  await pg.query('UPDATE fnet_fuel_technicians SET sub_zone=$1 WHERE user_id=$2', ['Metán', tech.id]);
  const { id } = await create(tech, { zone: 'NON', subZone: 'Metán' });
  const { rows, zones, subZones, ownZone, ownSubZone } = await listFuelReports(db, tech);
  expect([ownZone, ownSubZone]).toEqual(['Salta - Metán', 'Metán']);
  expect(subZones.NON).toEqual(['Jujuy', 'Metán', 'Orán', 'Salta']);
  expect(rows[0].subZone).toBe('Metán');
  expect((await listFuelReports(db, coord, { subZone: 'Orán' })).rows).toHaveLength(0);
  expect((await listFuelReports(db, coord, { zone: 'NON', subZone: 'Metán' })).rows).toHaveLength(1);
  expect(zones).toEqual(['BAS', 'JUJ', 'NON', 'SAL', 'Salta - Metán']);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id, status: 'PENDIENTE', siteCode: 'ST078', liters: 100, loadedAt: '2026-12-06T09:24', reporter: 'Técnico Uno' });
  expect(rows[0].files).toEqual([{ id: expect.any(String), kind: 'TICKET', fileName: '2026-12-06_GENERADOR_ST078_Ticket-0427_100L.jpg' }]);
});

it('identifies generator loads by their Sytex form and takes the site from Sytex', async () => {
  await expect(create(tech, { sytexForm: null, ticketNumber: '11' }, jpeg(11))).rejects.toThrow();
  await create(tech, { siteCode: null, sytexForm: 'fo-26-200002', ticketNumber: '12' }, jpeg(12));
  await create(tech, { siteCode: null, sytexForm: 'FO-26-300003', ticketNumber: '13' }, jpeg(13));
  await expect(create(tech, { siteCode: null, sytexForm: 'FO-26-999999', ticketNumber: '14' }, jpeg(14))).rejects.toMatchObject({ code: 'SITE_REQUIRED' });
  await create(tech, { siteCode: 'ST5', sytexForm: 'FO-26-999999', ticketNumber: '14' }, jpeg(14));
  const rows = (await listFuelReports(db, tech)).rows;
  expect(rows.map(r => [r.ticketNumber, r.sytexForm, r.siteCode, r.siteName]).sort()).toEqual([
    ['12', 'FO-26-200002', 'ST263', 'Orán Centro'], ['13', 'FO-26-300003', 'ST012', null], ['14', 'FO-26-999999', 'ST005', null]]);
});

it('compares each generator load with the gas oil the latest Sytex import declares', async () => {
  await create(tech, { siteCode: null, sytexForm: 'FO-26-200002', liters: 100.4, ticketNumber: '31' }, jpeg(31));
  await create(tech, { siteCode: null, sytexForm: 'FO-26-300003', ticketNumber: '32' }, jpeg(32));
  await create(tech, { siteCode: 'ST9', sytexForm: 'FO-26-777777', ticketNumber: '33' }, jpeg(33));
  await create(tech, { siteCode: null, sytexForm: 'FO-26-400004', ticketNumber: '34' }, jpeg(34));
  const byTicket = Object.fromEntries((await listFuelReports(db, tech)).rows.map(r => [r.ticketNumber, r.sytexCheck]));
  expect(byTicket['31']).toEqual({ state: 'COINCIDE', declared: 100, reported: 100.4 });
  expect(byTicket['32']).toEqual({ state: 'DIFIERE', declared: 0, reported: 100 });
  expect(byTicket['33']).toEqual({ state: 'SIN_DATOS', declared: null, reported: 100 });
  // Corrective forms declare the tank load in the form answers, not as a supply.
  expect(byTicket['34']).toEqual({ state: 'COINCIDE', declared: 100, reported: 100 });
});

it('shows what is left of each load after the gas oil Sytex declares used, oldest load first', async () => {
  await create(tech, { siteCode: null, sytexForm: 'FO-26-400004', ticketNumber: '41' }, jpeg(41));
  await create(tech, { siteCode: 'ST9', sytexForm: 'FO-26-777777', ticketNumber: '42' }, jpeg(42));
  type Listed = { rows: { ticketNumber: string; remaining: { liters: number; overdue: boolean } | null }[]; balances: { siteCode: string; loaded: number; declared: number; balance: number; leftover: boolean }[] };
  const recent = await listFuelReports(db, admin, {}, new Date('2026-12-08T12:00:00Z')) as unknown as Listed;
  // ST444: one load of 100 L and Sytex declares 150 L (50 L came from older stock): nothing is left of the load.
  expect(recent.rows.find(r => r.ticketNumber === '41')!.remaining).toEqual({ liters: 0, overdue: false });
  expect(recent.balances.find(b => b.siteCode === 'ST009')).toMatchObject({ loaded: 100, declared: 0, balance: 100, leftover: false });
  // ST9: 100 L and no form declares any use. Recent, it only waits for its form; weeks later it is flagged.
  expect(recent.rows.find(r => r.ticketNumber === '42')!.remaining).toEqual({ liters: 100, overdue: false });
  const late = await listFuelReports(db, admin, {}, new Date('2026-12-20T12:00:00Z')) as unknown as Listed;
  expect(late.rows.find(r => r.ticketNumber === '42')!.remaining).toEqual({ liters: 100, overdue: true });
  expect(late.balances[0]).toMatchObject({ siteCode: 'ST009', leftover: true });
  expect((await listFuelReports(db, tech) as unknown as { balances?: unknown }).balances).toBeUndefined();
});

it('reports a week by zone and sub-zone: loaded, where Sytex says it was used and what is still in stock', async () => {
  await create(tech, { siteCode: null, sytexForm: 'FO-26-400004', subZone: 'Metán', ticketNumber: '51' }, jpeg(51));
  await create(tech, { siteCode: 'ST9', sytexForm: 'FO-26-777777', subZone: 'Metán', liters: 40, ticketNumber: '52' }, jpeg(52));
  await create(tech, { operation: 'VEHICULO', siteCode: null, sytexForm: null, vehiclePlate: 'AB123CD', odometerKm: 1000, ticketNumber: '53' }, jpeg(53));
  await db.query("INSERT INTO sytex_site_answers(import_id,form_code,site_code,topic,grupo,indice,pregunta,respuesta,reported_at) VALUES (2,'FO-26-400006','ST00444','COMBUSTIBLE','Tanque','1','CANTIDAD DE LITROS DE COMBUSTIBLE CARGADOS','30','2026-12-05T10:00:00')", []);
  const r = await weeklyFuelReport(db, admin, '2026-12-03', new Date('2026-12-20T12:00:00Z'));
  expect([r.from, r.to]).toEqual(['2026-11-30', '2026-12-06']);
  const metan = r.groups.find(g => g.subZone === 'Metán')!;
  // ST444 is used later (150 L declared on 7 and 8 December), so nothing of it is left; ST9 has no form declaring its 40 L.
  expect(metan).toMatchObject({ loads: 2, liters: 140, byOperation: { GENERADOR: 140, VEHICULO: 0, BIDON: 0 }, usedLiters: 30, stock: 40 });
  expect(metan.used.map(u => u.siteCode).sort()).toEqual(['ST009', 'ST444']);
  expect(metan.used.find(u => u.siteCode === 'ST444')!.forms).toEqual([{ code: 'FO-26-400006', date: '2026-12-05', liters: 30 }]);
  expect(metan.used.find(u => u.siteCode === 'ST009')!.forms).toEqual([]);
  const later = await weeklyFuelReport(db, admin, '2026-12-07', new Date('2026-12-20T12:00:00Z'));
  expect(later.groups.find(g => g.subZone === 'Metán')?.used ?? []).toEqual([]);
  expect(r.groups.find(g => g.subZone === '')).toMatchObject({ loads: 1, byOperation: { GENERADOR: 0, VEHICULO: 100, BIDON: 0 } });
  // The following week Sytex declares 150 L used at ST444.
  const next = await weeklyFuelReport(db, admin, '2026-12-08', new Date('2026-12-20T12:00:00Z'));
  expect(next.groups.find(g => g.subZone === 'Metán')).toMatchObject({ loads: 0, stock: 40 });
  await expect(weeklyFuelReport(db, tech, '2026-12-03')).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

it('asks why a load was paid with Mendel and keeps Sytex forms only on generator loads', async () => {
  await expect(create(tech, { payment: 'MENDEL', ticketNumber: '21' }, jpeg(21))).rejects.toThrow();
  await create(tech, { payment: 'MENDEL', paymentNote: 'No andaba YPF Ruta', ticketNumber: '21' }, jpeg(21));
  await create(tech, { operation: 'BIDON', siteCode: null, ticketNumber: '22', paymentNote: 'se ignora' }, jpeg(22));
  const rows = (await listFuelReports(db, tech)).rows;
  expect(rows.find(r => r.ticketNumber === '21')).toMatchObject({ payment: 'MENDEL', paymentNote: 'No andaba YPF Ruta' });
  expect(rows.find(r => r.ticketNumber === '22')).toMatchObject({ operation: 'BIDON', sytexForm: null, paymentNote: '' });
  expect(rows.find(r => r.ticketNumber === '22')!.files[0].fileName).toBe('2026-12-06_BIM_Ticket-22_100L.jpg');
});

it('requires plate and odometer for vehicle loads and flags a km that does not advance', async () => {
  await expect(create(tech, { operation: 'VEHICULO', siteCode: null, ticketNumber: '1' })).rejects.toThrow();
  await expect(create(tech, { operation: 'VEHICULO', vehiclePlate: 'AB-123-CD', siteCode: null, ticketNumber: '1' })).rejects.toThrow();
  await create(tech, { operation: 'VEHICULO', vehiclePlate: 'ab 123 cd', odometerKm: 70500, siteCode: null, ticketNumber: '1', loadedAt: '2026-12-01T10:00' }, jpeg(10));
  await create(tech, { operation: 'VEHICULO', vehiclePlate: 'AB123CD', odometerKm: 70400, siteCode: null, ticketNumber: '2', loadedAt: '2026-12-05T10:00' }, jpeg(20));
  const { rows } = await listFuelReports(db, coord, {});
  const latest = rows.find(r => r.ticketNumber === '2')!;
  expect(latest).toMatchObject({ vehiclePlate: 'AB123CD', odometerKm: 70400, previousKm: 70500, kmWarning: true });
  expect(rows.find(r => r.ticketNumber === '1')!.kmWarning).toBe(false);
});

it('rejects a repeated ticket number or photo, but accepts them again once the first load is withdrawn', async () => {
  const { id } = await create(tech, {});
  await expect(create(other, { ticketNumber: '0000-427' }, jpeg(5))).rejects.toMatchObject({ code: 'DUPLICATE_TICKET' });
  await expect(create(other, { ticketNumber: '999' })).rejects.toMatchObject({ code: 'DUPLICATE_PHOTO' });
  await tx(d => reviewFuelReport(d, tech, { id, version: 1, status: 'ANULADA' }));
  await expect(create(other, {})).resolves.toHaveProperty('id');
});

it('is idempotent for the same request and refuses a reused request id with other data', async () => {
  const requestId = crypto.randomUUID();
  const send = (liters: number) => tx(d => createFuelReport(d, tech, { ...base, requestId, liters } as never, { bytes: jpeg(1), name: 't.jpg' }, [], now));
  const first = await send(100);
  expect(await send(100)).toEqual({ id: first.id, alreadySaved: true });
  await expect(send(90)).rejects.toMatchObject({ code: 'REQUEST_KEY_REUSED' });
});

it('rejects non-image files, future dates and technicians without a zone', async () => {
  await expect(create(tech, {}, new Uint8Array([37, 80, 68, 70, 45]))).rejects.toMatchObject({ code: 'FILE_TYPE_INVALID' });
  expect(() => parseLoadedAt('2026-12-09T20:00', now)).toThrow();
  expect(() => parseLoadedAt('2026-09-01T10:00', now)).toThrow();
  await pg.query('DELETE FROM fnet_fuel_technicians WHERE user_id=$1', [other.id]);
  await expect(create(other, { ticketNumber: '77' }, jpeg(7))).rejects.toMatchObject({ code: 'TECHNICIAN_NOT_ENABLED' });
});

it('lets coordinators review, keeps technicians to their own loads and CTIC accounts out of reviewing', async () => {
  const { id } = await create(tech, {});
  await create(other, { ticketNumber: '55' }, jpeg(9));
  expect((await listFuelReports(db, tech)).rows).toHaveLength(1);
  await expect(tx(d => reviewFuelReport(d, other, { id, version: 1, status: 'ANULADA' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(tx(d => reviewFuelReport(d, tech, { id, version: 1, status: 'OK' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(tx(d => reviewFuelReport(d, ctic, { id, version: 1, status: 'OK' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(tx(d => reviewFuelReport(d, coord, { id, version: 1, status: 'OBSERVADA', comment: '' }))).rejects.toThrow();
  const observed = await tx(d => reviewFuelReport(d, coord, { id, version: 1, status: 'OBSERVADA', comment: 'No se lee el ticket' }));
  await expect(tx(d => reviewFuelReport(d, coord, { id, version: 1, status: 'OK' }))).rejects.toMatchObject({ code: 'STALE_VERSION' });
  await tx(d => reviewFuelReport(d, coord, { id, version: observed.version, status: 'OK' }));
  const mine = (await listFuelReports(db, tech)).rows[0];
  expect(mine).toMatchObject({ status: 'OK', reviewComment: '', reviewedBy: 'Coordinación' });
  expect((await listFuelReports(db, coord, { status: 'PENDIENTE' })).rows).toHaveLength(1);
  expect((await listFuelReports(db, coord, { from: '2026-11-01', to: '2026-12-05' })).rows).toHaveLength(0);
  expect((await listFuelReports(db, coord, { from: '2026-12-06', to: '2026-12-06' })).rows).toHaveLength(2);
  expect((await listFuelReports(db, coord, { from: '2026-12-07' })).rows).toHaveLength(0);
  await expect(fuelReportFile(db, other, mine.files[0].id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect((await fuelReportFile(db, coord, mine.files[0].id)).mime_type).toBe('image/jpeg');
});

it('lists photos for the OneDrive copy by month folder, skipping withdrawn loads and older uploads', async () => {
  const { id } = await create(tech, {}, jpeg(1), [jpeg(2)]);
  const second = await create(tech, { ticketNumber: '9' }, jpeg(3));
  await tx(d => reviewFuelReport(d, tech, { id: second.id, version: 1, status: 'ANULADA' }));
  await expect(fuelPhotoExport(db, tech, null)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const photos = await fuelPhotoExport(db, admin, null);
  expect(photos.map(p => [p.folder, p.fileName])).toEqual([
    ['FACTURAS DICIEMBRE', '2026-12-06_GENERADOR_ST078_Ticket-0427_100L.jpg'],
    ['FACTURAS DICIEMBRE', '2026-12-06_GENERADOR_ST078_Ticket-0427_100L_2.jpg'],
  ]);
  expect(await fuelPhotoExport(db, admin, photos[1].uploadedAt)).toEqual([]);
  expect(id).toBeTruthy();
});

it('creates technician accounts only for admins and disables them closing their sessions', async () => {
  await expect(tx(d => saveFuelTechnician(d, coord, { action: 'create', email: 'n@x.test', name: 'Nuevo', zone: 'BAS', passwordHash: 'h' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const { id } = await tx(d => saveFuelTechnician(d, admin, { action: 'create', email: 'n@x.test', name: 'Nuevo', zone: 'BAS', passwordHash: 'h' }));
  await expect(tx(d => saveFuelTechnician(d, admin, { action: 'create', email: 'n@x.test', name: 'Otro', zone: 'BAS', passwordHash: 'h' }))).rejects.toMatchObject({ code: 'EMAIL_IN_USE' });
  await pg.query('INSERT INTO app_sessions(user_id) VALUES($1)', [id]);
  await tx(d => saveFuelTechnician(d, admin, { action: 'update', userId: id, zone: 'NON', active: false }));
  expect((await pg.query('SELECT role,active FROM app_users WHERE id=$1', [id])).rows).toEqual([{ role: 'TECHNICIAN', active: false }]);
  expect((await pg.query('SELECT zone FROM fnet_fuel_technicians WHERE user_id=$1', [id])).rows).toEqual([{ zone: 'NON' }]);
  expect((await pg.query('SELECT 1 FROM app_sessions WHERE user_id=$1', [id])).rows).toHaveLength(0);
});

it('subtracts the fuel used at another site with the litres its Sytex form declares', async () => {
  const { id } = await create(tech, { siteCode: 'ST00206', sytexForm: 'FO-26-999999', liters: 200, ticketNumber: '50' }, jpeg(50));
  const mine = async () => (await listFuelReports(db, tech, {}, now)).rows[0];
  expect((await mine()).remaining?.liters).toBe(200);
  await expect(tx(d => addFuelDischarge(d, other, { id, sytexForm: 'FO-26-400004' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(tx(d => addFuelDischarge(d, tech, { id, sytexForm: 'FO-26-999999', siteCode: 'ST206' }))).rejects.toMatchObject({ code: 'DISCHARGE_OWN_FORM' });
  const added = await tx(d => addFuelDischarge(d, tech, { id, sytexForm: 'fo-26-400004' }));
  await expect(tx(d => addFuelDischarge(d, tech, { id, sytexForm: 'FO-26-400004' }))).rejects.toMatchObject({ code: 'DUPLICATE_DISCHARGE' });
  expect(await mine()).toMatchObject({ remaining: { liters: 100 }, discharges: [{ siteCode: 'ST444', sytexForm: 'FO-26-400004', liters: 100 }] });
  await tx(d => addFuelDischarge(d, coord, { id, sytexForm: 'FO-26-888888', siteCode: 'ST9' }));
  expect((await mine()).discharges?.[1]).toMatchObject({ declared: null, liters: 0 });
  await expect(tx(d => removeFuelDischarge(d, other, added.id))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await tx(d => removeFuelDischarge(d, tech, added.id));
  expect((await mine()).remaining?.liters).toBe(200);
});

it('does not count the same form twice between a registered discharge and the site of another load', async () => {
  const first = await create(tech, { siteCode: 'ST500', liters: 80, sytexForm: 'FO-26-999998', ticketNumber: '51', loadedAt: '2026-12-05T09:00' }, jpeg(51));
  await create(tech, { siteCode: 'ST444', liters: 100, sytexForm: 'FO-26-999997', ticketNumber: '52' }, jpeg(52));
  await tx(d => addFuelDischarge(d, tech, { id: first.id, sytexForm: 'FO-26-400004' }));
  const rows = (await listFuelReports(db, coord, {}, now)).rows;
  const left = Object.fromEntries(rows.map(r => [r.ticketNumber, r.remaining?.liters]));
  // FO-26-400004 declares 100 L: 80 go to the discharge, its other 20 L and the 50 L of the other form stay for ST444.
  expect(left).toEqual({ '51': 0, '52': 30 });
});
