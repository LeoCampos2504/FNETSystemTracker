/**
 * "Tareas" screen: the Sytex FO forms, whether the technician already did each one and when, and the filters the
 * server applies before paging. Pure helpers shared by the server endpoint and the screen, testable without a database.
 */
import { TaskStatus } from "@/contracts";
import { placeMatches, weekRange } from "@/lib/filters";

export const ARGENTINA_TIME_ZONE = "America/Argentina/Buenos_Aires";

/** Only Sytex forms appear on the screen: FO-26-12345 or FO-26-123456 (correctivo tasks TA-… do not). */
export const FORM_CODE = /^FO-\d{2}-\d{5,6}$/;
export const isFormCode = (code: string) => FORM_CODE.test(code.trim().toUpperCase());

/**
 * Realizado: the technician closed the form (it reached En revisión or later; Sytex only rejects a form that was
 * sent to review, so Rechazada counts too). Pendiente: still Abierta or En proceso. Cancelado: cancelled in Sytex.
 */
export type TaskProgress = "REALIZADO" | "PENDIENTE" | "CANCELADO";
export const PROGRESS_LABELS: Record<TaskProgress, string> = { REALIZADO: "Realizado", PENDIENTE: "Pendiente", CANCELADO: "Cancelado" };
export const TASK_LIST_PROGRESS: readonly TaskProgress[] = ["REALIZADO", "PENDIENTE", "CANCELADO"];
const CLOSED_STATUSES: readonly string[] = [TaskStatus.IN_REVIEW, TaskStatus.SENT, TaskStatus.APPROVED_WITH_PENDING, TaskStatus.APPROVED, TaskStatus.REJECTED];
export function taskProgress(status: string): TaskProgress {
  if (status === TaskStatus.CANCELLED) return "CANCELADO";
  return CLOSED_STATUSES.includes(status) ? "REALIZADO" : "PENDIENTE";
}

/**
 * Where the realization date of a done form comes from. FIN_TAREAS is the real one: the form's own answer
 * "FECHA Y HORA DE FIN DE TAREAS". The others are fallbacks when that answer is missing, in this order.
 * The plan date and the task's "Fecha de fin" are never a realization date.
 */
export type TaskDateSource = "FIN_TAREAS" | "EN_REVISION" | "ENVIADO" | "APROBADO" | "SIN_FECHA";

export const DATE_SOURCE_LABELS: Record<TaskDateSource, string> = {
  FIN_TAREAS: "Fin de tareas",
  EN_REVISION: "Cerrado en Sytex (sin fecha de fin en el formulario)",
  ENVIADO: "Enviado (sin fecha de fin en el formulario)",
  APROBADO: "Aprobado (sin fecha de fin en el formulario)",
  SIN_FECHA: "Sin fecha de fin",
};

/** Sytex status chips (secondary filter), in workflow order. */
export const TASK_LIST_STATUSES: readonly string[] = [
  TaskStatus.OPEN, TaskStatus.IN_PROGRESS, TaskStatus.IN_REVIEW, TaskStatus.SENT, TaskStatus.REJECTED,
  TaskStatus.APPROVED_WITH_PENDING, TaskStatus.APPROVED, TaskStatus.CANCELLED,
];

export interface TaskListItem {
  id: string;
  code: string;
  /** Preventive or corrective form. */
  type: "CORRECTIVE" | "PREVENTIVE";
  description: string;
  progress: TaskProgress;
  /** Sytex status (secondary): IN_REVIEW, APPROVED, REJECTED… */
  status: string;
  sourceStatus: string | null;
  project: string;
  zone: string;
  /** PREVENTIVO, CORRECTIVO or OTRO, from the Sytex project name. */
  kind: string;
  subZone: string | null;
  siteCode: string;
  technicians: string[];
  /** Realization date of a done form (ISO instant, or YYYY-MM-DD when only the day is known); null otherwise. */
  date: string | null;
  /** That date as a day in Argentina. */
  day: string | null;
  dateSource: TaskDateSource;
  /** The month the form has to be done (YYYY-MM): the plan date only says the month. */
  planMonth: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  rejections: number;
  link: string | null;
}

export interface TaskListQuery {
  from: string;
  to: string;
  /** Realizado / Pendiente / Cancelado; empty: all. */
  progress: TaskProgress[];
  /** Sytex statuses (secondary filter). */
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

export interface TaskListZone { zone: string; total: number; byProgress: Record<string, number>; byStatus: Record<string, number> }

export interface TaskListResponse {
  items: TaskListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** Per Realizado / Pendiente / Cancelado, within the other filters except the status ones. */
  progressCounts: Record<string, number>;
  /** Per Sytex status, within the other filters except the status ones. */
  statusCounts: Record<string, number>;
  /** Per zone, within the date, type and search filters (not the zone or status ones). */
  zones: TaskListZone[];
  generatedAt: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isDay = (value: string | null | undefined): value is string => !!value && DAY.test(value) && !Number.isNaN(Date.parse(value + "T12:00:00Z"));
export const isMonth = (value: string | null | undefined): value is string => !!value && MONTH.test(value);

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
  /** The form's answer "FECHA Y HORA DE FIN DE TAREAS" (ISO instant or YYYY-MM-DD). */
  endAnswer?: string | null;
  enRevision?: Date | null;
  enviado?: Date | null;
  aprobado?: Date | null;
  aprobadoConPendientes?: Date | null;
}

/**
 * A done form counts on the day the technician finished (its end-of-tasks answer); without it, on the day it was
 * closed in Sytex (En revisión), then sent, then approved, each marked as a fallback. A pending form has no date.
 */
export function realizationDate(dates: TaskDates): { date: string | null; day: string | null; source: TaskDateSource } {
  const none = { date: null, day: null, source: "SIN_FECHA" as const };
  if (taskProgress(dates.status) !== "REALIZADO") return none;
  const at = (value: Date | null | undefined, source: TaskDateSource) => value && !Number.isNaN(value.getTime()) ? { date: value.toISOString(), day: argentinaDay(value), source } : null;
  const answer = dates.endAnswer && (DAY.test(dates.endAnswer) || !Number.isNaN(Date.parse(dates.endAnswer))) ? { date: dates.endAnswer, day: argentinaDay(dates.endAnswer), source: "FIN_TAREAS" as const } : null;
  return answer ?? at(dates.enRevision, "EN_REVISION") ?? at(dates.enviado, "ENVIADO") ?? at(dates.aprobadoConPendientes ?? dates.aprobado, "APROBADO") ?? none;
}

/** The plan month (YYYY-MM) of a plan date: a timestamp counts in Argentina, a DATE column on its own day. */
export function planMonth(plan: Date | null | undefined, isDateColumn = false): string | null {
  const day = isDateColumn ? dateColumnDay(plan) : plan ? argentinaDay(plan) : null;
  return day ? day.slice(0, 7) : null;
}

const MAX_PAGE_SIZE = 500;
const list = (params: URLSearchParams, name: string) => params.getAll(name).flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

/**
 * Reads the screen filters from the URL: `day=YYYY-MM-DD`, `week=<any day of it>` (Monday to Sunday),
 * `month=YYYY-MM` or `from`/`to`; `progress`, `status`, `place`, `kind`, `type`, `q`, `order`, `page`, `pageSize`.
 * Invalid values are ignored.
 */
export function parseTaskListQuery(params: URLSearchParams): TaskListQuery {
  const day = params.get("day"), week = params.get("week"), month = params.get("month");
  let from = params.get("from") ?? "", to = params.get("to") ?? "";
  if (isDay(day)) { from = day; to = day; }
  else if (isDay(week)) ({ from, to } = weekRange(week));
  else if (isMonth(month)) { from = month + "-01"; to = lastDay(month); }
  if (!isDay(from)) from = "";
  if (!isDay(to)) to = "";
  const progress = list(params, "progress").filter((value): value is TaskProgress => TASK_LIST_PROGRESS.includes(value as TaskProgress));
  const statuses = list(params, "status").filter((status) => TASK_LIST_STATUSES.includes(status));
  const type = params.get("type"), kind = params.get("kind") ?? "";
  const page = Math.max(1, Math.floor(Number(params.get("page")) || 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(Number(params.get("pageSize")) || 100)));
  return {
    from, to, progress, statuses, places: params.getAll("place").map((place) => place.trim()).filter(Boolean),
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
  for (const value of query.progress ?? []) params.append("progress", value);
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

/**
 * A done form is in the period when its realization day is; a pending or cancelled one when its plan month
 * overlaps the period (it is due then). A done form without any date is never hidden: it counts in its plan month.
 * With no period, every form is in.
 */
export function inPeriod(item: Pick<TaskListItem, "progress" | "day" | "planMonth">, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (item.progress === "REALIZADO" && item.day) return (!from || item.day >= from) && (!to || item.day <= to);
  return !!item.planMonth && (!from || item.planMonth >= from.slice(0, 7)) && (!to || item.planMonth <= to.slice(0, 7));
}

/**
 * Done forms first, by realization date (newest first, or oldest first); then the pending and cancelled ones by plan
 * month in the same direction. Forms without a date or month go last.
 */
export function compareTasks(order: "desc" | "asc") {
  const sign = order === "asc" ? 1 : -1;
  return (a: TaskListItem, b: TaskListItem) => {
    const doneA = a.progress === "REALIZADO", doneB = b.progress === "REALIZADO";
    if (doneA !== doneB) return doneA ? -1 : 1;
    const ka = doneA ? (a.date ? Date.parse(a.date) : NaN) : a.planMonth ? Date.parse(a.planMonth + "-01") : NaN;
    const kb = doneB ? (b.date ? Date.parse(b.date) : NaN) : b.planMonth ? Date.parse(b.planMonth + "-01") : NaN;
    if (Number.isNaN(ka) !== Number.isNaN(kb)) return Number.isNaN(ka) ? 1 : -1;
    const diff = Number.isNaN(ka) ? 0 : sign * (ka - kb);
    return diff || b.code.localeCompare(a.code);
  };
}

const bump = (counts: Record<string, number>, key: string) => { counts[key] = (counts[key] ?? 0) + 1; };

/** Filters, counts, sorts and pages the forms of the screen. */
export function applyTaskListQuery(items: readonly TaskListItem[], query: TaskListQuery, now = new Date()): TaskListResponse {
  const words = fold(query.q).split(/\s+/).filter(Boolean);
  const base = items.filter((item) => isFormCode(item.code) && inPeriod(item, query.from, query.to)
    && (!query.type || item.type === query.type)
    && (!query.kind || item.kind === query.kind)
    && (!words.length || words.every((word) => fold(`${item.code} ${item.siteCode} ${item.description} ${item.subZone ?? ""} ${item.technicians.join(" ")} ${item.project}`).includes(word))));
  const zoneMap = new Map<string, TaskListZone>();
  for (const item of base) {
    const zone = zoneMap.get(item.zone) ?? { zone: item.zone, total: 0, byProgress: {}, byStatus: {} };
    zone.total += 1; bump(zone.byProgress, item.progress); bump(zone.byStatus, item.status);
    zoneMap.set(item.zone, zone);
  }
  const inPlaces = base.filter((item) => placeMatches(item.zone, item.subZone, query.places));
  const progressCounts: Record<string, number> = {}, statusCounts: Record<string, number> = {};
  for (const item of inPlaces) bump(progressCounts, item.progress);
  // The Sytex status chips count inside the chosen Realizado / Pendiente.
  for (const item of inPlaces) if (!query.progress.length || query.progress.includes(item.progress)) bump(statusCounts, item.status);
  const matching = inPlaces.filter((item) => (!query.progress.length || query.progress.includes(item.progress)) && (!query.statuses.length || query.statuses.includes(item.status))).sort(compareTasks(query.order));
  const start = (query.page - 1) * query.pageSize;
  return {
    items: matching.slice(start, start + query.pageSize), total: matching.length, page: query.page, pageSize: query.pageSize,
    progressCounts, statusCounts, zones: [...zoneMap.values()].sort((a, b) => a.zone.localeCompare(b.zone, "es")), generatedAt: now.toISOString(),
  };
}
