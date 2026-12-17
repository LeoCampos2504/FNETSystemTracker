import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { User } from '@/contracts';
import { fuelLoadsFromAnswers, type StoredAnswer } from '@/server/services/site-control';
import { fuelInDateRange } from '@/lib/site-fuel-loads';
import { siteCodeKey } from '@/lib/filters';
import { fuelPhotoName, fuelReportInputSchema, fuelReviewSchema, monthFolder, ticketKey, normalizeSiteCode, type FuelReportInput, sytexFuelState, type FuelReportRow, type FuelStatus, type SytexFuelCheck, type SiteFuelBalance, type WeeklyFuelReport, FUEL_REMAINDER_TOLERANCE, FUEL_REMAINDER_DAYS } from '@/lib/fuel-reports';

export class FuelReportError extends Error { constructor(public code: string, public status = 409) { super(code); } }
export type FuelDb = { query<T>(sql: string, values?: unknown[]): Promise<T[]> };
export type FuelUpload = { bytes: Uint8Array; name: string };

export const FUEL_PHOTO_LIMIT = 8 * 1024 * 1024;
export const FUEL_MAX_EXTRA = 4;
/** Loads are typed in Argentina's local time (UTC-3, no daylight saving). */
const AR_OFFSET = '-03:00';

const uuid = z.string().uuid();
const sha = (v: unknown) => createHash('sha256').update(typeof v === 'string' || v instanceof Uint8Array ? v : JSON.stringify(v)).digest('hex');

function assertActive(user: User) { if (!user.active) throw new FuelReportError('FORBIDDEN', 403); }
/** Admins and coordinators review every zone; CTIC consult accounts and managers only read. */
export async function canReview(db: FuelDb, user: User) {
  if (!user.active || !['ADMIN', 'COORDINATOR'].includes(user.role)) return false;
  const ctic = await db.query('SELECT 1 FROM ops_ctic_users WHERE user_id=$1::uuid', [user.id]);
  return !ctic.length;
}
export async function assertReporter(db: FuelDb, user: User) {
  assertActive(user);
  if (user.role === 'TECHNICIAN') {
    const [tech] = await db.query<{ zone: string }>('SELECT zone FROM fnet_fuel_technicians WHERE user_id=$1::uuid', [user.id]);
    if (!tech) throw new FuelReportError('TECHNICIAN_NOT_ENABLED', 403);
    return;
  }
  if (!(await canReview(db, user))) throw new FuelReportError('FORBIDDEN', 403);
}

export function inspectFuelPhoto(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > FUEL_PHOTO_LIMIT) throw new FuelReportError('FILE_TOO_LARGE', 413);
  const p = bytes;
  if (p[0] === 0xff && p[1] === 0xd8 && p[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  if (p[0] === 0x89 && p[1] === 0x50 && p[2] === 0x4e && p[3] === 0x47) return { mime: 'image/png', ext: '.png' };
  if (String.fromCharCode(...p.slice(0, 4)) === 'RIFF' && String.fromCharCode(...p.slice(8, 12)) === 'WEBP') return { mime: 'image/webp', ext: '.webp' };
  throw new FuelReportError('FILE_TYPE_INVALID', 422);
}

/** Parses "YYYY-MM-DDTHH:mm" in Argentina time and keeps it within the last 60 days. */
export function parseLoadedAt(value: string, now = new Date()) {
  const date = new Date(`${value}:00${AR_OFFSET}`);
  if (Number.isNaN(date.getTime())) throw new FuelReportError('LOAD_DATE_INVALID', 422);
  if (date.getTime() > now.getTime() + 60 * 60 * 1000 || date.getTime() < now.getTime() - 60 * 24 * 60 * 60 * 1000) throw new FuelReportError('LOAD_DATE_INVALID', 422);
  return date;
}

type ReportDbRow = {
  id: string; version: number; status: FuelStatus; zone: string; sub_zone: string; loaded_at: string | Date; station: string; fuel: FuelReportRow['fuel'];
  liters: string | number; operation: FuelReportRow['operation']; site_code: string | null; site_name: string | null; vehicle_plate: string | null;
  odometer_km: number | null; payment: FuelReportRow['payment']; payment_note: string; ticket_number: string | null; sytex_form: string | null; notes: string;
  review_comment: string; reviewer_name: string | null; reviewed_at: string | Date | null; reporter_name: string; reporter_id: string; created_at: string | Date;
  previous_km: number | null;
};
const iso = (v: string | Date | null) => v === null ? null : new Date(v).toISOString();
/** Local (UTC-3) "YYYY-MM-DDTHH:mm" for display and file names. */
export function localStamp(v: string | Date) { return new Date(new Date(v).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 16); }

const REPORT_SELECT = `SELECT r.id,r.version,r.status,r.zone,r.sub_zone,r.loaded_at,r.station,r.fuel,r.liters,r.operation,r.site_code,r.site_name,r.vehicle_plate,r.odometer_km,
  r.payment,r.payment_note,r.ticket_number,r.sytex_form,r.notes,r.review_comment,rv.name AS reviewer_name,r.reviewed_at,u.name AS reporter_name,r.reporter_id,r.created_at,
  (SELECT p.odometer_km FROM fnet_fuel_reports p WHERE p.vehicle_plate=r.vehicle_plate AND p.id<>r.id AND p.status<>'ANULADA' AND p.loaded_at<r.loaded_at ORDER BY p.loaded_at DESC LIMIT 1) AS previous_km
  FROM fnet_fuel_reports r JOIN app_users u ON u.id=r.reporter_id LEFT JOIN app_users rv ON rv.id=r.reviewed_by`;

function toRow(r: ReportDbRow, files: { id: string; report_id: string; kind: 'TICKET' | 'EXTRA'; file_name: string }[]): FuelReportRow {
  const kmWarning = r.vehicle_plate !== null && r.odometer_km !== null && r.previous_km !== null && r.odometer_km <= r.previous_km;
  return {
    id: r.id, version: r.version, status: r.status, zone: r.zone, subZone: r.sub_zone, loadedAt: localStamp(r.loaded_at), station: r.station, fuel: r.fuel, liters: Number(r.liters),
    operation: r.operation, siteCode: r.site_code, siteName: r.site_name, vehiclePlate: r.vehicle_plate, odometerKm: r.odometer_km, payment: r.payment, paymentNote: r.payment_note,
    ticketNumber: r.ticket_number, sytexForm: r.sytex_form, notes: r.notes, reviewComment: r.review_comment, reviewedBy: r.reviewer_name, reviewedAt: iso(r.reviewed_at),
    reporter: r.reporter_name, reporterId: r.reporter_id, createdAt: iso(r.created_at)!, previousKm: r.previous_km, kmWarning, sytexCheck: null, remaining: null,
    files: files.filter(f => f.report_id === r.id).map(f => ({ id: f.id, kind: f.kind, fileName: f.file_name })),
  };
}

async function loadRows(db: FuelDb, where: string, values: unknown[], limit = 500) {
  const rows = await db.query<ReportDbRow>(`${REPORT_SELECT} ${where} ORDER BY r.loaded_at DESC, r.created_at DESC LIMIT ${limit}`, values);
  if (!rows.length) return [];
  const files = await db.query<{ id: string; report_id: string; kind: 'TICKET' | 'EXTRA'; file_name: string }>(
    'SELECT id,report_id,kind,file_name FROM fnet_fuel_report_files WHERE report_id = ANY($1::uuid[]) ORDER BY position', [rows.map(r => r.id)]);
  const checks = await sytexChecks(db, rows.map(r => r.sytex_form).filter((c): c is string => !!c));
  return rows.map(r => ({ ...toRow(r, files), sytexCheck: r.sytex_form ? checks.get(r.sytex_form) ?? null : null }));
}

/** Gas oil declared in the latest Sytex import for each form, against the litres reported in this module (annulled excluded). */
async function sytexChecks(db: FuelDb, forms: string[]) {
  const result = new Map<string, SytexFuelCheck>();
  if (!forms.length) return result;
  const codes = [...new Set(forms)];
  const reported = await db.query<{ form: string; liters: string }>(`SELECT sytex_form AS form, SUM(liters)::text AS liters FROM fnet_fuel_reports
    WHERE sytex_form = ANY($1::text[]) AND status<>'ANULADA' GROUP BY sytex_form`, [codes]);
  const declared = await db.query<{ form: string; liters: string }>(`WITH latest AS (
      SELECT i.formulario, MAX(m.imported_at) AS at FROM sytex_supply_import_items i JOIN sytex_supply_imports m ON m.id=i.import_id
      WHERE i.formulario = ANY($1::text[]) GROUP BY i.formulario)
    SELECT i.formulario AS form, COALESCE(SUM(CASE WHEN i.description ~* 'gas ?oil' THEN i.quantity ELSE 0 END),0)::text AS liters
    FROM sytex_supply_import_items i JOIN sytex_supply_imports m ON m.id=i.import_id JOIN latest l ON l.formulario=i.formulario AND l.at=m.imported_at
    GROUP BY i.formulario`, [codes]);
  // Tank-load answers of the form (the same ones Control de cargas counts); they win over the supply declaration so nothing is counted twice.
  const answers = await db.query<StoredAnswer>(`WITH latest AS (
      SELECT a.form_code, MAX(m.imported_at) AS at FROM sytex_site_answers a JOIN sytex_supply_imports m ON m.id=a.import_id
      WHERE a.form_code = ANY($1::text[]) GROUP BY a.form_code)
    SELECT a.form_code AS "formCode", a.site_code AS "siteCode", a.site_name AS "siteName", a.topic, a.grupo AS "groupName", a.indice AS position,
      a.pregunta AS question, a.respuesta AS answer, a.reported_at AS "reportedAt"
    FROM sytex_site_answers a JOIN sytex_supply_imports m ON m.id=a.import_id JOIN latest l ON l.form_code=a.form_code AND l.at=m.imported_at`, [codes]);
  const tankLiters = new Map<string, number>();
  for (const load of fuelLoadsFromAnswers(answers)) tankLiters.set(load.formCode, (tankLiters.get(load.formCode) ?? 0) + (load.liters ?? 0));
  const knownForms = new Set([...declared.map(r => r.form), ...answers.map(a => a.formCode)]);
  const sums = new Map(reported.map(r => [r.form, Number(r.liters)]));
  const declaredBy = new Map<string, number>();
  for (const code of knownForms) declaredBy.set(code, tankLiters.get(code) || Number(declared.find(r => r.form === code)?.liters ?? 0));
  for (const code of codes) {
    const dec = declaredBy.get(code) ?? null, rep = sums.get(code) ?? 0;
    result.set(code, { state: sytexFuelState(dec, rep), declared: dec, reported: rep });
  }
  return result;
}

/** Site of a Sytex form, from the synced form contexts or site answers; null when the form is not synced yet. */
export async function siteOfForm(db: FuelDb, code: string) {
  const [row] = await db.query<{ site_code: string; site_name: string }>(`SELECT site_code, site_name FROM (
      SELECT site_code, site_name, 1 AS rank FROM sytex_supply_form_contexts WHERE code=$1 AND site_code<>''
      UNION ALL SELECT site_code, site_name, 2 FROM sytex_site_answers WHERE form_code=$1 AND site_code<>'') s ORDER BY rank LIMIT 1`, [code.toUpperCase()]);
  return row ? { siteCode: row.site_code, siteName: row.site_name } : null;
}

/** All callers must wrap this operation in one transaction. */
export async function createFuelReport(db: FuelDb, user: User, raw: FuelReportInput, ticket: FuelUpload, extras: FuelUpload[] = [], now = new Date()) {
  await assertReporter(db, user);
  const input = fuelReportInputSchema.parse(raw);
  if (extras.length > FUEL_MAX_EXTRA) throw new FuelReportError('TOO_MANY_FILES', 422);
  const photos = [ticket, ...extras].map((f, i) => ({ ...f, ...inspectFuelPhoto(f.bytes), hash: sha(f.bytes), position: i }));
  if (new Set(photos.map(p => p.hash)).size !== photos.length) throw new FuelReportError('DUPLICATE_PHOTO', 409);
  const loadedAt = parseLoadedAt(input.loadedAt, now);
  const normalized = {
    ...input, siteCode: input.siteCode ? normalizeSiteCode(input.siteCode) : null,
    // Keep only the fields that apply to the operation so stray inputs are not stored.
    vehiclePlate: input.operation === 'VEHICULO' ? input.vehiclePlate : null, odometerKm: input.operation === 'VEHICULO' ? input.odometerKm : null,
    // Only generator loads go to a Sytex form; vehicle and BIM loads are reserves of the crew.
    sytexForm: input.operation === 'GENERADOR' ? input.sytexForm : null, paymentNote: input.payment === 'MENDEL' ? input.paymentNote : '',
  };
  if (normalized.operation === 'GENERADOR' && !normalized.siteCode) {
    const site = await siteOfForm(db, normalized.sytexForm!);
    if (!site) throw new FuelReportError('SITE_REQUIRED', 422);
    normalized.siteCode = normalizeSiteCode(site.siteCode); normalized.siteName = normalized.siteName ?? (site.siteName || null);
  }
  const requestHash = sha({ ...normalized, requestId: undefined, photos: photos.map(p => p.hash) });

  const [previous] = await db.query<{ id: string; request_hash: string; reporter_id: string }>('SELECT id,request_hash,reporter_id FROM fnet_fuel_reports WHERE request_id=$1::uuid', [input.requestId]);
  if (previous) {
    if (previous.request_hash !== requestHash || previous.reporter_id !== user.id) throw new FuelReportError('REQUEST_KEY_REUSED', 409);
    return { id: previous.id, alreadySaved: true };
  }
  const key = ticketKey(normalized.ticketNumber);
  if (key) {
    const dup = await db.query('SELECT 1 FROM fnet_fuel_reports WHERE ticket_key=$1 AND status<>\'ANULADA\'', [key]);
    if (dup.length) throw new FuelReportError('DUPLICATE_TICKET', 409);
  }
  const samePhoto = await db.query(`SELECT 1 FROM fnet_fuel_report_files f JOIN fnet_fuel_reports r ON r.id=f.report_id
    WHERE f.file_hash = ANY($1::text[]) AND r.status<>'ANULADA' LIMIT 1`, [photos.map(p => p.hash)]);
  if (samePhoto.length) throw new FuelReportError('DUPLICATE_PHOTO', 409);

  const id = randomUUID();
  await db.query(`INSERT INTO fnet_fuel_reports(id,request_id,request_hash,reporter_id,zone,loaded_at,station,fuel,liters,operation,site_code,site_name,vehicle_plate,odometer_km,payment,ticket_number,ticket_key,sytex_form,notes,sub_zone,payment_note)
    VALUES($1::uuid,$2::uuid,$3,$4::uuid,$5,$6::timestamptz,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
  [id, input.requestId, requestHash, user.id, normalized.zone, loadedAt.toISOString(), normalized.station, normalized.fuel, normalized.liters, normalized.operation,
    normalized.siteCode, normalized.siteName, normalized.vehiclePlate, normalized.odometerKm, normalized.payment, normalized.ticketNumber, key, normalized.sytexForm, normalized.notes, normalized.subZone, normalized.paymentNote]);
  const named = { loadedAt: localStamp(loadedAt), operation: normalized.operation, siteCode: normalized.siteCode, vehiclePlate: normalized.vehiclePlate, ticketNumber: normalized.ticketNumber, liters: normalized.liters };
  for (const p of photos) {
    await db.query(`INSERT INTO fnet_fuel_report_files(id,report_id,kind,position,file_name,mime_type,byte_count,file_hash,content) VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [randomUUID(), id, p.position === 0 ? 'TICKET' : 'EXTRA', p.position, fuelPhotoName(named, p.position, p.ext), p.mime, p.bytes.length, p.hash, Buffer.from(p.bytes)]);
  }
  await db.query('INSERT INTO fnet_fuel_report_events(id,report_id,type,actor_id) VALUES($1::uuid,$2::uuid,\'CREATED\',$3::uuid) RETURNING id', [randomUUID(), id, user.id]);
  return { id };
}

const filtersSchema = z.object({
  status: z.enum(['PENDIENTE', 'OK', 'OBSERVADA', 'ANULADA', 'TODAS']).default('TODAS'),
  zone: z.string().trim().max(80).default(''),
  subZone: z.string().trim().max(80).default(''),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).default(''),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).default(''),
});
/** Zone codes as the rest of the app shows them: the text before " - " in the Sytex project ("NON - MPC" → NON). */
export function zoneOfProject(project: string) {
  const cut = project.indexOf(' - ');
  return (cut > 0 ? project.slice(0, cut) : project).trim().toUpperCase();
}
/** Mixed case beats all caps, accents beat none: "Metán" > "Metan" > "METAN". */
const spelling = (v: string) => (v !== v.toUpperCase() ? 2 : 0) + (/[\u0300-\u036f]/.test(v.normalize('NFD')) ? 1 : 0);
const fold = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
/** Sub-zones per zone from Sytex tasks, guard crews and this module; "Metán" and "METAN" are one (the accented, mixed-case spelling wins). */
export function groupSubZones(pairs: { zone: string; sub_zone: string }[]) {
  const map = new Map<string, Map<string, string>>();
  for (const { zone, sub_zone } of pairs) {
    const name = (sub_zone ?? '').trim(); if (!zone || !name) continue;
    const list = map.get(zone) ?? new Map<string, string>(), key = fold(name), prev = list.get(key);
    if (!prev || spelling(name) > spelling(prev)) list.set(key, name);
    map.set(zone, list);
  }
  return Object.fromEntries([...map].map(([zone, list]) => [zone, [...list.values()].sort((a, b) => a.localeCompare(b, 'es'))]));
}
/** Sub-zones the business confirmed for a zone, so they are offered even before Sytex data shows them. */
const CONFIRMED_SUBZONES: Record<string, string[]> = { NON: ['Jujuy', 'Salta', 'Orán', 'Metán'] };
async function knownZones(db: FuelDb) {
  // Every place the app already knows a zone: tracker tasks, forms synced from Sytex and the Mendel zone control.
  const projects = await db.query<{ zone: string }>(`SELECT DISTINCT proyecto AS zone FROM preventivos WHERE proyecto IS NOT NULL
    UNION SELECT DISTINCT proyecto FROM correctivos WHERE proyecto IS NOT NULL
    UNION SELECT DISTINCT project FROM sytex_supply_form_contexts WHERE project<>''
    UNION SELECT DISTINCT zone FROM fnet_mendel_zone_access WHERE zone<>''
    UNION SELECT DISTINCT zone FROM fnet_mendel_zone_expenses WHERE zone<>''`);
  // Zones already used in this module are kept as written.
  const used = await db.query<{ zone: string; sub_zone: string }>('SELECT zone,sub_zone FROM fnet_fuel_technicians UNION SELECT DISTINCT zone,sub_zone FROM fnet_fuel_reports');
  const sytex = await db.query<{ zone: string; sub_zone: string }>(`SELECT DISTINCT p.proyecto AS zone, d.sub_zone FROM sytex_task_dates d
    JOIN (SELECT codigo, proyecto FROM preventivos UNION SELECT codigo, proyecto FROM correctivos) p ON p.codigo=d.code
    WHERE d.sub_zone<>'' AND p.proyecto IS NOT NULL`);
  const guards = await db.query<{ zone: string; sub_zone: string }>("SELECT DISTINCT zone, sub_zone FROM ops_guard_crews WHERE sub_zone<>''");
  const zones = [...new Set([...projects.map(r => zoneOfProject(r.zone)), ...used.map(r => r.zone), ...Object.keys(CONFIRMED_SUBZONES)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const subZones = groupSubZones([...sytex.map(r => ({ zone: zoneOfProject(r.zone), sub_zone: r.sub_zone })), ...guards.map(r => ({ zone: zoneOfProject(r.zone), sub_zone: r.sub_zone })), ...used,
    ...Object.entries(CONFIRMED_SUBZONES).flatMap(([zone, list]) => list.map(sub_zone => ({ zone, sub_zone })))]);
  return { zones, subZones };
}
/**
 * What is left of each generator load (each ticket) after the gas oil Sytex declares as used at that site.
 * Fuel is loaded first and used in later forms, so each site is judged from its first load here and the declared use is
 * applied oldest load first. The newest loads keep the remainder: it is either still waiting for its form or was kept in a
 * BIM / used somewhere else, so only a remainder older than FUEL_REMAINDER_DAYS is marked overdue.
 */
async function loadRemainders(db: FuelDb, f: { zone?: string; subZone?: string }, now: Date) {
  const where = ["r.operation='GENERADOR'", "r.status<>'ANULADA'", 'r.site_code IS NOT NULL'], values: unknown[] = [];
  if (f.zone) { values.push(f.zone); where.push('r.zone=$' + values.length); }
  if (f.subZone) { values.push(f.subZone); where.push('r.sub_zone=$' + values.length); }
  const loads = await db.query<{ id: string; site_code: string; site_name: string | null; liters: string; loaded_at: string | Date }>(
    'SELECT r.id, r.site_code, r.site_name, r.liters::text AS liters, r.loaded_at FROM fnet_fuel_reports r WHERE ' + where.join(' AND ') + ' ORDER BY r.loaded_at, r.created_at', values);
  const remaining = new Map<string, { liters: number; overdue: boolean }>(), balances: SiteFuelBalance[] = [];
  if (!loads.length) return { remaining, balances };
  const keys = [...new Set(loads.map(r => siteCodeKey(r.site_code)))];
  const answers = await sytexAnswersForSites(db, keys);
  const bySite = new Map<string, typeof loads>();
  for (const load of loads) { const key = siteCodeKey(load.site_code); bySite.set(key, [...(bySite.get(key) ?? []), load]); }
  const sytexLoads = fuelLoadsFromAnswers(answers);
  for (const [key, siteLoads] of bySite) {
    const since = localStamp(siteLoads[0].loaded_at).slice(0, 10);
    let pool = sytexLoads.filter(l => siteCodeKey(l.siteCode.toUpperCase()) === key && fuelInDateRange(l.date ?? l.reportedAt ?? null, { from: since, to: '' })).reduce((n, l) => n + (l.liters ?? 0), 0);
    const declared = Math.round(pool * 100) / 100;
    let loaded = 0, left = 0;
    for (const load of siteLoads) {
      const liters = Number(load.liters), used = Math.min(liters, pool); pool -= used;
      const rest = Math.round((liters - used) * 100) / 100, ageDays = (now.getTime() - new Date(load.loaded_at).getTime()) / 86_400_000;
      remaining.set(load.id, { liters: rest, overdue: rest > FUEL_REMAINDER_TOLERANCE && ageDays > FUEL_REMAINDER_DAYS });
      loaded += liters; left += rest;
    }
    balances.push({ siteCode: siteLoads[0].site_code, siteName: siteLoads.find(l => l.site_name)?.site_name ?? null, loads: siteLoads.length,
      loaded: Math.round(loaded * 100) / 100, declared, balance: Math.round(left * 100) / 100, since, leftover: siteLoads.some(l => remaining.get(l.id)!.overdue) });
  }
  return { remaining, balances: balances.sort((a, b) => Number(b.leftover) - Number(a.leftover) || b.balance - a.balance) };
}

/** Latest Sytex answers of the forms at these sites (site keys without leading zeros, as siteCodeKey). */
async function sytexAnswersForSites(db: FuelDb, keys: string[]) {
  if (!keys.length) return [];
  return db.query<StoredAnswer>(`WITH latest AS (
      SELECT a.form_code, MAX(m.imported_at) AS at FROM sytex_site_answers a JOIN sytex_supply_imports m ON m.id=a.import_id GROUP BY a.form_code)
    SELECT a.form_code AS "formCode", a.site_code AS "siteCode", a.site_name AS "siteName", a.topic, a.grupo AS "groupName", a.indice AS position,
      a.pregunta AS question, a.respuesta AS answer, a.reported_at AS "reportedAt"
    FROM sytex_site_answers a JOIN sytex_supply_imports m ON m.id=a.import_id JOIN latest l ON l.form_code=a.form_code AND l.at=m.imported_at
    WHERE upper(COALESCE(substring(a.site_code from '^[A-Za-z]+'), '') || ltrim(COALESCE(substring(a.site_code from '[0-9]+$'), ''), '0')) = ANY($1::text[])`, [keys]);
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** Monday (Argentina calendar day) of the week that contains the given day. */
export function weekStart(day: string) {
  const d = new Date(day + 'T12:00:00Z');
  if (Number.isNaN(d.getTime())) throw new FuelReportError('INPUT_INVALID', 422);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return isoDay(d);
}

/**
 * Weekly report by zone and sub-zone: what was loaded that week (by operation), where Sytex declares gas oil was used
 * that week at the sites of those generator loads, and how much of every generator load is still undeclared today.
 */
export async function weeklyFuelReport(db: FuelDb, user: User, day: string, now = new Date()): Promise<WeeklyFuelReport> {
  assertActive(user);
  if (!(await canReview(db, user)) && user.role !== 'MANAGER') throw new FuelReportError('FORBIDDEN', 403);
  const from = weekStart(day), endDate = new Date(from + 'T12:00:00Z'); endDate.setUTCDate(endDate.getUTCDate() + 6);
  const to = isoDay(endDate);
  const loads = await db.query<{ id: string; zone: string; sub_zone: string; operation: FuelReportRow['operation']; liters: string; site_code: string | null; site_name: string | null }>(
    `SELECT id, zone, sub_zone, operation, liters::text AS liters, site_code, site_name FROM fnet_fuel_reports
     WHERE status<>'ANULADA' AND loaded_at >= $1::timestamptz AND loaded_at < ($2::timestamptz + interval '1 day')`,
    [from + 'T00:00:00' + AR_OFFSET, to + 'T00:00:00' + AR_OFFSET]);
  const groups = new Map<string, WeeklyFuelReport['groups'][number]>();
  const group = (zone: string, subZone: string) => {
    const key = JSON.stringify([zone, subZone]);
    if (!groups.has(key)) groups.set(key, { zone, subZone, loads: 0, liters: 0, byOperation: { GENERADOR: 0, VEHICULO: 0, BIDON: 0 }, used: [], usedLiters: 0, stock: 0 });
    return groups.get(key)!;
  };
  const round = (n: number) => Math.round(n * 100) / 100;
  const siteGroup = new Map<string, { zone: string; subZone: string; name: string | null; code: string }>();
  for (const l of loads) {
    const g = group(l.zone, l.sub_zone), liters = Number(l.liters);
    g.loads++; g.liters = round(g.liters + liters); g.byOperation[l.operation] = round(g.byOperation[l.operation] + liters);
    if (l.operation === 'GENERADOR' && l.site_code) siteGroup.set(siteCodeKey(l.site_code), { zone: l.zone, subZone: l.sub_zone, name: l.site_name, code: l.site_code });
  }
  // Where it was used: gas oil Sytex declares that week at the sites loaded that week.
  const used = new Map<string, { code: string; date: string | null; liters: number }[]>();
  for (const u of fuelLoadsFromAnswers(await sytexAnswersForSites(db, [...siteGroup.keys()]))) {
    const date = u.date ?? u.reportedAt ?? null;
    if (!fuelInDateRange(date, { from, to })) continue;
    const key = siteCodeKey(u.siteCode.toUpperCase()), forms = used.get(key) ?? [];
    const form = forms.find(f => f.code === u.formCode);
    if (form) form.liters = round(form.liters + (u.liters ?? 0)); else forms.push({ code: u.formCode, date: date ? date.slice(0, 10) : null, liters: round(u.liters ?? 0) });
    used.set(key, forms);
  }
  for (const [key, site] of siteGroup) {
    const forms = (used.get(key) ?? []).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')), liters = round(forms.reduce((n, f) => n + f.liters, 0)), g = group(site.zone, site.subZone);
    g.used.push({ siteCode: site.code, siteName: site.name, liters, forms }); g.usedLiters = round(g.usedLiters + liters);
  }
  // Stock: what is left today of every generator load up to the end of that week.
  const { remaining } = await loadRemainders(db, {}, now);
  const upTo = await db.query<{ id: string; zone: string; sub_zone: string }>(
    `SELECT id, zone, sub_zone FROM fnet_fuel_reports WHERE operation='GENERADOR' AND status<>'ANULADA' AND loaded_at < ($1::timestamptz + interval '1 day')`, [to + 'T00:00:00' + AR_OFFSET]);
  for (const l of upTo) {
    const rest = remaining.get(l.id)?.liters ?? 0;
    if (rest > 0) { const g = group(l.zone, l.sub_zone); g.stock = round(g.stock + rest); }
  }
  const sorted = [...groups.values()].filter(g => g.loads || g.stock).map(g => ({ ...g, used: g.used.sort((a, b) => b.liters - a.liters) }))
    .sort((a, b) => a.zone.localeCompare(b.zone, 'es') || a.subZone.localeCompare(b.subZone, 'es'));
  return { from, to, groups: sorted };
}

export async function listFuelReports(db: FuelDb, user: User, raw: Partial<z.infer<typeof filtersSchema>> = {}, now = new Date()) {
  assertActive(user);
  const f = filtersSchema.parse(raw);
  const reviewer = await canReview(db, user);
  const { zones, subZones } = await knownZones(db);
  if (user.role === 'TECHNICIAN') {
    const rows = await loadRows(db, 'WHERE r.reporter_id=$1::uuid', [user.id], 100);
    // The form defaults to the technician's own zone.
    const [own] = await db.query<{ zone: string; sub_zone: string }>('SELECT zone,sub_zone FROM fnet_fuel_technicians WHERE user_id=$1::uuid', [user.id]);
    return { rows, canReview: false, zones, subZones, ownZone: own?.zone ?? '', ownSubZone: own?.sub_zone ?? '' };
  }
  if (!reviewer && user.role !== 'MANAGER') throw new FuelReportError('FORBIDDEN', 403);
  const where: string[] = [], values: unknown[] = [];
  if (f.status !== 'TODAS') { values.push(f.status); where.push(`r.status=$${values.length}`); }
  if (f.zone) { values.push(f.zone); where.push(`r.zone=$${values.length}`); }
  if (f.subZone) { values.push(f.subZone); where.push(`r.sub_zone=$${values.length}`); }
  if (f.from) { values.push(`${f.from}T00:00:00${AR_OFFSET}`); where.push(`r.loaded_at >= $${values.length}::timestamptz`); }
  if (f.to) { values.push(`${f.to}T00:00:00${AR_OFFSET}`); where.push(`r.loaded_at < ($${values.length}::timestamptz + interval '1 day')`); }
  const loaded = await loadRows(db, where.length ? `WHERE ${where.join(' AND ')}` : '', values);
  const { remaining, balances } = await loadRemainders(db, { zone: f.zone, subZone: f.subZone }, now);
  const rows = loaded.map(r => ({ ...r, remaining: remaining.get(r.id) ?? null }));
  return { rows, canReview: reviewer, zones, subZones, ownZone: '', ownSubZone: '', balances };
}

/** All callers must wrap this operation in one transaction. */
export async function reviewFuelReport(db: FuelDb, user: User, raw: z.input<typeof fuelReviewSchema>) {
  assertActive(user);
  const input = fuelReviewSchema.parse(raw);
  const [report] = await db.query<{ id: string; version: number; status: FuelStatus; reporter_id: string }>('SELECT id,version,status,reporter_id FROM fnet_fuel_reports WHERE id=$1::uuid FOR UPDATE', [input.id]);
  if (!report) throw new FuelReportError('NOT_FOUND', 404);
  const reviewer = await canReview(db, user);
  // Technicians may only withdraw their own load while it is still open, to load it again correctly.
  const ownWithdraw = user.role === 'TECHNICIAN' && report.reporter_id === user.id && input.status === 'ANULADA' && ['PENDIENTE', 'OBSERVADA'].includes(report.status);
  if (!reviewer && !ownWithdraw) throw new FuelReportError('FORBIDDEN', 403);
  if (report.version !== input.version) throw new FuelReportError('STALE_VERSION', 409);
  if (report.status === input.status && !input.comment) return { id: report.id, version: report.version, unchanged: true };
  if (report.status === 'ANULADA' && input.status !== 'ANULADA') {
    const [own] = await db.query<{ ticket_key: string | null }>('SELECT ticket_key FROM fnet_fuel_reports WHERE id=$1::uuid', [report.id]);
    if (own?.ticket_key && (await db.query('SELECT 1 FROM fnet_fuel_reports WHERE ticket_key=$1 AND status<>\'ANULADA\' AND id<>$2::uuid', [own.ticket_key, report.id])).length) throw new FuelReportError('DUPLICATE_TICKET', 409);
  }
  const [saved] = await db.query<{ version: number }>(`UPDATE fnet_fuel_reports SET status=$2,review_comment=$3,reviewed_by=$4::uuid,reviewed_at=CURRENT_TIMESTAMP,version=version+1,updated_at=CURRENT_TIMESTAMP
    WHERE id=$1::uuid RETURNING version`, [report.id, input.status, input.comment, user.id]);
  await db.query('INSERT INTO fnet_fuel_report_events(id,report_id,type,comment,actor_id) VALUES($1::uuid,$2::uuid,$3,$4,$5::uuid) RETURNING id', [randomUUID(), report.id, input.status, input.comment, user.id]);
  return { id: report.id, version: saved.version };
}

export async function fuelReportFile(db: FuelDb, user: User, id: string) {
  assertActive(user); uuid.parse(id);
  const [file] = await db.query<{ content: Uint8Array; mime_type: string; file_name: string; reporter_id: string }>(
    'SELECT f.content,f.mime_type,f.file_name,r.reporter_id FROM fnet_fuel_report_files f JOIN fnet_fuel_reports r ON r.id=f.report_id WHERE f.id=$1::uuid', [id]);
  if (!file) throw new FuelReportError('NOT_FOUND', 404);
  if (file.reporter_id !== user.id && !(await canReview(db, user)) && user.role !== 'MANAGER') throw new FuelReportError('NOT_FOUND', 404);
  return file;
}

/** Photos for the OneDrive copy: folder of the month + self-describing name, newest uploads after `since`. */
export async function fuelPhotoExport(db: FuelDb, user: User, since: string | null) {
  if (!(await canReview(db, user))) throw new FuelReportError('FORBIDDEN', 403);
  const from = since ? z.string().datetime({ offset: true }).parse(since) : '1970-01-01T00:00:00Z';
  const rows = await db.query<{ id: string; file_name: string; loaded_at: string | Date; created_at: string | Date; status: FuelStatus; zone: string; sub_zone: string }>(
    `SELECT f.id,f.file_name,r.loaded_at,f.created_at,r.status,r.zone,r.sub_zone FROM fnet_fuel_report_files f JOIN fnet_fuel_reports r ON r.id=f.report_id
     WHERE r.status<>'ANULADA' AND f.created_at > $1::timestamptz ORDER BY f.created_at LIMIT 1000`, [from]);
  return rows.map(r => ({ id: r.id, fileName: r.file_name, folder: monthFolder(localStamp(r.loaded_at)), zone: r.zone, subZone: r.sub_zone, status: r.status, uploadedAt: iso(r.created_at)! }));
}

export async function listFuelTechnicians(db: FuelDb, user: User) {
  if (!user.active || user.role !== 'ADMIN') throw new FuelReportError('FORBIDDEN', 403);
  return db.query<{ id: string; name: string; email: string; active: boolean; zone: string; subZone: string }>(
    'SELECT u.id,u.name,u.email,u.active,t.zone,t.sub_zone AS "subZone" FROM fnet_fuel_technicians t JOIN app_users u ON u.id=t.user_id ORDER BY t.zone,t.sub_zone,u.name');
}
/** All callers must wrap this operation in one transaction; the password is hashed by the caller. */
export async function saveFuelTechnician(db: FuelDb, user: User, input: { action: 'create'; email: string; name: string; zone: string; subZone?: string; passwordHash: string } | { action: 'update'; userId: string; zone: string; subZone?: string; active: boolean }) {
  if (!user.active || user.role !== 'ADMIN') throw new FuelReportError('FORBIDDEN', 403);
  if (input.action === 'create') {
    if ((await db.query('SELECT 1 FROM app_users WHERE email=$1', [input.email])).length) throw new FuelReportError('EMAIL_IN_USE', 409);
    const id = randomUUID();
    await db.query('INSERT INTO app_users(id,email,name,password_hash,role,active,updated_at) VALUES($1::uuid,$2,$3,$4,\'TECHNICIAN\',true,CURRENT_TIMESTAMP) RETURNING id', [id, input.email, input.name, input.passwordHash]);
    await db.query('INSERT INTO fnet_fuel_technicians(user_id,zone,sub_zone,created_by) VALUES($1::uuid,$2,$3,$4::uuid) RETURNING user_id', [id, input.zone, input.subZone ?? '', user.id]);
    return { id };
  }
  const [tech] = await db.query<{ user_id: string }>('SELECT user_id FROM fnet_fuel_technicians WHERE user_id=$1::uuid FOR UPDATE', [input.userId]);
  if (!tech) throw new FuelReportError('NOT_FOUND', 404);
  await db.query('UPDATE fnet_fuel_technicians SET zone=$2,sub_zone=$3,updated_at=CURRENT_TIMESTAMP WHERE user_id=$1::uuid RETURNING user_id', [input.userId, input.zone, input.subZone ?? '']);
  await db.query('UPDATE app_users SET active=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$1::uuid AND role=\'TECHNICIAN\' RETURNING id', [input.userId, input.active]);
  if (!input.active) await db.query('DELETE FROM app_sessions WHERE user_id=$1::uuid RETURNING id', [input.userId]);
  return { id: input.userId };
}
