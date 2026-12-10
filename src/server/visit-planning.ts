import { createHash, randomUUID } from 'node:crypto';
import type { User } from '@/contracts';
import type { VisitShift, VisitStatus } from '@/contracts/operations';
import { siteCodeKey } from '@/lib/filters';
import { sytexFormLink } from '@/lib/intra-transactions';
import { argentinaToday, reportSummary, shiftDay, siteCodeCandidates, typeOfProject, zoneOf, type PlannedVisit, type PlanningInput, type PlanningReport, type PlanningZone, type RescheduleItem, type RescheduleStatus, type SiteForm, type SiteLookup } from '@/lib/visit-planning';
import { SupplyError } from '@/server/services/supply-control';

/**
 * Coordinators' daily planning (Cronograma). Every query is limited to the requested days, zone or site and uses
 * indexed columns: no catalog of every Sytex task is loaded here.
 */
export type PlanDb = { query<T>(sql: string, values?: unknown[]): Promise<T[]> };
const fail = (code: string, status = 409): never => { throw new SupplyError(code, status); };
const iso = (column: string) => `to_char(${column} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const dayText = (column: string) => `to_char(${column},'YYYY-MM-DD')`;
const FINISHED_FORM = /^(approved|aprobad|submitted|enviad|to review|para revisar|cancel|closed|cerrad|complet|finaliz)/i;

/**
 * Every active coordinator and admin plans every zone (decision of coordination); technicians and CTIC consult
 * accounts never reach the planning.
 */
export async function assertPlanner(db: PlanDb, user: User) {
  if (!user.active || !['ADMIN', 'COORDINATOR'].includes(user.role)) fail('FORBIDDEN', 403);
  const ctic = await db.query('SELECT 1 FROM ops_ctic_users WHERE user_id=$1::uuid', [user.id]);
  if (ctic.length) fail('FORBIDDEN', 403);
}

/** Preventives planned in the month of the visit and correctives not yet finished are worth scheduling. */
export function openPlanForm(task: { code: string; type: string; status: string; planDate: string | null }, day: string) {
  if (task.type === 'CORRECTIVO' && task.code.startsWith('FO-')) return false;
  if (FINISHED_FORM.test(task.status.trim())) return false;
  if (task.type === 'PREVENTIVO') return !task.planDate || task.planDate.slice(0, 7) === day.slice(0, 7);
  return task.type === 'CORRECTIVO';
}

const hasTable = async (db: PlanDb, name: string) => !!(await db.query<{ t: string | null }>('SELECT to_regclass($1)::text AS t', [name]))[0]?.t;
const zoneCache = new WeakMap<object, { at: number; value: PlanningZone[] }>();
/** Zones with their Sytex projects and the sub-zones already used. Kept 10 minutes: it only changes when Sytex adds a project. */
export async function planningZones(db: PlanDb, user: User, now = Date.now()): Promise<PlanningZone[]> {
  await assertPlanner(db, user);
  const cached = zoneCache.get(db);
  if (cached && now - cached.at < 10 * 60 * 1000) return cached.value;
  const projects = await db.query<{ project: string }>(`SELECT DISTINCT proyecto AS project FROM preventivos WHERE proyecto IS NOT NULL
    UNION SELECT DISTINCT proyecto FROM correctivos WHERE proyecto IS NOT NULL
    UNION SELECT DISTINCT project FROM ops_visits`);
  const subs = await db.query<{ zone: string; sub_zone: string }>(`SELECT DISTINCT zone, sub_zone FROM ops_visit_plans WHERE sub_zone<>''`);
  // A failed query would abort the surrounding transaction: ask first whether the optional tables exist.
  if (await hasTable(db, 'ops_guard_crews')) subs.push(...await db.query<{ zone: string; sub_zone: string }>(`SELECT DISTINCT upper(trim(zone)) AS zone, sub_zone FROM ops_guard_crews WHERE sub_zone<>''`));
  const zones = new Map<string, PlanningZone>();
  const zone = (z: string) => { if (!zones.has(z)) zones.set(z, { zone: z, subZones: [], projects: [] }); return zones.get(z)!; };
  for (const { project } of projects) { const p = project.trim().replace(/\s+/g, ' '); if (!p) continue; const z = zone(zoneOf(p)); if (!z.projects.includes(p)) z.projects.push(p); }
  for (const s of subs) { const z = zones.get(s.zone.trim().toUpperCase()); const name = s.sub_zone.trim(); if (z && name && !z.subZones.some(x => x.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'))) z.subZones.push(name); }
  const value = [...zones.values()].map(z => ({ ...z, projects: z.projects.sort((a, b) => a.localeCompare(b, 'es')), subZones: z.subZones.sort((a, b) => a.localeCompare(b, 'es')) })).sort((a, b) => a.zone.localeCompare(b.zone, 'es'));
  zoneCache.set(db, { at: now, value });
  return value;
}
/** The Sytex project for a zone and kind of visit when no form says it. */
export function projectFor(zones: PlanningZone[], zone: string, type: string) {
  const projects = zones.find(z => z.zone === zone)?.projects ?? [];
  return projects.find(p => typeOfProject(p) === type) ?? projects[0] ?? zone;
}

type FormRow = { type: string; code: string; project: string | null; site_code: string | null; site_name: string | null; description: string | null; technicians: unknown; status: string | null; plan_date: string | null; enlace: string | null };
/** Forms of the site (or of one code): the n8n tables first, then the newest Sytex export of each form replaces them. */
async function siteForms(db: PlanDb, codes: string[], byCode?: string): Promise<SiteForm[]> {
  const where = byCode ? 'codigo=$1' : 'codigos_sitios_afectados=ANY($1::text[])';
  const official = await db.query<FormRow>(`(SELECT 'PREVENTIVO' AS type, codigo AS code, proyecto AS project, codigos_sitios_afectados AS site_code, nombres_sitios_afectados AS site_name, nombre AS description,
      jsonb_build_array(asignado_a, usuario_colaborador) AS technicians, estado AS status, ${dayText('fecha_plan')} AS plan_date, enlace FROM preventivos WHERE ${where} ORDER BY fecha_plan DESC NULLS LAST LIMIT 40)
    UNION ALL (SELECT 'CORRECTIVO', codigo, proyecto, codigos_sitios_afectados, nombres_sitios_afectados, nombre, jsonb_build_array(asignado_a, usuario_colaborador), estado, ${dayText('fecha_plan')}, enlace
      FROM correctivos WHERE ${where} ORDER BY fecha_plan DESC NULLS LAST LIMIT 40)`, [byCode ?? codes]);
  const contexts = await db.query<FormRow>(`SELECT DISTINCT ON (c.code) c.type, c.code, c.project, c.site_code, c.site_name, c.description, c.technicians, s.status, s.plan_date, NULL AS enlace
    FROM sytex_supply_form_contexts c JOIN sytex_supply_imports i ON i.id=c.import_id
    LEFT JOIN LATERAL (SELECT st.status, ${dayText('st.plan_date')} AS plan_date FROM sytex_form_states st JOIN sytex_supply_imports si ON si.id=st.import_id WHERE st.code=c.code ORDER BY si.imported_at DESC LIMIT 1) s ON true
    WHERE ${byCode ? 'c.code=$1' : 'upper(c.site_code)=ANY($1::text[])'} ORDER BY c.code, i.imported_at DESC LIMIT 80`, [byCode ?? codes]);
  const all = new Map<string, FormRow>();
  const links = new Map<string, string | null>();
  for (const r of official) { all.set(r.code, r); links.set(r.code, r.enlace ? sytexFormLink(r.enlace)?.url ?? null : null); }
  for (const r of contexts) all.set(r.code, r);
  const found = [...all.values()];
  let subZones = new Map<string, string>();
  if (found.length && await hasTable(db, 'sytex_task_dates')) {
    const rows = await db.query<{ code: string; sub_zone: string }>(`SELECT DISTINCT ON (d.code) d.code, d.sub_zone FROM sytex_task_dates d JOIN sytex_supply_imports i ON i.id=d.import_id WHERE d.code=ANY($1::text[]) ORDER BY d.code, i.imported_at DESC`, [found.map(f => f.code)]);
    subZones = new Map(rows.map(r => [r.code, r.sub_zone.trim()]));
  }
  return found.map(r => {
    const project = (r.project ?? '').trim().replace(/\s+/g, ' ');
    const technicians = Array.isArray(r.technicians) ? r.technicians.filter((t): t is string => typeof t === 'string' && !!t.trim()) : [];
    return { code: r.code, type: r.type, project, zone: zoneOf(project), subZone: subZones.get(r.code) ?? '', description: r.description ?? '', technicians, status: r.status ?? '', planDate: r.plan_date, formLink: links.get(r.code) ?? null, siteCode: r.site_code ?? '', siteName: r.site_name ?? '' };
  }).sort((a, b) => (b.planDate ?? '').localeCompare(a.planDate ?? '') || b.code.localeCompare(a.code)) as (SiteForm & { siteCode: string; siteName: string })[];
}

type TrayRow = { id: string; visit_id: string; zone: string; sub_zone: string; project: string; site_code: string; site_name: string; task_type: string; task_code: string; form_link: string | null; technicians: string[]; original_day: string; reason: string; status: RescheduleStatus; new_day: string | null; note: string; version: number; created_at: string; created_by: string; resolved_at: string | null; resolved_by: string | null; auto: boolean | null };
const traySelect = `SELECT r.id, r.visit_id, r.zone, r.sub_zone, r.project, r.site_code, v.site_name, v.task_type, v.task_code, p.form_link, v.technicians, ${dayText('r.original_day')} AS original_day,
    r.reason, r.status, ${dayText('r.new_day')} AS new_day, r.resolution_note AS note, r.version, ${iso('r.created_at')} AS created_at, cu.name AS created_by, ${iso('r.resolved_at')} AS resolved_at, ru.name AS resolved_by, (a.visit_id IS NOT NULL AND a.status='CANCELADO') AS auto
  FROM ops_visit_reschedules r JOIN ops_visits v ON v.id=r.visit_id LEFT JOIN ops_visit_plans p ON p.visit_id=r.visit_id LEFT JOIN ops_visit_auto a ON a.visit_id=r.visit_id
  LEFT JOIN app_users cu ON cu.id=r.created_by LEFT JOIN app_users ru ON ru.id=r.resolved_by`;
const mapTray = (r: TrayRow): RescheduleItem => ({ id: r.id, visitId: r.visit_id, zone: r.zone, subZone: r.sub_zone, project: r.project, siteCode: r.site_code, siteName: r.site_name, taskType: r.task_type, taskCode: r.task_code, formLink: r.form_link, technicians: r.technicians ?? [], originalDay: r.original_day, reason: r.reason, status: r.status, newDay: r.new_day, note: r.note, version: Number(r.version), createdAt: r.created_at, createdBy: r.created_by ?? '', resolvedAt: r.resolved_at, resolvedBy: r.resolved_by, auto: !!r.auto });

/** Everything the planning row needs after typing only the site code. */
export async function lookupSite(db: PlanDb, user: User, site: string, day: string): Promise<SiteLookup> {
  await assertPlanner(db, user);
  const codes = siteCodeCandidates(site).slice(0, 8);
  if (!codes.length) return { siteCode: '', siteName: '', zone: '', subZone: '', forms: [], pendingReschedules: [], previous: [] };
  const forms = (await siteForms(db, codes)) as (SiteForm & { siteCode: string; siteName: string })[];
  const previous = await db.query<{ day: string; zone: string | null; project: string; status: VisitStatus; outcome: string; task_code: string; site_code: string; site_name: string; sub_zone: string | null }>(
    `SELECT ${dayText('v.day')} AS day, p.zone, v.project, v.status, v.outcome, v.task_code, v.site_code, v.site_name, p.sub_zone FROM ops_visits v LEFT JOIN ops_visit_plans p ON p.visit_id=v.id
     WHERE upper(v.site_code)=ANY($1::text[]) ORDER BY v.day DESC LIMIT 6`, [codes]);
  const pending = await db.query<TrayRow>(`${traySelect} WHERE r.status='PENDIENTE' AND upper(r.site_code)=ANY($1::text[]) ORDER BY r.original_day`, [codes]);
  const open = forms.filter(f => openPlanForm(f, day));
  const named = forms.find(f => f.siteName) ?? null;
  const zone = open[0]?.zone || forms[0]?.zone || previous[0]?.zone || (previous[0] ? zoneOf(previous[0].project) : '');
  const subZone = forms.find(f => f.zone === zone && f.subZone)?.subZone || previous.find(p => p.sub_zone)?.sub_zone || '';
  const siteCode = named?.siteCode.trim().toUpperCase() || previous[0]?.site_code || codes[0];
  return {
    siteCode, siteName: named?.siteName || previous.find(p => p.site_name)?.site_name || '', zone, subZone,
    forms: open.map(f => ({ code: f.code, type: f.type, project: f.project, zone: f.zone, subZone: f.subZone, description: f.description, technicians: f.technicians, status: f.status, planDate: f.planDate, formLink: f.formLink })),
    pendingReschedules: pending.map(mapTray),
    previous: previous.map(p => ({ day: p.day, zone: p.zone || zoneOf(p.project), status: p.status, outcome: p.outcome, taskCode: p.task_code })),
  };
}

type VisitDbRow = { id: string; day: string; project: string; site_code: string; site_name: string; task_type: string; task_code: string; technicians: string[]; status: VisitStatus; outcome: string; version: number; created_at: string;
  shift: VisitShift | null; zone: string | null; sub_zone: string | null; form_link: string | null; added_during_day: boolean | null; closed: boolean;
  r_id: string | null; r_status: RescheduleStatus | null; r_reason: string | null; r_new_day: string | null; r_version: number | null; o_id: string | null; o_day: string | null; o_reason: string | null; a_status: VisitStatus | null; a_form_status: string | null; a_at: string | null };
const visitSelect = `SELECT v.id, ${dayText('v.day')} AS day, v.project, v.site_code, v.site_name, v.task_type, v.task_code, v.technicians, v.status, v.outcome, v.version,
    ${iso('COALESCE(p.created_at, v.updated_at)')} AS created_at, s.shift, p.zone, p.sub_zone, p.form_link, p.added_during_day, (d.day IS NOT NULL) AS closed,
    r.id AS r_id, r.status AS r_status, r.reason AS r_reason, ${dayText('r.new_day')} AS r_new_day, r.version AS r_version, o.id AS o_id, ${dayText('o.original_day')} AS o_day, o.reason AS o_reason, a.status AS a_status, a.form_status AS a_form_status, ${iso('a.applied_at')} AS a_at
  FROM ops_visits v LEFT JOIN ops_visit_shifts s ON s.visit_id=v.id LEFT JOIN ops_visit_plans p ON p.visit_id=v.id
  LEFT JOIN ops_visit_reschedules r ON r.visit_id=v.id LEFT JOIN ops_visit_reschedules o ON o.id=p.rescheduled_from
  LEFT JOIN ops_days d ON d.day=v.day AND d.project=v.project LEFT JOIN ops_visit_auto a ON a.visit_id=v.id AND a.overridden_at IS NULL`;
const mapVisit = (r: VisitDbRow): PlannedVisit => ({
  id: r.id, day: r.day, zone: r.zone || zoneOf(r.project), subZone: r.sub_zone ?? '', project: r.project, siteCode: r.site_code, siteName: r.site_name, taskType: r.task_type, taskCode: r.task_code,
  formLink: r.form_link, technicians: r.technicians ?? [], status: r.status, outcome: r.outcome, shift: r.shift ?? 'LABORAL', version: Number(r.version), addedDuringDay: !!r.added_during_day, closed: !!r.closed, createdAt: r.created_at,
  reschedule: r.r_id ? { id: r.r_id, status: r.r_status!, reason: r.r_reason ?? '', newDay: r.r_new_day, version: Number(r.r_version) } : null,
  rescheduledFrom: r.o_id ? { id: r.o_id, originalDay: r.o_day!, reason: r.o_reason ?? '' } : null,
  auto: r.a_status ? { status: r.a_status, formStatus: r.a_form_status ?? '', at: r.a_at ?? '' } : null,
});
const assertRange = (from: string, to: string) => { const days = (Date.parse(to) - Date.parse(from)) / 86400000; if (!(days >= 0 && days <= 31)) fail('INPUT_INVALID', 422); };

/** Visits of the requested days (at most a month) and zone; empty zone = every zone. */
export async function plannedVisits(db: PlanDb, user: User, from: string, to: string, zone = '', now = new Date()): Promise<PlannedVisit[]> {
  await assertPlanner(db, user); assertRange(from, to);
  await applySytexStatus(db, user, from, to, now);
  const rows = await db.query<VisitDbRow>(`${visitSelect} WHERE v.day BETWEEN $1::date AND $2::date ORDER BY v.day, p.created_at NULLS FIRST, v.site_code`, [from, to]);
  return rows.map(mapVisit).filter(v => !zone || v.zone === zone);
}

/** Pending sites of the tray plus what was resolved in the last 30 days (history). */
export async function rescheduleTray(db: PlanDb, user: User, zone = '', now = new Date()) {
  await assertPlanner(db, user);
  // The tray also receives the visits of the last week whose form was never sent to review.
  const today = argentinaToday(now); await applySytexStatus(db, user, shiftDay(today, -7), today, now);
  const params: unknown[] = zone ? [zone] : [];
  const pending = await db.query<TrayRow>(`${traySelect} WHERE r.status='PENDIENTE'${zone ? ' AND r.zone=$1' : ''} ORDER BY r.original_day, r.created_at`, params);
  const resolved = await db.query<TrayRow>(`${traySelect} WHERE r.status<>'PENDIENTE' AND r.resolved_at >= CURRENT_TIMESTAMP - interval '30 days'${zone ? ' AND r.zone=$1' : ''} ORDER BY r.resolved_at DESC LIMIT 100`, params);
  return { pending: pending.map(mapTray), resolved: resolved.map(mapTray) };
}

export async function planningReport(db: PlanDb, user: User, from: string, to: string, zone = '', now = new Date()): Promise<PlanningReport> {
  const visits = await plannedVisits(db, user, from, to, zone, now);
  const reschedules = (await db.query<TrayRow>(`${traySelect} WHERE (r.original_day BETWEEN $1::date AND $2::date OR r.new_day BETWEEN $1::date AND $2::date) ORDER BY r.original_day, r.site_code`, [from, to])).map(mapTray).filter(r => !zone || r.zone === zone);
  return { from, to, zone, visits, reschedules, ...reportSummary(visits) };
}

async function audit(db: PlanDb, user: User, key: string, action: string, detail: unknown) {
  await db.query('INSERT INTO ops_events(id,resource_key,action,actor_id,detail) VALUES ($1::uuid,$2,$3,$4::uuid,$5::jsonb)', [randomUUID(), key, action, user.id, JSON.stringify(detail)]);
}
/** Same lock as the rest of the schedule: one writer per day and project, and a closed day stays as it was saved. */
async function lockDay(db: PlanDb, day: string, project: string) {
  await db.query('SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext($1))) AS lock', [day + '|' + project]);
  if ((await db.query('SELECT 1 FROM ops_days WHERE day=$1::date AND project=$2', [day, project])).length) fail('DAY_CLOSED');
}
const cleanTechnicians = (list: string[]) => { const t = list.map(x => x.trim().replace(/\s+/g, ' ')).filter(Boolean); if (new Set(t.map(x => x.toLocaleLowerCase('es'))).size !== t.length) fail('DUPLICATE_TECHNICIANS', 422); return t; };

type NewVisit = { requestKey: string; day: string; zone: string; subZone: string; project: string; siteCode: string; siteName: string; taskType: string; taskCode: string; formLink: string | null; technicians: string[]; shift: VisitShift; addedDuringDay: boolean; rescheduleId: string | null };
async function insertVisit(db: PlanDb, user: User, input: NewVisit) {
  const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  await lockDay(db, input.day, input.project);
  const [previous] = await db.query<{ id: string; created_by: string; request_hash: string }>('SELECT id, created_by, request_hash FROM ops_visits WHERE request_key=$1::uuid', [input.requestKey]);
  if (previous) { if (previous.created_by !== user.id || previous.request_hash !== requestHash) fail('REQUEST_KEY_REUSED'); return { id: previous.id, alreadySaved: true }; }
  const same = await db.query('SELECT 1 FROM ops_visits WHERE day=$1::date AND project=$2 AND site_code=$3 AND task_type=$4 AND task_code=$5', [input.day, input.project, input.siteCode, input.taskType, input.taskCode]);
  if (same.length) fail('VISIT_ALREADY_PLANNED');
  const id = randomUUID();
  if (input.rescheduleId) {
    const [r] = await db.query<{ status: string; site_code: string; original_day: string }>(`SELECT status, site_code, ${dayText('original_day')} AS original_day FROM ops_visit_reschedules WHERE id=$1::uuid FOR UPDATE`, [input.rescheduleId]);
    if (!r || r.status !== 'PENDIENTE') fail('RESCHEDULE_NOT_PENDING');
    if (siteCodeKey(r!.site_code) !== siteCodeKey(input.siteCode)) fail('TASK_SITE_MISMATCH', 422);
  }
  await db.query(`INSERT INTO ops_visits(id,request_key,request_hash,day,project,site_code,site_name,task_type,task_code,technicians,status,outcome,created_by,updated_by)
    VALUES ($1::uuid,$2::uuid,$3,$4::date,$5,$6,$7,$8,$9,$10::jsonb,'PLANIFICADO','',$11::uuid,$11::uuid)`,
    [id, input.requestKey, requestHash, input.day, input.project, input.siteCode, input.siteName, input.taskType, input.taskCode, JSON.stringify(input.technicians), user.id]);
  await db.query('INSERT INTO ops_visit_shifts(visit_id,shift) VALUES ($1::uuid,$2)', [id, input.shift]);
  await db.query('INSERT INTO ops_visit_plans(visit_id,zone,sub_zone,form_link,added_during_day,rescheduled_from) VALUES ($1::uuid,$2,$3,$4,$5,$6::uuid)', [id, input.zone, input.subZone, input.formLink, input.addedDuringDay, input.rescheduleId]);
  if (input.rescheduleId) await db.query(`UPDATE ops_visit_reschedules SET status='REPROGRAMADO', new_day=$2::date, new_visit_id=$3::uuid, resolved_by=$4::uuid, resolved_at=CURRENT_TIMESTAMP, version=version+1 WHERE id=$1::uuid`, [input.rescheduleId, input.day, id, user.id]);
  await audit(db, user, id, 'VISIT_PLANNED', input);
  return { id };
}

/** One row of the planning sheet: the site, and the Sytex form when there is one (which decides project and type). */
export async function planVisit(db: PlanDb, user: User, input: Extract<PlanningInput, { action: 'plan' }>) {
  await assertPlanner(db, user);
  const siteCode = input.siteCode.trim().toUpperCase().replace(/\s+/g, '');
  let { project, taskType } = input, formLink: string | null = null, zone = input.zone.trim().toUpperCase();
  if (input.taskCode) {
    const [form] = (await siteForms(db, [], input.taskCode)) as (SiteForm & { siteCode: string })[];
    if (!form) fail('TASK_NOT_FOUND', 422);
    if (form!.siteCode && siteCodeKey(form!.siteCode) !== siteCodeKey(siteCode)) fail('TASK_SITE_MISMATCH', 422);
    project = form!.project || project; taskType = form!.type as typeof taskType; formLink = form!.formLink; zone = form!.zone || zone;
  }
  if (!project || zoneOf(project) !== zone) project = projectFor(await planningZones(db, user), zone, taskType);
  return insertVisit(db, user, { requestKey: input.requestKey, day: input.day, zone, subZone: input.subZone.trim(), project, siteCode, siteName: input.siteName.trim(), taskType, taskCode: input.taskCode, formLink, technicians: cleanTechnicians(input.technicians), shift: input.shift, addedDuringDay: input.addedDuringDay, rescheduleId: input.rescheduleId });
}

type LockedVisit = { id: string; day: string; project: string; site_code: string; site_name: string; task_type: string; task_code: string; technicians: string[]; status: VisitStatus; version: number; zone: string | null; sub_zone: string | null; form_link: string | null; shift: VisitShift | null };
async function lockedVisit(db: PlanDb, id: string, version: number) {
  const [row] = await db.query<LockedVisit>(`SELECT v.id, ${dayText('v.day')} AS day, v.project, v.site_code, v.site_name, v.task_type, v.task_code, v.technicians, v.status, v.version, p.zone, p.sub_zone, p.form_link, s.shift
    FROM ops_visits v LEFT JOIN ops_visit_plans p ON p.visit_id=v.id LEFT JOIN ops_visit_shifts s ON s.visit_id=v.id WHERE v.id=$1::uuid`, [id]);
  if (!row) fail('NOT_FOUND', 404);
  await lockDay(db, row!.day, row!.project);
  if (Number(row!.version) !== version) fail('STALE_VERSION');
  return row!;
}

/** Status, result and crew of a visit. "No realizado" needs a reason and goes through markNotDone. */
export async function updatePlannedVisit(db: PlanDb, user: User, input: Extract<PlanningInput, { action: 'update' }>) {
  await assertPlanner(db, user);
  if (input.status === 'CANCELADO') fail('NOT_DONE_REASON_REQUIRED', 422);
  const row = await lockedVisit(db, input.id, input.version);
  if (row.status === 'CANCELADO') {
    // Undoing a "No realizado" by mistake is fine while the site still waits in the tray.
    const [r] = await db.query<{ status: string }>('SELECT status FROM ops_visit_reschedules WHERE visit_id=$1::uuid', [row.id]);
    if (r && r.status !== 'PENDIENTE') fail('ALREADY_RESCHEDULED');
    if (r) await db.query(`DELETE FROM ops_visit_reschedules WHERE visit_id=$1::uuid AND status='PENDIENTE'`, [row.id]);
  }
  const technicians = input.technicians ? cleanTechnicians(input.technicians) : row.technicians;
  await overrideAuto(db, user, row.id);
  await db.query('UPDATE ops_visits SET status=$2, outcome=$3, technicians=$4::jsonb, updated_by=$5::uuid, updated_at=CURRENT_TIMESTAMP, version=version+1 WHERE id=$1::uuid', [row.id, input.status, input.outcome, JSON.stringify(technicians), user.id]);
  if (input.subZone !== undefined) await db.query(`INSERT INTO ops_visit_plans(visit_id,zone,sub_zone) VALUES ($1::uuid,$2,$3) ON CONFLICT (visit_id) DO UPDATE SET sub_zone=EXCLUDED.sub_zone`, [row.id, row.zone || zoneOf(row.project), input.subZone.trim()]);
  await audit(db, user, row.id, 'VISIT_UPDATED', input);
  return { saved: true };
}

/** "No realizado": the visit keeps its day with the reason, and the site goes to the tray of its zone. */
export async function markNotDone(db: PlanDb, user: User, input: Extract<PlanningInput, { action: 'notDone' }>) {
  await assertPlanner(db, user);
  const row = await lockedVisit(db, input.id, input.version);
  if ((await db.query('SELECT 1 FROM ops_visit_reschedules WHERE visit_id=$1::uuid', [row.id])).length) fail('ALREADY_RESCHEDULED');
  if (['REALIZADO', 'CON_PENDIENTES'].includes(row.status)) fail('VISIT_ALREADY_DONE', 422);
  const reason = input.reason.trim(), id = randomUUID();
  await overrideAuto(db, user, row.id);
  await db.query(`UPDATE ops_visits SET status='CANCELADO', outcome=$2, updated_by=$3::uuid, updated_at=CURRENT_TIMESTAMP, version=version+1 WHERE id=$1::uuid`, [row.id, reason, user.id]);
  await db.query(`INSERT INTO ops_visit_reschedules(id,visit_id,zone,sub_zone,project,site_code,original_day,reason,created_by) VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7::date,$8,$9::uuid)`,
    [id, row.id, row.zone || zoneOf(row.project), row.sub_zone ?? '', row.project, row.site_code, row.day, reason, user.id]);
  await audit(db, user, row.id, 'VISIT_NOT_DONE', { reason, rescheduleId: id });
  return { saved: true, rescheduleId: id };
}

/** From the tray to a new day: a new planned visit, linked to the one that was not done. */
export async function rescheduleVisit(db: PlanDb, user: User, input: Extract<PlanningInput, { action: 'reschedule' }>) {
  await assertPlanner(db, user);
  const [r] = await db.query<TrayRow>(`${traySelect} WHERE r.id=$1::uuid`, [input.id]);
  if (!r) fail('NOT_FOUND', 404);
  if (r!.status !== 'PENDIENTE') fail('RESCHEDULE_NOT_PENDING');
  if (Number(r!.version) !== input.version) fail('STALE_VERSION');
  const [shift] = await db.query<{ shift: VisitShift }>('SELECT shift FROM ops_visit_shifts WHERE visit_id=$1::uuid', [r!.visit_id]);
  return insertVisit(db, user, { requestKey: input.requestKey, day: input.day, zone: r!.zone, subZone: r!.sub_zone, project: r!.project, siteCode: r!.site_code, siteName: r!.site_name, taskType: r!.task_type, taskCode: r!.task_code, formLink: r!.form_link, technicians: cleanTechnicians(input.technicians ?? r!.technicians ?? []), shift: shift?.shift ?? 'LABORAL', addedDuringDay: false, rescheduleId: r!.id });
}

/** Leaves the tray without a new day (for example, another crew already did it); the note stays in the history. */
export async function discardReschedule(db: PlanDb, user: User, input: Extract<PlanningInput, { action: 'discard' }>) {
  await assertPlanner(db, user);
  const updated = await db.query(`UPDATE ops_visit_reschedules SET status='DESCARTADO', resolution_note=$3, resolved_by=$4::uuid, resolved_at=CURRENT_TIMESTAMP, version=version+1
    WHERE id=$1::uuid AND version=$2 AND status='PENDIENTE' RETURNING id`, [input.id, input.version, input.note.trim(), user.id]);
  if (!updated.length) fail('STALE_VERSION');
  await audit(db, user, input.id, 'RESCHEDULE_DISCARDED', { note: input.note });
  return { saved: true };
}

/** Removes a row typed by mistake. Only planned visits; a visit that came from the tray sends the site back to it. */
export async function removeVisit(db: PlanDb, user: User, input: Extract<PlanningInput, { action: 'remove' }>) {
  await assertPlanner(db, user);
  const row = await lockedVisit(db, input.id, input.version);
  if (row.status !== 'PLANIFICADO') fail('ONLY_PLANNED_CAN_BE_REMOVED', 422);
  await db.query(`UPDATE ops_visit_reschedules SET status='PENDIENTE', new_day=NULL, new_visit_id=NULL, resolved_by=NULL, resolved_at=NULL, version=version+1 WHERE new_visit_id=$1::uuid`, [row.id]);
  await db.query('DELETE FROM ops_visits WHERE id=$1::uuid AND version=$2', [row.id, input.version]);
  await audit(db, user, row.id, 'VISIT_REMOVED', { day: row.day, project: row.project, siteCode: row.site_code, taskCode: row.task_code });
  return { removed: true };
}

/** The coordinator touched the visit: the automatic Sytex result no longer applies nor shows, and is never applied again. */
async function overrideAuto(db: PlanDb, user: User, visitId: string) {
  await db.query('UPDATE ops_visit_auto SET overridden_by=$2::uuid, overridden_at=CURRENT_TIMESTAMP WHERE visit_id=$1::uuid AND overridden_at IS NULL', [visitId, user.id]);
}

export const AUTO_NOT_SENT_REASON = 'Formulario sin enviar a revisión a las 18:00';
const IN_REVIEW = /^(en revisi|to review|para revisar|in review|enviad|submitted|sent|aprobad|approved)/i;
const WITH_PENDINGS = /^(aprobad[ao]s?\s+con\s+pendiente|approved with)/i;
/** What Sytex says about a planned visit: done (in review or later), done with pendings, or still open. */
export function sytexOutcome(form: { status: string | null; reviewed: boolean }): 'REALIZADO' | 'CON_PENDIENTES' | null {
  const status = (form.status ?? '').trim();
  if (WITH_PENDINGS.test(status)) return 'CON_PENDIENTES';
  return form.reviewed || IN_REVIEW.test(status) ? 'REALIZADO' : null;
}
/** 18:00 in Argentina (UTC-3, no daylight saving) of the visit day. */
export const reviewDeadline = (day: string) => new Date(day + 'T18:00:00-03:00');

/**
 * Lazy Sytex transitions, run when a day, week, report or tray is read (no cron, no polling). Only visits still
 * planned or in progress, with a Sytex form, never changed automatically before and of an open day. Every write
 * checks the version and the status in the same statement, so concurrent reads apply it once.
 */
export async function applySytexStatus(db: PlanDb, user: User, from: string, to: string, now = new Date()) {
  const open = await db.query<{ id: string; day: string; version: number; task_code: string; project: string }>(`SELECT v.id, ${dayText('v.day')} AS day, v.version, v.task_code, v.project FROM ops_visits v
    WHERE v.day BETWEEN $1::date AND $2::date AND v.status IN ('PLANIFICADO','EN_CURSO') AND v.task_code<>''
      AND NOT EXISTS (SELECT 1 FROM ops_visit_auto a WHERE a.visit_id=v.id) AND NOT EXISTS (SELECT 1 FROM ops_days d WHERE d.day=v.day AND d.project=v.project)`, [from, to]);
  if (!open.length) return 0;
  const forms = await db.query<{ code: string; status: string | null; reviewed: boolean }>(`SELECT codigo AS code, estado AS status, (en_revision_el IS NOT NULL OR enviado_el IS NOT NULL OR aprobado_el IS NOT NULL) AS reviewed FROM preventivos WHERE codigo=ANY($1::text[])
    UNION ALL SELECT codigo, estado, (en_revision_el IS NOT NULL OR enviado_el IS NOT NULL OR aprobado_el IS NOT NULL) FROM correctivos WHERE codigo=ANY($1::text[])`, [[...new Set(open.map(v => v.task_code))]]);
  const byCode = new Map(forms.map(f => [f.code, f]));
  let changed = 0;
  for (const v of open) {
    const form = byCode.get(v.task_code); if (!form) continue;
    const outcome = sytexOutcome(form), formStatus = (form.status ?? '').trim();
    const guard = `UPDATE ops_visits SET status=$3, outcome=$4, updated_by=$5::uuid, updated_at=CURRENT_TIMESTAMP, version=version+1
      WHERE id=$1::uuid AND version=$2 AND status IN ('PLANIFICADO','EN_CURSO') AND NOT EXISTS (SELECT 1 FROM ops_visit_auto x WHERE x.visit_id=ops_visits.id)
        AND NOT EXISTS (SELECT 1 FROM ops_days d WHERE d.day=ops_visits.day AND d.project=ops_visits.project) RETURNING id, project, site_code, day`;
    const event = `ev AS (INSERT INTO ops_events(id,resource_key,action,actor_id,detail) SELECT $7::uuid, id::text, 'VISIT_AUTO_SYTEX', $5::uuid, jsonb_build_object('status',$3::text,'formCode',$8::text,'formStatus',$6::text,'automatic',true) FROM upd)`;
    if (outcome) {
      const done = await db.query(`WITH upd AS (${guard}), au AS (INSERT INTO ops_visit_auto(visit_id,status,form_status,reason) SELECT id,$3,$6,$4 FROM upd), ${event} SELECT id FROM upd`,
        [v.id, Number(v.version), outcome, `Automático (Sytex): ${v.task_code} ${formStatus || 'en revisión'}`, user.id, formStatus, randomUUID(), v.task_code]);
      changed += done.length;
    } else if (now >= reviewDeadline(v.day)) {
      const done = await db.query(`WITH upd AS (${guard}), au AS (INSERT INTO ops_visit_auto(visit_id,status,form_status,reason) SELECT id,$3,$6,$4 FROM upd), ${event},
        rs AS (INSERT INTO ops_visit_reschedules(id,visit_id,zone,sub_zone,project,site_code,original_day,reason,created_by)
          SELECT $9::uuid, upd.id, COALESCE(NULLIF(p.zone,''),$10), COALESCE(p.sub_zone,''), upd.project, upd.site_code, upd.day, $4, $5::uuid FROM upd LEFT JOIN ops_visit_plans p ON p.visit_id=upd.id) SELECT id FROM upd`,
        [v.id, Number(v.version), 'CANCELADO', AUTO_NOT_SENT_REASON, user.id, formStatus, randomUUID(), v.task_code, randomUUID(), zoneOf(v.project)]);
      changed += done.length;
    }
  }
  return changed;
}

export async function applyPlanning(db: PlanDb, user: User, input: PlanningInput) {
  switch (input.action) {
    case 'plan': return planVisit(db, user, input);
    case 'update': return updatePlannedVisit(db, user, input);
    case 'notDone': return markNotDone(db, user, input);
    case 'reschedule': return rescheduleVisit(db, user, input);
    case 'discard': return discardReschedule(db, user, input);
    case 'remove': return removeVisit(db, user, input);
  }
}
