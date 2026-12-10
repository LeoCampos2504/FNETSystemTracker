"use client";
/**
 * "Tareas" screen (real mode): Sytex tasks by realization date, read page by page from /api/tareas.
 * The zones and the project kind come from the shared zone filter above the screen.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Search, ShieldCheck } from "lucide-react";
import { notifySessionExpired, operationToday, setZoneSelection, useZoneSelection } from "@/components/operations-common";
import { MONTHS, weekRange } from "@/lib/filters";
import { ARGENTINA_TIME_ZONE, DATE_SOURCE_LABELS, TASK_LIST_STATUSES, taskListSearch, type TaskListItem, type TaskListResponse } from "@/lib/task-list";
import s from "./task-list-view.module.css";

const STATUS_LABELS: Record<string, string> = {
  OPEN: "Abierta", IN_PROGRESS: "En proceso", REJECTED: "Rechazada", IN_REVIEW: "En revisión", SENT: "Enviada",
  APPROVED_WITH_PENDING: "Aprobada con pendientes", APPROVED: "Aprobada", CANCELLED: "Cancelada",
};
const STATUS_TONE: Record<string, string> = {
  OPEN: "neutral", IN_PROGRESS: "warning", REJECTED: "danger", IN_REVIEW: "info", SENT: "info",
  APPROVED_WITH_PENDING: "success", APPROVED: "success", CANCELLED: "neutral",
};
const BADGE_TONE: Record<string, string> = { APPROVED: "success", APPROVED_WITH_PENDING: "success", REJECTED: "danger", IN_PROGRESS: "warning", IN_REVIEW: "warning" };
const PAGE_SIZE = 100;
type DateMode = "all" | "day" | "week";

const shiftDay = (day: string, days: number) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const shortDay = (day: string) => Number(day.slice(8)) + " " + MONTHS[Number(day.slice(5, 7)) - 1].slice(0, 3);
const longDay = (day: string) => new Date(day + "T12:00:00Z").toLocaleDateString("es-AR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("es-AR", { timeZone: ARGENTINA_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** A Sytex day without time is shown as a day; an instant, with its time in Argentina. */
const showDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value.slice(8)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : timeFormat.format(new Date(value)) + " h";

function StatusBadge({ status }: { status: string }) {
  return <span className={`status-badge ${BADGE_TONE[status] ?? "neutral"}`}><span className="status-dot" />{STATUS_LABELS[status] ?? status}</span>;
}

function TaskCard({ task }: { task: TaskListItem }) {
  const sourceClass = task.dateSource === "EN_REVISION" ? s.sourceDone : task.dateSource === "PLAN" ? s.sourcePlan : s.sourceFallback;
  const secondary = [
    task.approvedAt ? "Aprobada " + showDate(task.approvedAt) : "",
    task.rejectedAt ? "Rechazada " + showDate(task.rejectedAt) + (task.rejections > 1 ? ` (${task.rejections} rechazos)` : "") : "",
    task.dateSource !== "PLAN" && task.planDay ? "Plan " + showDate(task.planDay) : "",
  ].filter(Boolean);
  return <article className={s.card}>
    <span className={`${s.mark} ${task.type === "CORRECTIVE" ? s.corrective : s.preventive}`} title={task.type === "CORRECTIVE" ? "Correctivo" : "Preventivo"}>{task.type === "CORRECTIVE" ? "C" : "P"}</span>
    <div className={s.main}>
      <div className={s.titleRow}><strong>{task.code}</strong><StatusBadge status={task.status} /><span className={s.zoneTag}>{task.zone}{task.subZone ? " · " + task.subZone : ""}</span></div>
      <span className={s.description} title={task.description}>{task.description}</span>
      <span className={s.meta}>{task.siteCode}{task.technicians.length ? " · " + task.technicians.join(", ") : ""}</span>
    </div>
    <div className={s.when}>
      <span className={sourceClass}>{DATE_SOURCE_LABELS[task.dateSource]}</span>
      <strong>{task.date ? showDate(task.date) : "—"}</strong>
      {secondary.map((line) => <small key={line}>{line}</small>)}
      {task.link ? <a className={s.link} href={task.link} target="_blank" rel="noopener noreferrer">Abrir en Sytex <ArrowUpRight size={12} /></a> : null}
    </div>
  </article>;
}

type Loaded = { key: string; token: number; pages: TaskListResponse[]; error: string };

export function TaskListView({ reloadToken }: { reloadToken: number }) {
  const zones = useZoneSelection();
  const [mode, setMode] = useState<DateMode>("week");
  const [anchor, setAnchor] = useState(operationToday);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [type, setType] = useState<"" | "CORRECTIVE" | "PREVENTIVE">("");
  const [order, setOrder] = useState<"desc" | "asc">("desc");
  const [query, setQuery] = useState(""), [search, setSearch] = useState("");
  useEffect(() => { const timer = window.setTimeout(() => setSearch(query.trim()), 300); return () => window.clearTimeout(timer); }, [query]);

  const range = mode === "day" ? { from: anchor, to: anchor } : mode === "week" ? weekRange(anchor) : { from: "", to: "" };
  const key = taskListSearch({ from: range.from, to: range.to, statuses, places: zones.places, kind: zones.type, type, q: search, order, pageSize: PAGE_SIZE });
  const [more, setMore] = useState({ key: "", count: 1 });
  const count = more.key === key ? more.count : 1;
  const [loaded, setLoaded] = useState<Loaded>({ key: "", token: -1, pages: [], error: "" });
  const freshToken = useRef(0);

  useEffect(() => {
    let cancelled = false;
    // The "Actualizar" button asks the server to skip its one-minute copy, once.
    const fresh = reloadToken > freshToken.current;
    freshToken.current = reloadToken;
    void fetch(`/api/tareas?${key}${count > 1 ? `&page=${count}` : ""}${fresh ? "&fresh=1" : ""}`, { cache: "no-store" }).then(async (response) => {
      if (response.status === 401) notifySessionExpired();
      if (!response.ok) throw new Error("No se pudieron leer las tareas de PostgreSQL. Reintentá con Actualizar.");
      return response.json() as Promise<TaskListResponse>;
    }).then((data) => {
      if (cancelled) return;
      setLoaded((prev) => prev.key === key && prev.token === reloadToken && count > 1 ? { ...prev, pages: [...prev.pages.slice(0, count - 1), data], error: "" } : { key, token: reloadToken, pages: [data], error: "" });
    }).catch((error: Error) => { if (!cancelled) setLoaded({ key, token: reloadToken, pages: [], error: error.message }); });
    return () => { cancelled = true; };
  }, [key, count, reloadToken]);

  const current = loaded.key === key && loaded.token === reloadToken ? loaded : null;
  const first = current?.pages[0];
  const items = useMemo(() => current?.pages.flatMap((page) => page.items) ?? [], [current]);
  const loading = !current || (!current.error && current.pages.length < count);
  const groups = useMemo(() => {
    const result: { day: string; items: TaskListItem[] }[] = [];
    for (const item of items) {
      const day = item.day ?? "";
      if (result.at(-1)?.day !== day) result.push({ day, items: [] });
      result.at(-1)!.items.push(item);
    }
    return result;
  }, [items]);
  const chosenZone = zones.places.length === 1 && !zones.places[0].includes("|") ? zones.places[0] : zones.places.length ? null : "";
  const zoneCount = (byStatus: Record<string, number>) => (statuses.length ? statuses : Object.keys(byStatus)).reduce((sum, status) => sum + (byStatus[status] ?? 0), 0);
  const allCount = first ? first.zones.reduce((sum, zone) => sum + zoneCount(zone.byStatus), 0) : 0;
  const toggleStatus = (status: string) => setStatuses((list) => list.includes(status) ? list.filter((item) => item !== status) : [...list, status]);
  const step = (direction: number) => setAnchor((day) => shiftDay(day, direction * (mode === "week" ? 7 : 1)));
  const rangeText = mode === "all" ? "Todas las fechas" : mode === "day" ? longDay(anchor) : `Semana del ${shortDay(range.from)} al ${shortDay(range.to)} ${range.to.slice(0, 4)}`;

  return <>
    <div className="page-heading"><div><p className="eyebrow">Fuente oficial · Sytex</p><h1>Tareas</h1><p className="page-subtitle">Ordenadas por fecha de realización: el día en que los técnicos cerraron el formulario (pasó a «En revisión»). Las que todavía no se hicieron muestran su fecha de plan.</p></div><div className="read-only-note"><ShieldCheck size={15} /> Datos oficiales solo lectura</div></div>
    <section className="panel table-panel">
      <div className={s.toolbar}>
        <div className={s.segmented} role="group" aria-label="Período">
          {([["all", "Todas"], ["day", "Día"], ["week", "Semana"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>{label}</button>)}
        </div>
        {mode !== "all" && <div className={s.dateNav}>
          <button type="button" aria-label={mode === "week" ? "Semana anterior" : "Día anterior"} onClick={() => step(-1)}><ChevronLeft size={16} /></button>
          <input type="date" aria-label={mode === "week" ? "Un día de la semana" : "Día"} value={anchor} onChange={(event) => { if (event.target.value) setAnchor(event.target.value); }} />
          <button type="button" aria-label={mode === "week" ? "Semana siguiente" : "Día siguiente"} onClick={() => step(1)}><ChevronRight size={16} /></button>
        </div>}
        <span className={s.rangeText}>{rangeText}</span>
        <div className={s.segmented} role="group" aria-label="Tipo de tarea">
          {([["", "Todas"], ["CORRECTIVE", "Correctivos"], ["PREVENTIVE", "Preventivos"]] as const).map(([value, label]) => <button key={value || "all"} type="button" aria-pressed={type === value} onClick={() => setType(value)}>{label}</button>)}
        </div>
        <label className={s.search}><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar código, sitio, técnico…" aria-label="Buscar tareas" /></label>
        <button type="button" className={s.order} onClick={() => setOrder(order === "desc" ? "asc" : "desc")}>{order === "desc" ? "Más recientes primero" : "Más antiguas primero"}</button>
      </div>
      <div className={s.chips} role="group" aria-label="Estado">
        <button type="button" aria-pressed={!statuses.length} onClick={() => setStatuses([])}>Todos los estados <span className={s.count}>{first ? Object.values(first.statusCounts).reduce((a, b) => a + b, 0) : "…"}</span></button>
        {TASK_LIST_STATUSES.map((status) => { const n = first?.statusCounts[status] ?? 0; return <button key={status} type="button" aria-pressed={statuses.includes(status)} disabled={!!first && !n && !statuses.includes(status)} onClick={() => toggleStatus(status)}><span className={`${s.dot} ${s[STATUS_TONE[status]]}`} />{STATUS_LABELS[status]} <span className={s.count}>{first ? n : "…"}</span></button>; })}
      </div>
      {first && first.zones.length > 0 && <div className={s.zones} role="group" aria-label="Operación">
        <button type="button" aria-pressed={chosenZone === ""} onClick={() => setZoneSelection({ ...zones, places: [] })}><strong>Todas</strong><small>{allCount} tareas</small></button>
        {first.zones.map((zone) => { const n = zoneCount(zone.byStatus); return <button key={zone.zone} type="button" aria-pressed={chosenZone === zone.zone} onClick={() => setZoneSelection({ ...zones, places: [zone.zone] })} title={TASK_LIST_STATUSES.filter((status) => zone.byStatus[status]).map((status) => `${STATUS_LABELS[status]}: ${zone.byStatus[status]}`).join(" · ")}>
          <strong>{zone.zone}</strong><small>{n} tareas</small>
          <span className={s.bar} aria-hidden="true">{TASK_LIST_STATUSES.filter((status) => (!statuses.length || statuses.includes(status)) && zone.byStatus[status]).map((status) => <span key={status} className={s[STATUS_TONE[status]]} style={{ width: `${(100 * zone.byStatus[status]) / Math.max(1, n)}%` }} />)}</span>
        </button>; })}
      </div>}
      {current?.error ? <p className={s.error}>{current.error}</p> : null}
      {first && <p className={s.summary}>{first.total} tareas{first.total > items.length ? ` · se muestran ${items.length}` : ""}{loading ? " · actualizando…" : ""}</p>}
      {!first && loading && <p className={s.empty}>Cargando tareas…</p>}
      {first && !items.length && <p className={s.empty}>No hay tareas con estos filtros.</p>}
      {groups.map((group) => <div key={group.day || "sin-fecha"}>
        <div className={s.day}>{group.day ? longDay(group.day) : "Sin fecha"}<span>{group.items.length}</span></div>
        {group.items.map((task) => <TaskCard key={task.id} task={task} />)}
      </div>)}
      {first && first.total > items.length && <button type="button" className={s.more} disabled={loading} onClick={() => setMore({ key, count: count + 1 })}>{loading ? "Cargando…" : `Ver ${Math.min(PAGE_SIZE, first.total - items.length)} más (${first.total - items.length} restantes)`}</button>}
    </section>
  </>;
}

