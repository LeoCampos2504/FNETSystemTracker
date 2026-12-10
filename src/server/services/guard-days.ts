import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { zoneCode } from '@/lib/filters';
import { addDays, daysBetween, normalizeName } from '@/lib/guard-domain';
import { rotationPlan, type GuardCrewChoice, type GuardDay, type GuardDayHistory, type GuardRecentCrew } from '@/lib/guard-calendar';
import { projectKey } from '@/server/operations-domain';
import { getPrismaClient } from '@/server/prisma';
import { fail, type OperationsActor } from './operations';

type Db = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;
type DayRow = { zone: string; sub_zone: string; day: Date; crew: string; technicians: string[]; relief: boolean; replaced: string[]; note: string; version: number; updated_at: Date; updated_by_name: string | null };
export type ProgramInput = { zone: string; subZone?: string; from: string; to: string; crews: GuardCrewChoice[]; weekday: number };
export type DayInput = { zone: string; subZone?: string; day: string; crew?: string; technicians: string[]; relief?: boolean; replaced?: string[]; note?: string; version?: number };
export type PlaceInput = { zone: string; subZone?: string; day: string };
export type ClearInput = { zone: string; subZone?: string; from: string; to: string };

const DAY_LOCK = 680250134142;
const MAX_PROGRAM_DAYS = 92;
const DIRECTORY_TTL = 10 * 60 * 1000;
const iso = (value: Date) => value.toISOString().slice(0, 10);
const clean = (value: string | undefined, max: number) => (value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
export const guardDayKey = (zone: string, subZone: string, day: string) => 'guard-day:' + zone + '|' + subZone + '|' + day;

/** All coordination accounts (Admin and every coordinator) edit the guards of every zone. CTIC only reads; technicians never reach operations. */
export const canEditGuardDays = (actor: OperationsActor) => !actor.ctic && (actor.user.role === 'ADMIN' || actor.user.role === 'COORDINATOR');

let directory: { at: number; zones: string[]; technicians: string[] } | null = null;
export const resetGuardDirectory = () => { directory = null; };
/** Zones and technician names for guards, computed by the database (DISTINCT) instead of loading every task. Cached for 10 minutes. */
export async function guardDirectory(): Promise<{ zones: string[]; technicians: string[] }> {
  if (directory && Date.now() - directory.at < DIRECTORY_TTL) return directory;
  const db = getPrismaClient();
  const [projects, names] = await Promise.all([
    db.$queryRaw<{ project: string }[]>`SELECT proyecto AS project FROM preventivos WHERE proyecto IS NOT NULL UNION SELECT proyecto FROM correctivos WHERE proyecto IS NOT NULL`,
    db.$queryRaw<{ name: string }[]>`SELECT name FROM (
      SELECT asignado_a AS name FROM preventivos UNION SELECT usuario_colaborador FROM preventivos
      UNION SELECT asignado_a FROM correctivos UNION SELECT usuario_colaborador FROM correctivos
      UNION SELECT jsonb_array_elements_text(technicians) FROM sytex_supply_form_contexts WHERE jsonb_typeof(technicians) = 'array'
    ) t WHERE name IS NOT NULL AND trim(name) <> ''`,
  ]);
  const zones = [...new Set(projects.map(p => zoneCode(projectKey(p.project))).filter(Boolean))].sort();
  const byKey = new Map<string, string>();
  for (const { name } of names) { const value = clean(name, 200), key = normalizeName(value); if (key && !byKey.has(key)) byKey.set(key, value); }
  directory = { at: Date.now(), zones, technicians: [...byKey.values()].sort((a, b) => a.localeCompare(b, 'es')) };
  return directory;
}

export async function guardDaysReady(db: Db = getPrismaClient()) {
  const [row] = await db.$queryRaw<{ ready: boolean }[]>`SELECT to_regclass('public.ops_guard_days') IS NOT NULL AS ready`;
  return row?.ready === true;
}
const mapDay = (r: DayRow): GuardDay => ({ zone: r.zone, subZone: r.sub_zone, day: iso(r.day), crew: r.crew, technicians: r.technicians, relief: r.relief, replaced: r.replaced, note: r.note, version: r.version, updatedAt: r.updated_at.toISOString(), updatedBy: r.updated_by_name ?? '' });
/** Only the requested days, by the day index. */
export async function readGuardDays(from: string, to: string, db: Db = getPrismaClient()) {
  const rows = await db.$queryRaw<DayRow[]>`SELECT d.zone,d.sub_zone,d.day,d.crew,d.technicians,d.relief,d.replaced,d.note,d.version,d.updated_at,u.name AS updated_by_name
    FROM ops_guard_days d LEFT JOIN app_users u ON u.id=d.updated_by WHERE d.day BETWEEN ${from}::date AND ${to}::date ORDER BY d.zone,d.sub_zone,d.day`;
  return rows.map(mapDay);
}
/** Crews used in the last four months, newest first, to pick them again with one click. */
export async function readRecentCrews(to: string, db: Db = getPrismaClient()): Promise<GuardRecentCrew[]> {
  const rows = await db.$queryRaw<{ zone: string; sub_zone: string; crew: string; technicians: string[]; last_day: Date }[]>`SELECT zone,sub_zone,crew,technicians,max(day) AS last_day
    FROM ops_guard_days WHERE day BETWEEN ${addDays(to, -120)}::date AND ${addDays(to, 62)}::date AND NOT relief GROUP BY zone,sub_zone,crew,technicians ORDER BY last_day DESC LIMIT 300`;
  const seen = new Set<string>();
  return rows.flatMap(r => {
    const key = r.zone + '|' + normalizeName(r.sub_zone) + '|' + normalizeName(r.crew) + '|' + r.technicians.map(normalizeName).sort().join('+');
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ zone: r.zone, subZone: r.sub_zone, crew: r.crew, technicians: r.technicians, lastDay: iso(r.last_day) }];
  });
}

function known(technicians: string[], names: string[]) {
  const result: string[] = [];
  for (const name of names) {
    const match = technicians.find(t => normalizeName(t) === normalizeName(name));
    if (!match) fail('GUARD_TECHNICIAN_UNKNOWN', 422);
    if (result.some(t => normalizeName(t) === normalizeName(match))) fail('DUPLICATE_TECHNICIANS', 422);
    result.push(match);
  }
  if (!result.length || result.length > 4) fail('GUARD_CREW_INVALID', 422);
  return result;
}
function crewChoice(technicians: string[], choice: { crew?: string; technicians: string[] }): GuardCrewChoice {
  return { crew: clean(choice.crew, 100), technicians: known(technicians, choice.technicians) };
}
async function place(db: Db, zones: string[], zone: string, subZone?: string) {
  const code = clean(zone, 100).toUpperCase();
  if (!zones.includes(code)) fail('GUARD_ZONE_UNKNOWN', 422);
  const sub = clean(subZone, 100);
  // Keep one spelling per sub-zone: "salta" reuses an existing "Salta".
  const existing = await db.$queryRaw<{ sub_zone: string }[]>`SELECT DISTINCT sub_zone FROM ops_guard_days WHERE zone=${code}`;
  return { zone: code, subZone: existing.find(r => normalizeName(r.sub_zone) === normalizeName(sub))?.sub_zone ?? sub };
}
async function begin<T>(actor: OperationsActor, work: (tx: Db, dir: { zones: string[]; technicians: string[] }) => Promise<T>) {
  if (!canEditGuardDays(actor)) fail('FORBIDDEN', 403);
  const dir = await guardDirectory();
  return getPrismaClient().$transaction(async (tx: Db) => {
    if (!await guardDaysReady(tx)) fail('GUARD_STORAGE_PENDING', 503);
    await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(${DAY_LOCK}::bigint)) AS guard_day_lock`;
    return work(tx, dir);
  });
}
const snapshot = (r?: { crew: string; technicians: string[]; relief?: boolean; replaced?: string[]; note?: string } | null) => r ? { crew: r.crew, technicians: r.technicians, relief: !!r.relief, replaced: r.replaced ?? [], note: r.note ?? '' } : null;
async function events(tx: Db, actor: OperationsActor, action: string, items: { key: string; detail: unknown }[]) {
  if (!items.length) return;
  const payload = JSON.stringify(items.map(i => ({ id: randomUUID(), key: i.key, detail: i.detail })));
  await tx.$executeRaw`INSERT INTO ops_events(id,resource_key,action,actor_id,detail) SELECT (x->>'id')::uuid,x->>'key',${action},${actor.user.id}::uuid,x->'detail' FROM jsonb_array_elements(${payload}::jsonb) x`;
}
const readPlace = (tx: Db, zone: string, subZone: string, from: string, to: string) => tx.$queryRaw<DayRow[]>`SELECT zone,sub_zone,day,crew,technicians,relief,replaced,note,version,updated_at,NULL AS updated_by_name
  FROM ops_guard_days WHERE zone=${zone} AND sub_zone=${subZone} AND day BETWEEN ${from}::date AND ${to}::date FOR UPDATE`;

/** Programs a crew (or a rotation of crews) for every day of from..to, both included. Days already loaded there are overwritten and audited. */
export async function programGuardDays(actor: OperationsActor, input: ProgramInput) {
  const days = daysBetween(input.from, input.to);
  if (!days.length || days.length > MAX_PROGRAM_DAYS) fail('GUARD_PERIOD_INVALID', 422);
  if (!input.crews.length || input.crews.length > 8 || input.weekday < 0 || input.weekday > 6) fail('GUARD_CREW_INVALID', 422);
  return begin(actor, async (tx, dir) => {
    const where = await place(tx, dir.zones, input.zone, input.subZone);
    const crews = input.crews.map(c => crewChoice(dir.technicians, c));
    const plan = rotationPlan(input.from, input.to, crews, input.weekday);
    const before = new Map((await readPlace(tx, where.zone, where.subZone, input.from, input.to)).map(r => [iso(r.day), r]));
    await tx.$executeRaw`INSERT INTO ops_guard_days(zone,sub_zone,day,crew,technicians,relief,replaced,note,updated_by)
      SELECT ${where.zone},${where.subZone},(x->>'day')::date,x->>'crew',x->'technicians',FALSE,'[]'::jsonb,'',${actor.user.id}::uuid FROM jsonb_array_elements(${JSON.stringify(plan)}::jsonb) x
      ON CONFLICT (zone,sub_zone,day) DO UPDATE SET crew=EXCLUDED.crew,technicians=EXCLUDED.technicians,relief=FALSE,replaced='[]'::jsonb,note='',version=ops_guard_days.version+1,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP`;
    await events(tx, actor, 'GUARD_DAY_PROGRAMMED', plan.map(p => ({ key: guardDayKey(where.zone, where.subZone, p.day), detail: { before: snapshot(before.get(p.day)), after: snapshot(p), from: input.from, to: input.to } })));
    return { saved: true, days: plan.length, overwritten: before.size, zone: where.zone, subZone: where.subZone };
  });
}

/** One day: change crew, or record a relief (who actually covered) with a note. */
export async function setGuardDay(actor: OperationsActor, input: DayInput) {
  return begin(actor, async (tx, dir) => {
    const where = await place(tx, dir.zones, input.zone, input.subZone);
    const choice = crewChoice(dir.technicians, input), [before] = await readPlace(tx, where.zone, where.subZone, input.day, input.day);
    if (input.version !== undefined && before && before.version !== input.version) fail('STALE_VERSION');
    const relief = !!input.relief, note = clean(input.note, 500);
    const replaced = !relief ? [] : (input.replaced?.length ? input.replaced : before ? (before.relief ? before.replaced : before.technicians) : []).map(n => clean(n, 200)).filter(Boolean).slice(0, 4);
    await tx.$executeRaw`INSERT INTO ops_guard_days(zone,sub_zone,day,crew,technicians,relief,replaced,note,updated_by)
      VALUES (${where.zone},${where.subZone},${input.day}::date,${choice.crew},${JSON.stringify(choice.technicians)}::jsonb,${relief},${JSON.stringify(replaced)}::jsonb,${note},${actor.user.id}::uuid)
      ON CONFLICT (zone,sub_zone,day) DO UPDATE SET crew=EXCLUDED.crew,technicians=EXCLUDED.technicians,relief=EXCLUDED.relief,replaced=EXCLUDED.replaced,note=EXCLUDED.note,version=ops_guard_days.version+1,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP`;
    await events(tx, actor, 'GUARD_DAY_SET', [{ key: guardDayKey(where.zone, where.subZone, input.day), detail: { before: snapshot(before), after: snapshot({ ...choice, relief, replaced, note }) } }]);
    return { saved: true };
  });
}

/** Removes the guard of the days from..to in one place. History stays in the audit. */
export async function clearGuardDays(actor: OperationsActor, input: ClearInput) {
  const days = daysBetween(input.from, input.to);
  if (!days.length || days.length > MAX_PROGRAM_DAYS) fail('GUARD_PERIOD_INVALID', 422);
  return begin(actor, async (tx, dir) => {
    const where = await place(tx, dir.zones, input.zone, input.subZone);
    const before = await readPlace(tx, where.zone, where.subZone, input.from, input.to);
    if (!before.length) fail('NOT_FOUND', 404);
    await tx.$executeRaw`DELETE FROM ops_guard_days WHERE zone=${where.zone} AND sub_zone=${where.subZone} AND day BETWEEN ${input.from}::date AND ${input.to}::date`;
    await events(tx, actor, 'GUARD_DAY_CLEARED', before.map(r => ({ key: guardDayKey(where.zone, where.subZone, iso(r.day)), detail: { before: snapshot(r), after: null } })));
    return { removed: before.length };
  });
}

/** Who changed one day and how, newest first. Read-only accounts see it too. */
export async function guardDayHistory(input: PlaceInput): Promise<GuardDayHistory[]> {
  const zone = clean(input.zone, 100).toUpperCase(), subZone = clean(input.subZone, 100);
  const rows = await getPrismaClient().$queryRaw<{ action: string; detail: { before: ReturnType<typeof snapshot>; after: ReturnType<typeof snapshot> }; created_at: Date; name: string | null }[]>`SELECT e.action,e.detail,e.created_at,u.name
    FROM ops_events e LEFT JOIN app_users u ON u.id=e.actor_id WHERE e.resource_key=${guardDayKey(zone, subZone, input.day)} ORDER BY e.created_at DESC LIMIT 50`;
  return rows.map(r => ({ action: r.action, at: r.created_at.toISOString(), by: r.name ?? '', before: r.detail?.before ? { crew: r.detail.before.crew, technicians: r.detail.before.technicians } : null,
    after: r.detail?.after ? { crew: r.detail.after.crew, technicians: r.detail.after.technicians } : null, relief: !!r.detail?.after?.relief, note: r.detail?.after?.note ?? '' }));
}
