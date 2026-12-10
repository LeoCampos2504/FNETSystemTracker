/**
 * "Tareas" screen: which date a Sytex task counts on, and the filters the server applies before paging.
 * Pure helpers shared by the server endpoint and the screen, so the rules can be tested without a database.
 */
import { TaskStatus } from "@/contracts";
import { placeMatches, weekRange } from "@/lib/filters";

export const ARGENTINA_TIME_ZONE = "America/Argentina/Buenos_Aires";

/**
 * Where the shown date comes from. EN_REVISION is the real one (technicians closed the form); the others are
 * fallbacks for a finished task without that date, and PLAN is the plan date of a task that is not done yet.
 */
export type TaskDateSource = "EN_REVISION" | "ENVIADO" | "FIN_SYTEX" | "INICIO" | "APROBADO" | "PLAN" | "SIN_FECHA";

export const DATE_SOURCE_LABELS: Record<TaskDateSource, string> = {
  EN_REVISION: "Realizada",
  ENVIADO: "Enviada (sin fecha de revisión)",
  FIN_SYTEX: "Fin informado en Sytex (sin fecha de revisión)",
  INICIO: "Inicio (sin fecha de revisión)",
  APROBADO: "Aprobada (sin fecha de revisión)",
  PLAN: "Plan",
  SIN_FECHA: "Sin fecha",
};

/** Statuses where the technicians already closed the form: the task counts on the day it was done. */
export const DONE_STATUSES: readonly string[] = [TaskStatus.IN_REVIEW, TaskStatus.SENT, TaskStatus.APPROVED_WITH_PENDING, TaskStatus.APPROVED];
/** Order of the status chips on the screen. */
export const TASK_LIST_STATUSES: readonly string[] = [
  TaskStatus.OPEN, TaskStatus.IN_PROGRESS, TaskStatus.REJECTED, TaskStatus.IN_REVIEW, TaskStatus.SENT,
  TaskStatus.APPROVED_WITH_PENDING, TaskStatus.APPROVED, TaskStatus.CANCELLED,
];

export interface TaskListItem {
  id: string;
  code: string;
  type: "CORRECTIVE" | "PREVENTIVE";
  description: string;
  status: string;
  sourceStatus: string | null;
  project: string;
  zone: string;
  /** PREVENTIVO, CORRECTIVO or OTRO, from the Sytex project name. */
  kind: string;
  subZone: string | null;
  siteCode: string;
  technicians: string[];
  /** The date the task counts on (ISO instant, or YYYY-MM-DD when Sytex only gives the day). */
  date: string | null;
  /** That date as a day in Argentina. */
  day: string | null;
  dateSource: TaskDateSource;
  planDay: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  rejections: number;
  link: string | null;
}

export interface TaskListQuery {
  from: string;
  to: string;
  statuses: string[];
  /** Ticked zones or "ZONA|Subzona", as in the shared zone filter. Empty: every zone. */
  places: string[];
  /** Project kind from the shared zone filter: PREVENTIVO, CORRECTIVO, OTRO or empty. */
  kind: string;
  type: "" | "CORRECTIVE" | "PREVENTIVE";
  q: string;
  order: "desc" | "asc";
  page: number;
  pageSize: number;
}

export interface TaskListZone { zone: string; total: number; byStatus: Record<string, number> }

export interface TaskListResponse {
  items: TaskListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** Per status, within every other filter (so the chips say how many each one would show). */
  statusCounts: Record<string, number>;
  /** Per zone and status, within the date, type and search filters (not the zone or status ones). */
  zones: TaskListZone[];
  generatedAt: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (value: string | null | undefined): value is string => !!value && DAY.test(value) && !Number.isNaN(Date.parse(value + "T12:00:00Z"));

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: ARGENTINA_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
/** The calendar day of an instant in Argentina; a bare YYYY-MM-DD (a Sytex date without time) stays as it is. */
export function argentinaDay(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string" && DAY.test(value)) return value;
  const date = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? null : dayFormat.format(date);
}

/** A Postgres DATE column arrives as UTC midnight: its day is the UTC one, without moving it to Argentina. */
export function dateColumnDay(value: Date | null | undefined): string | null {
  return value && !Number.isNaN(value.getTime()) ? value.toISOString().slice(0, 10) : null;
}

export interface TaskDates {
  status: string;
  enRevision?: Date | null;
  enviado?: Date | null;
  /** "Fecha de fin" of the Sytex export (day only). */
  finishedDay?: string | null;
  enProceso?: Date | null;
  aprobado?: Date | null;
  aprobadoConPendientes?: Date | null;
  plan?: Date | null;
  /** Plan date already as a day (Sytex export forms). */
  planDay?: string | null;
}

/**
 * A finished task counts on the day it passed to "En revisión"; without that date it falls back to the closest
 * one Sytex gives (sent, end, start, approval), marked as such. A task not done yet shows its plan date.
 */
export function realizationDate(dates: TaskDates): { date: string | null; day: string | null; source: TaskDateSource } {
  const at = (value: Date | null | undefined, source: TaskDateSource) => value && !Number.isNaN(value.getTime()) ? { date: value.toISOString(), day: argentinaDay(value), source } : null;
  const plan = at(dates.plan, "PLAN") ?? (isDay(dates.planDay) ? { date: dates.planDay, day: dates.planDay, source: "PLAN" as const } : null);
  if (!DONE_STATUSES.includes(dates.status)) return plan ?? { date: null, day: null, source: "SIN_FECHA" };
  return at(dates.enRevision, "EN_REVISION")
    ?? at(dates.enviado, "ENVIADO")
    ?? (isDay(dates.finishedDay) ? { date: dates.finishedDay, day: dates.finishedDay, source: "FIN_SYTEX" as const } : null)
    ?? at(dates.enProceso, "INICIO")
    ?? at(dates.aprobadoConPendientes ?? dates.aprobado, "APROBADO")
    ?? (plan ? { ...plan, source: "PLAN" as const } : { date: null, day: null, source: "SIN_FECHA" as const });
}

const MAX_PAGE_SIZE = 500;
const list = (params: URLSearchParams, name: string) => params.getAll(name).flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);

/**
 * Reads the screen filters from the URL: `day=YYYY-MM-DD`, `week=<any day of it>` (Monday to Sunday) or
 * `from`/`to`; `status`, `place`, `kind`, `type`, `q`, `order`, `page`, `pageSize`. Invalid values are ignored.
 */
export function parseTaskListQuery(params: URLSearchParams): TaskListQuery {
  const day = params.get("day"), week = params.get("week");
  let from = params.get("from") ?? "", to = params.get("to") ?? "";
  if (isDay(day)) { from = day; to = day; }
  else if (isDay(week)) ({ from, to } = weekRange(week));
  if (!isDay(from)) from = "";
  if (!isDay(to)) to = "";
  const statuses = list(params, "status").filter((status) => TASK_LIST_STATUSES.includes(status));
  const type = params.get("type"), kind = params.get("kind") ?? "";
  const page = Math.max(1, Math.floor(Number(params.get("page")) || 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(Number(params.get("pageSize")) || 100)));
  return {
    from, to, statuses, places: params.getAll("place").map((place) => place.trim()).filter(Boolean),
    kind: ["PREVENTIVO", "CORRECTIVO", "OTRO"].includes(kind) ? kind : "",
    type: type === "CORRECTIVE" || type === "PREVENTIVE" ? type : "",
    q: (params.get("q") ?? "").trim().slice(0, 100), order: params.get("order") === "asc" ? "asc" : "desc", page, pageSize,
  };
}

/** The URL the screen asks for; the inverse of parseTaskListQuery. */
export function taskListSearch(query: Partial<TaskListQuery>): string {
  const params = new URLSearchParams();
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  for (const status of query.statuses ?? []) params.append("status", status);
  for (const place of query.places ?? []) params.append("place", place);
  if (query.kind) params.set("kind", query.kind);
  if (query.type) params.set("type", query.type);
  if (query.q) params.set("q", query.q);
  if (query.order === "asc") params.set("order", "asc");
  if (query.page && query.page > 1) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  return params.toString();
}

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const inRange = (day: string | null, from: string, to: string) => (!from && !to) || (!!day && (!from || day >= from) && (!to || day <= to));

/** Newest first (or oldest first); tasks without a date go last either way. */
export function compareTasks(order: "desc" | "asc") {
  return (a: TaskListItem, b: TaskListItem) => {
    const ta = a.date ? Date.parse(a.date) : NaN, tb = b.date ? Date.parse(b.date) : NaN;
    if (Number.isNaN(ta) !== Number.isNaN(tb)) return Number.isNaN(ta) ? 1 : -1;
    const diff = Number.isNaN(ta) ? 0 : order === "asc" ? ta - tb : tb - ta;
    return diff || b.code.localeCompare(a.code);
  };
}

/** Filters, counts, sorts and pages the tasks of the screen. */
export function applyTaskListQuery(items: readonly TaskListItem[], query: TaskListQuery, now = new Date()): TaskListResponse {
  const words = fold(query.q).split(/\s+/).filter(Boolean);
  const base = items.filter((item) => inRange(item.day, query.from, query.to)
    && (!query.type || item.type === query.type)
    && (!query.kind || item.kind === query.kind)
    && (!words.length || words.every((word) => fold(`${item.code} ${item.siteCode} ${item.description} ${item.subZone ?? ""} ${item.technicians.join(" ")} ${item.project}`).includes(word))));
  const zoneMap = new Map<string, TaskListZone>();
  for (const item of base) {
    const zone = zoneMap.get(item.zone) ?? { zone: item.zone, total: 0, byStatus: {} };
    zone.total += 1; zone.byStatus[item.status] = (zone.byStatus[item.status] ?? 0) + 1;
    zoneMap.set(item.zone, zone);
  }
  const inPlaces = base.filter((item) => placeMatches(item.zone, item.subZone, query.places));
  const statusCounts: Record<string, number> = {};
  for (const item of inPlaces) statusCounts[item.status] = (statusCounts[item.status] ?? 0) + 1;
  const matching = inPlaces.filter((item) => !query.statuses.length || query.statuses.includes(item.status)).sort(compareTasks(query.order));
  const start = (query.page - 1) * query.pageSize;
  return {
    items: matching.slice(start, start + query.pageSize), total: matching.length, page: query.page, pageSize: query.pageSize,
    statusCounts, zones: [...zoneMap.values()].sort((a, b) => a.zone.localeCompare(b.zone, "es")), generatedAt: now.toISOString(),
  };
}
