/** Day-by-day passive on-call calendar: which crew covers each zone/sub-zone and day, and the month count per technician.
 * Pure: shared by the screens, the API and the monthly Excel. No server or database imports. */
import type { GuardCrew } from '@/contracts/guard-crew';
import type { GuardOverview } from '@/contracts/operations';
import { addDays, daysBetween, dayKind, guardDailyCoverage, monthRange, normalizeName, type GuardPeriodRow, type OffHoursRow } from './guard-domain';
import { operationalDateKey, operationalDateTimeToInput } from './operational-timezone';

/** One zone/sub-zone and operational day (08:00 to 08:00 of the next day). */
export type GuardDay = {
  zone: string; subZone: string; day: string; crew: string; technicians: string[];
  /** The technicians listed covered instead of the planned crew (`replaced`). */
  relief: boolean; replaced: string[]; note: string;
  version: number; updatedAt: string; updatedBy: string;
};
export type GuardCrewChoice = { crew: string; technicians: string[] };
export type GuardRecentCrew = GuardCrewChoice & { zone: string; subZone: string; lastDay: string };
export type GuardDayHistory = { action: string; at: string; by: string; before: GuardCrewChoice | null; after: GuardCrewChoice | null; relief: boolean; note: string };
export type GuardCalendarOverview = GuardOverview & {
  days?: GuardDay[]; recentCrews?: GuardRecentCrew[]; guardZones?: string[]; canEditDays?: boolean; dayStorageReady?: boolean;
};

export type DayGroup = 'HABIL' | 'FINDE' | 'FERIADO';
export const dayGroupLabel: Record<DayGroup, string> = { HABIL: 'Hábil', FINDE: 'Sábado o domingo', FERIADO: 'Feriado' };
/** A holiday outranks the weekday, so a Saturday holiday counts as feriado and only once. */
export const dayGroup = (day: string, holidays: ReadonlySet<string>): DayGroup => {
  const kind = dayKind(day, holidays);
  return kind === 'HABIL' ? 'HABIL' : kind === 'FERIADO' ? 'FERIADO' : 'FINDE';
};

export const weekdayOf = (day: string) => new Date(day + 'T00:00:00Z').getUTCDay();
export const weekdayLabels = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
/** Default rotation: NON (NOA) changes crew on Wednesdays; every other zone on Fridays. Always editable. */
export const rotationWeekday = (zone: string) => ['NON', 'NOA'].includes(zone.trim().toUpperCase()) ? 3 : 5;
/** Next rotation day strictly after `day`. */
export const nextRotationDay = (day: string, weekday: number) => { let d = addDays(day, 1); while (weekdayOf(d) !== weekday) d = addDays(d, 1); return d; };
/** First rotation day on or after `day`: the natural start for the next guard. */
export const rotationStartOnOrAfter = (day: string, weekday: number) => weekdayOf(day) === weekday ? day : nextRotationDay(day, weekday);
/** Last day covered by a guard that starts on `from`: the day before the next rotation. */
export const rotationEnd = (from: string, weekday: number) => addDays(nextRotationDay(from, weekday), -1);
/** Splits from..to (both included) at every rotation weekday. */
export function rotationBlocks(from: string, to: string, weekday: number) {
  const blocks: { from: string; to: string }[] = [];
  let start = from;
  for (const day of daysBetween(addDays(from, 1), to)) if (weekdayOf(day) === weekday) { blocks.push({ from: start, to: addDays(day, -1) }); start = day; }
  if (from <= to) blocks.push({ from: start, to });
  return blocks;
}
/** One crew per rotation block, cycling through `crews` in order. */
export function rotationPlan(from: string, to: string, crews: GuardCrewChoice[], weekday: number) {
  if (!crews.length) return [];
  return rotationBlocks(from, to, weekday).flatMap((block, index) => daysBetween(block.from, block.to).map(day => ({ day, ...crews[index % crews.length] })));
}

export const crewLabel = (crew: { crew?: string; technicians: string[] }) => crew.crew?.trim() || crew.technicians.join(' + ');
export const crewKey = (crew: { technicians: string[] }) => crew.technicians.map(normalizeName).sort().join('+');
export const placeKey = (zone: string, subZone = '') => zone.trim().toUpperCase() + '|' + normalizeName(subZone);
export const placeLabel = (zone: string, subZone = '') => subZone.trim() ? zone + ' · ' + subZone.trim() : zone;
/** Operational guard day for an instant: before 08:00 the previous day's guard is still on duty. */
export function guardDayAt(at: Date | number) {
  const date = new Date(at), day = operationalDateKey(date);
  return operationalDateTimeToInput(date).slice(11) < '08:00' ? addDays(day, -1) : day;
}

export type PlaceDay = { day: string; technicians: string[]; crew: string; relief: boolean; replaced: string[]; note: string; source: 'CALENDARIO' | 'CUADRILLA'; row?: GuardDay };
const crewRows = (crews: GuardCrew[]): GuardPeriodRow[] => crews.filter(c => !c.cancelled).flatMap(c => c.segments.flatMap(s => s.technicians.map(technician => ({
  technician, crewId: c.id, from: operationalDateKey(s.startAt), to: operationalDateKey(s.endAt), startAt: s.startAt, endAt: s.endAt,
}))));

/** What the calendar of one zone/sub-zone shows each day: the day assignment, or else the crews loaded by period. */
export function placeCalendar(days: GuardDay[], crews: GuardCrew[], zone: string, subZone: string, month: string) {
  const key = placeKey(zone, subZone), result = new Map<string, PlaceDay>();
  const inPlace = crews.filter(c => placeKey(c.zone, c.subZone) === key);
  for (const row of guardDailyCoverage(crewRows(inPlace), month)) {
    if (row.days <= 0) continue;
    const entry = result.get(row.day) ?? { day: row.day, technicians: [], crew: '', relief: false, replaced: [], note: '', source: 'CUADRILLA' as const };
    if (!entry.technicians.some(t => normalizeName(t) === normalizeName(row.technician))) entry.technicians.push(row.technician);
    result.set(row.day, entry);
  }
  const { from, to } = monthRange(month);
  for (const row of days) if (placeKey(row.zone, row.subZone) === key && row.day >= from && row.day <= to) {
    result.set(row.day, { day: row.day, technicians: row.technicians, crew: row.crew, relief: row.relief, replaced: row.replaced, note: row.note, source: 'CALENDARIO', row });
  }
  return result;
}

export type CoverageEntry = { technician: string; day: string; days: number; place: string; crew: string; relief: boolean; source: 'CALENDARIO' | 'CUADRILLA' | 'ANTERIOR' };
/** Every technician-day of the month. Day assignments replace the crews of the same zone/sub-zone and day;
 * old records without zone stay as they were. Crew handovers keep the elapsed fraction of the day. */
export function guardCoverage(input: { days: GuardDay[]; crews: GuardCrew[]; periods: GuardPeriodRow[]; month: string }): CoverageEntry[] {
  const { from, to } = monthRange(input.month), entries: CoverageEntry[] = [];
  const assigned = new Set<string>();
  for (const row of input.days) {
    if (row.day < from || row.day > to) continue;
    assigned.add(placeKey(row.zone, row.subZone) + '|' + row.day);
    for (const technician of row.technicians) entries.push({ technician, day: row.day, days: 1, place: placeLabel(row.zone, row.subZone), crew: crewLabel(row), relief: row.relief, source: 'CALENDARIO' });
  }
  const crewById = new Map(input.crews.map(c => [c.id, c]));
  for (const row of guardDailyCoverage(crewRows(input.crews), input.month)) {
    const crews = row.periodKeys.map(id => crewById.get(id)).filter((c): c is GuardCrew => !!c && !assigned.has(placeKey(c.zone, c.subZone) + '|' + row.day));
    if (!crews.length || row.days <= 0) continue;
    entries.push({ technician: row.technician, day: row.day, days: row.days, place: placeLabel(crews[0].zone, crews[0].subZone), crew: '', relief: false, source: 'CUADRILLA' });
  }
  for (const row of guardDailyCoverage(input.periods.filter(p => !p.crewId), input.month)) if (row.days > 0) {
    entries.push({ technician: row.technician, day: row.day, days: row.days, place: '', crew: '', relief: false, source: 'ANTERIOR' });
  }
  return entries.sort((a, b) => a.day.localeCompare(b.day) || a.technician.localeCompare(b.technician, 'es'));
}

export type TechnicianDate = { day: string; group: DayGroup; days: number; places: string[]; crews: string[]; relief: boolean };
export type TechnicianMonth = { technician: string; habiles: number; findes: number; feriados: number; total: number; dates: TechnicianDate[]; tasks: number; hours: number };
const round = (n: number) => Math.round(n * 10000) / 10000;
/** Per technician: guard days split into hábiles / sábados y domingos / feriados, with the exact dates. Each technician counts a day once,
 * even if the crew had two members (both count) or the technician appears in two places. */
export function technicianMonthReport(entries: CoverageEntry[], holidays: string[], offHours: OffHoursRow[] = []): TechnicianMonth[] {
  const holidaySet = new Set(holidays), people = new Map<string, { technician: string; byDay: Map<string, CoverageEntry[]>; tasks: number; hours: number }>();
  const person = (name: string) => {
    const key = normalizeName(name);
    if (!people.has(key)) people.set(key, { technician: name.trim(), byDay: new Map(), tasks: 0, hours: 0 });
    return people.get(key)!;
  };
  for (const entry of entries) { const p = person(entry.technician), list = p.byDay.get(entry.day) ?? []; list.push(entry); p.byDay.set(entry.day, list); }
  for (const visit of offHours) for (const name of new Map(visit.technicians.map(n => [normalizeName(n), n])).values()) { const p = person(name); p.tasks++; p.hours += visit.hours ?? 0; }
  return [...people.values()].map(p => {
    const dates = [...p.byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]): TechnicianDate => ({
      day, group: dayGroup(day, holidaySet),
      days: list.some(e => e.source === 'CALENDARIO') ? 1 : round(Math.min(1, list.reduce((sum, e) => sum + e.days, 0))),
      places: [...new Set(list.map(e => e.place).filter(Boolean))], crews: [...new Set(list.map(e => e.crew).filter(Boolean))], relief: list.some(e => e.relief),
    }));
    const sum = (group: DayGroup) => round(dates.filter(d => d.group === group).reduce((total, d) => total + d.days, 0));
    const habiles = sum('HABIL'), findes = sum('FINDE'), feriados = sum('FERIADO');
    return { technician: p.technician, habiles, findes, feriados, total: round(habiles + findes + feriados), dates, tasks: p.tasks, hours: Math.round(p.hours * 100) / 100 };
  }).sort((a, b) => a.technician.localeCompare(b.technician, 'es'));
}

/** Same technician on duty in two places the same day: allowed (a loan), but worth a warning. */
export function technicianConflicts(days: GuardDay[]) {
  const seen = new Map<string, { technician: string; day: string; places: Set<string> }>();
  for (const row of days) for (const technician of row.technicians) {
    const key = normalizeName(technician) + '|' + row.day, item = seen.get(key) ?? { technician, day: row.day, places: new Set<string>() };
    item.places.add(placeLabel(row.zone, row.subZone)); seen.set(key, item);
  }
  return [...seen.values()].filter(i => i.places.size > 1).map(i => ({ technician: i.technician, day: i.day, places: [...i.places] }));
}
