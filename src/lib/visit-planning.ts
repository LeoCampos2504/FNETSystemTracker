import { z } from 'zod';
import type { VisitShift, VisitStatus } from '@/contracts/operations';

/**
 * Daily planning of the coordinators (replaces their Excel sheet): sites per day, zone and sub-zone,
 * what was done, what was not and the tray of sites waiting for a new day.
 * Pure helpers shared by the screen and the server, so the rules can be tested without a database.
 */
export const RESCHEDULE_STATUSES = ['PENDIENTE', 'REPROGRAMADO', 'DESCARTADO'] as const;
export type RescheduleStatus = typeof RESCHEDULE_STATUSES[number];
export const rescheduleLabels: Record<RescheduleStatus, string> = { PENDIENTE: 'Por reprogramar', REPROGRAMADO: 'Reprogramado', DESCARTADO: 'Descartado' };
export const visitTypeLabels: Record<string, string> = { PREVENTIVO: 'Preventivo', CORRECTIVO: 'Correctivo', OTRO: 'Otro' };
export const planStatusLabels: Record<VisitStatus, string> = { PLANIFICADO: 'Planificado', EN_CURSO: 'En curso', REALIZADO: 'Realizado', CON_PENDIENTES: 'Realizado con pendientes', CANCELADO: 'No realizado' };
export const DONE_STATUSES: VisitStatus[] = ['REALIZADO', 'CON_PENDIENTES'];
export const OPEN_STATUSES: VisitStatus[] = ['PLANIFICADO', 'EN_CURSO'];

export type PlannedVisit = {
  id: string; day: string; zone: string; subZone: string; project: string; siteCode: string; siteName: string;
  taskType: string; taskCode: string; formLink: string | null; technicians: string[]; status: VisitStatus; outcome: string;
  shift: VisitShift; version: number; addedDuringDay: boolean; closed: boolean; createdAt: string;
  /** Set when the visit was marked "No realizado": its place in the tray. */
  reschedule: { id: string; status: RescheduleStatus; reason: string; newDay: string | null; version: number } | null;
  /** Set when the visit comes from the tray: the day it was originally planned and why it was not done. */
  rescheduledFrom: { id: string; originalDay: string; reason: string } | null;
  /** Result applied automatically from the Sytex form, until the coordinator changes it. */
  auto?: { status: VisitStatus; formStatus: string; at: string } | null;
};
export type RescheduleItem = {
  id: string; visitId: string; zone: string; subZone: string; project: string; siteCode: string; siteName: string; taskType: string; taskCode: string;
  formLink: string | null; technicians: string[]; originalDay: string; reason: string; status: RescheduleStatus; newDay: string | null; note: string;
  version: number; createdAt: string; createdBy: string; resolvedAt: string | null; resolvedBy: string | null;
  /** Sent to the tray by Sytex (form not in review at 18:00), not by a coordinator. */
  auto?: boolean;
};
export type SiteForm = { code: string; type: string; project: string; zone: string; subZone: string; description: string; technicians: string[]; status: string; planDate: string | null; formLink: string | null };
export type SiteLookup = {
  siteCode: string; siteName: string; zone: string; subZone: string; forms: SiteForm[];
  pendingReschedules: RescheduleItem[]; previous: { day: string; zone: string; status: VisitStatus; outcome: string; taskCode: string }[];
};
export type PlanningZone = { zone: string; subZones: string[]; projects: string[] };
export type ZoneSummary = { zone: string; planned: number; added: number; done: number; notDone: number; rescheduled: number; waiting: number; open: number };
export type PlanningReport = { from: string; to: string; zone: string; visits: PlannedVisit[]; reschedules: RescheduleItem[]; summary: ZoneSummary[]; byDay: (ZoneSummary & { day: string })[] };

const text = (max: number) => z.string().trim().max(max).refine(v => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v), 'Texto inválido');
export const planDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v);
const technicians = z.array(text(120).min(1)).max(20);
const status = z.enum(['PLANIFICADO', 'EN_CURSO', 'REALIZADO', 'CON_PENDIENTES', 'CANCELADO']);
const reason = text(1000).min(3);
export const planningInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('plan'), requestKey: z.string().uuid(), day: planDaySchema, zone: text(40).min(1), subZone: text(100).default(''),
    siteCode: text(40).min(2), siteName: text(200).default(''), taskType: z.enum(['PREVENTIVO', 'CORRECTIVO', 'OTRO']), taskCode: text(60).default(''),
    project: text(200).default(''), technicians: technicians.default([]), shift: z.enum(['LABORAL', 'FUERA_DE_HORARIO']).default('LABORAL'),
    addedDuringDay: z.boolean().default(false), rescheduleId: z.string().uuid().nullable().default(null),
  }).strict(),
  z.object({ action: z.literal('update'), id: z.string().uuid(), version: z.number().int().nonnegative(), status, outcome: text(4000).default(''), technicians: technicians.optional(), subZone: text(100).optional() }).strict(),
  z.object({ action: z.literal('notDone'), id: z.string().uuid(), version: z.number().int().nonnegative(), reason }).strict(),
  z.object({ action: z.literal('reschedule'), id: z.string().uuid(), version: z.number().int().nonnegative(), day: planDaySchema, requestKey: z.string().uuid(), technicians: technicians.optional() }).strict(),
  z.object({ action: z.literal('discard'), id: z.string().uuid(), version: z.number().int().nonnegative(), note: reason }).strict(),
  z.object({ action: z.literal('remove'), id: z.string().uuid(), version: z.number().int().nonnegative() }).strict(),
]);
export type PlanningInput = z.infer<typeof planningInputSchema>;

/** "NON - MPC Mantenimiento Preventivo Civil O&M" → NON; a bare zone stays as it is. */
export const zoneOf = (project: string) => { const cut = project.indexOf(' - '); return (cut > 0 ? project.slice(0, cut) : project).trim().toUpperCase(); };
export const typeOfProject = (project: string) => { const rest = project.slice(project.indexOf(' - ') + 3); return /\bMPC\b|preventiv/i.test(rest) ? 'PREVENTIVO' : /\bMCC|correctiv/i.test(rest) ? 'CORRECTIVO' : 'OTRO'; };
/** Sytex pads the site number differently (ST00078 = ST078 = ST78): every spelling worth asking the database for. */
export function siteCodeCandidates(value: string) {
  const code = value.trim().toUpperCase().replace(/\s+/g, '');
  const m = /^([A-Z]+)0*(\d+)$/.exec(code);
  if (!m) return code ? [code] : [];
  return [...new Set([code, ...[1, 2, 3, 4, 5, 6].filter(n => n >= m[2].length).map(n => m[1] + m[2].padStart(n, '0'))])];
}
/** Monday to Sunday of the week that contains the day. */
export function weekOf(day: string) {
  const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  const from = d.toISOString().slice(0, 10); d.setUTCDate(d.getUTCDate() + 6);
  return { from, to: d.toISOString().slice(0, 10) };
}
export const shiftDay = (day: string, delta: number) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + delta); return d.toISOString().slice(0, 10); };
export const argentinaToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
/** "martes 09/12/2026". */
export const dayLabel = (day: string) => WEEKDAYS[new Date(day + 'T12:00:00Z').getUTCDay()] + ' ' + day.split('-').reverse().join('/');
export const shortDay = (day: string) => day.slice(8, 10) + '/' + day.slice(5, 7);

/** A visit planned the day before counts as planned; one added during the day (a corrective that came up) counts apart. */
export function summarize(visits: PlannedVisit[], zone = ''): ZoneSummary {
  const s: ZoneSummary = { zone, planned: 0, added: 0, done: 0, notDone: 0, rescheduled: 0, waiting: 0, open: 0 };
  for (const v of visits) {
    if (v.addedDuringDay) s.added++; else s.planned++;
    if (DONE_STATUSES.includes(v.status)) s.done++;
    else if (v.status === 'CANCELADO') { s.notDone++; if (v.reschedule?.status === 'REPROGRAMADO') s.rescheduled++; if (v.reschedule?.status === 'PENDIENTE') s.waiting++; }
    else s.open++;
  }
  return s;
}
export function summaryByZone(visits: PlannedVisit[]) {
  const zones = [...new Set(visits.map(v => v.zone))].sort((a, b) => a.localeCompare(b, 'es'));
  return zones.map(z => summarize(visits.filter(v => v.zone === z), z));
}

export type CrewGroup = { technicians: string[]; visits: PlannedVisit[] };
export type SubZoneGroup = { subZone: string; crews: CrewGroup[] };
export type ZoneGroup = { zone: string; subZones: SubZoneGroup[]; summary: ZoneSummary };
const crewKey = (t: string[]) => t.map(x => x.toLocaleLowerCase('es')).sort().join('|');
/** Zone → sub-zone → crew, in the order the coordinator typed them. */
export function groupBoard(visits: PlannedVisit[]): ZoneGroup[] {
  const sorted = [...visits].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.siteCode.localeCompare(b.siteCode));
  return summaryByZone(sorted).map(summary => {
    const inZone = sorted.filter(v => v.zone === summary.zone);
    const subZones = [...new Set(inZone.map(v => v.subZone))].sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b, 'es'));
    return {
      zone: summary.zone, summary, subZones: subZones.map(subZone => {
        const crews = new Map<string, CrewGroup>();
        for (const v of inZone.filter(x => x.subZone === subZone)) { const k = crewKey(v.technicians); if (!crews.has(k)) crews.set(k, { technicians: v.technicians, visits: [] }); crews.get(k)!.visits.push(v); }
        return { subZone, crews: [...crews.values()] };
      }),
    };
  });
}

/** The text the coordinator sends to the boss: one block per zone, sites grouped by sub-zone and crew. */
export function projectionText(day: string, visits: PlannedVisit[]) {
  const groups = groupBoard(visits);
  if (!groups.length) return `Proyección ${dayLabel(day)}\nSin sitios programados.`;
  return groups.map(g => {
    const lines = [`Proyección ${dayLabel(day)} · ${g.zone}`, `${g.summary.planned + g.summary.added} sitios (${g.summary.planned} planificados${g.summary.added ? `, ${g.summary.added} agregados en el día` : ''})`];
    for (const sub of g.subZones) {
      lines.push('', `▸ ${sub.subZone || 'Sin subzona'}`);
      for (const crew of sub.crews) {
        lines.push(`  Cuadrilla: ${crew.technicians.length ? crew.technicians.join(' / ') : 'sin asignar'}`);
        for (const v of crew.visits) lines.push(`   • ${v.siteCode}${v.siteName ? ' ' + v.siteName : ''} — ${visitTypeLabels[v.taskType] ?? v.taskType}${v.taskCode ? ' ' + v.taskCode : ''}${v.status !== 'PLANIFICADO' ? ' (' + planStatusLabels[v.status] + ')' : ''}${v.rescheduledFrom ? ' [reprogramado del ' + shortDay(v.rescheduledFrom.originalDay) + ']' : ''}`);
      }
    }
    return lines.join('\n');
  }).join('\n\n');
}

/** Planned, done, not done, reprogrammed, waiting and added sites per day and zone, plus the total row. */
export function reportSummary(visits: PlannedVisit[]) {
  const days = [...new Set(visits.map(v => v.day))].sort();
  const byDay = days.flatMap(day => summaryByZone(visits.filter(v => v.day === day)).map(s => ({ ...s, day })));
  const summary = summaryByZone(visits);
  return { byDay, summary: [...summary, summarize(visits, 'TOTAL')] };
}
