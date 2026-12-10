"use client";
/**
 * "Tareas" screen (real mode): the Sytex FO forms, done ones by the day the technician finished them and pending
 * ones by plan month, read page by page from /api/tareas. Zones and project kind come from the shared zone filter.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Search, ShieldCheck } from "lucide-react";
import { notifySessionExpired, operationToday, setZoneSelection, useZoneSelection } from "@/components/operations-common";
import { MONTHS, weekRange } from "@/lib/filters";
import { ARGENTINA_TIME_ZONE, DATE_SOURCE_LABELS, PROGRESS_LABELS, TASK_LIST_PROGRESS, TASK_LIST_STATUSES, taskListSearch, type TaskListItem, type TaskListResponse, type TaskProgress } from "@/lib/task-list";
import s from "./task-list-view.module.css";

const STATUS_LABELS: Record<string, string> = {
  OPEN: "Abierta", IN_PROGRESS: "En proceso", REJECTED: "Rechazada", IN_REVIEW: "En revisión", SENT: "Enviada",
  APPROVED_WITH_PENDING: "Aprobada con pendientes", APPROVED: "Aprobada", CANCELLED: "Cancelada",
};
const PROGRESS_TONE: Record<string, string> = { REALIZADO: "success", PENDIENTE: "warning", CANCELADO: "neutral" };
const PAGE_SIZE = 100;
type DateMode = "all" | "day" | "week" | "month";

const shiftDay = (day: string, days: number) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const shiftMonth = (day: string, months: number) => { const d = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + months, 1, 12)); return d.toISOString().slice(0, 10); };
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const shortDay = (day: string) => Number(day.slice(8)) + " " + MONTHS[Number(day.slice(5, 7)) - 1].slice(0, 3);
const longDay = (day: string) => new Date(day + "T12:00:00Z").toLocaleDateString("es-AR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
const monthText = (month: string, short = false) => { const name = MONTHS[Number(month.slice(5, 7)) - 1]; return (short ? name.slice(0, 3) : name) + " " + month.slice(0, 4); };
const timeFormat = new Intl.DateTimeFormat("es-AR", { timeZone: ARGENTINA_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** A day without time is shown as a day; an instant, with its time in Argentina. */
const showDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value.slice(8)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : timeFormat.format(new Date(value)) + " h";

function TaskCard({ task }: { task: TaskListItem }) {
  const done = task.progress === "REALIZADO";
  const sourceClass = task.dateSource === "FIN_TAREAS" ? s.sourceDone : s.sourceFallback;
  const secondary = [
    task.approvedAt ? "Aprobada " + showDate(task.approvedAt) : "",
    task.rejectedAt ? "Rechazada " + showDate(task.rejectedAt) + (task.rejections > 1 ? ` (${task.rejections} rechazos)` : "") : "",
    done && task.planMonth ? "Plan: " + monthText(task.planMonth, true) : "",
  ].filter(Boolean);
  return <article className={s.card}>
    <span className={`${s.mark} ${task.type === "CORRECTIVE" ? s.corrective : s.preventive}`} title={task.type === "CORRECTIVE" ? "Formulario correctivo" : "Formulario preventivo"}>{task.type === "CORRECTIVE" ? "C" : "P"}</span>
    <div className={s.main}>
      <div className={s.titleRow}>
        <strong>{task.code}</strong>
        <span className={`status-badge ${PROGRESS_TONE[task.progress]}`}><span className="status-dot" />{PROGRESS_LABELS[task.progress]}</span>
        <span className={s.sytexStatus}>Sytex: {STATUS_LABELS[task.status] ?? task.sourceStatus ?? task.status}</span>
        <span className={s.zoneTag}>{task.zone}{task.subZone ? " · " + task.subZone : ""}</span>
      </div>
      <span className={s.description} title={task.description}>{task.description}</span>
      <span className={s.meta}>{task.siteCode}{task.technicians.length ? " · " + task.technicians.join(", ") : ""}</span>
    </div>
    <div className={s.when}>
      {done ? <><span className={sourceClass}>{DATE_SOURCE_LABELS[task.dateSource]}</span><strong>{task.date ? showDate(task.date) : "—"}</strong></>
        : <><span className={s.sourcePlan}>{task.progress === "CANCELADO" ? "Cancelado" : "Pendiente"}</span><strong>{task.planMonth ? "Plan: " + monthText(task.planMonth, true) : "Sin plan"}</strong></>}
      {secondary.map((line) => <small key={line}>{line}</small>)}
      {task.link ? <a className={s.link} href={task.link} target="_blank" rel="noopener noreferrer">Abrir en Sytex <ArrowUpRight size={12} /></a> : null}
    </div>
  </article>;
}

type Loaded = { key: string; token: number; pages: TaskListResponse[]; error: string };
const groupOf = (item: TaskListItem) => item.progress === "REALIZADO"
  ? { key: "d" + (item.day ?? ""), title: item.day ? longDay(item.day) : "Realizados sin fecha de fin" }
  : { key: "m" + item.progress + (item.planMonth ?? ""), title: `${item.progress === "CANCELADO" ? "Cancelados" : "Pendientes"} · ${item.planMonth ? "plan " + monthText(item.planMonth) : "sin plan"}` };

export function TaskListView({ reloadToken }: { reloadToken: number }) {
  const zones = useZoneSelection();
  const [mode, setMode] = useState<DateMode>("week");
  const [anchor, setAnchor] = useState(operationToday);
  const [progress, setProgress] = useState<TaskProgress[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [type, setType] = useState<"" | "CORRECTIVE" | "PREVENTIVE">("");
  const [order, setOrder] = useState<"desc" | "asc">("desc");
  const [query, setQuery] = useState(""), [search, setSearch] = useState("");
  useEffect(() => { const timer = window.setTimeout(() => setSearch(query.trim()), 300); return () => window.clearTimeout(timer); }, [query]);

  const range = mode === "day" ? { from: anchor, to: anchor } : mode === "week" ? weekRange(anchor) : mode === "month" ? { from: anchor.slice(0, 7) + "-01", to: lastDay(anchor.slice(0, 7)) } : { from: "", to: "" };
  const key = taskListSearch({ from: range.from, to: range.to, progress, statuses, places: zones.places, kind: zones.type, type, q: search, order, pageSize: PAGE_SIZE });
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
      if (!response.ok) throw new Error("No se pudieron leer los formularios de PostgreSQL. Reintentá con Actualizar.");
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
    const result: { key: string; title: string; items: TaskListItem[] }[] = [];
    for (const item of items) {
      const group = groupOf(item);
      if (result.at(-1)?.key !== group.key) result.push({ ...group, items: [] });
      result.at(-1)!.items.push(item);
    }
    return result;
  }, [items]);
  const chosenZone = zones.places.length === 1 && !zones.places[0].includes("|") ? zones.places[0] : zones.places.length ? null : "";
  const zoneCount = (byProgress: Record<string, number>) => (progress.length ? progress : Object.keys(byProgress)).reduce((sum, value) => sum + (byProgress[value] ?? 0), 0);
  const allCount = first ? first.zones.reduce((sum, zone) => sum + zoneCount(zone.byProgress), 0) : 0;
  const toggle = <T extends string>(set: (update: (list: T[]) => T[]) => void, value: T) => set((list) => list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  const step = (direction: number) => setAnchor((day) => mode === "month" ? shiftMonth(day, direction) : shiftDay(day, direction * (mode === "week" ? 7 : 1)));
  const rangeText = mode === "all" ? "Todas las fechas" : mode === "day" ? longDay(anchor) : mode === "month" ? monthText(anchor.slice(0, 7)) : `Semana del ${shortDay(range.from)} al ${shortDay(range.to)} ${range.to.slice(0, 4)}`;
  const stepLabel = mode === "week" ? "Semana" : mode === "month" ? "Mes" : "Día";

  return <>
    <div className="page-heading"><div><p className="eyebrow">Fuente oficial · Sytex</p><h1>Tareas</h1><p className="page-subtitle">Formularios FO de Sytex, preventivos y correctivos. Realizado: el técnico cerró el formulario; cuenta el día de su «Fecha y hora de fin de tareas». Pendiente: todavía abierto o en proceso; el plan solo indica el mes.</p></div><div className="read-only-note"><ShieldCheck size={15} /> Datos oficiales solo lectura</div></div>
    <section className="panel table-panel">
      <div className={s.toolbar}>
        <div className={s.segmented} role="group" aria-label="Período">
          {([["all", "Todas"], ["day", "Día"], ["week", "Semana"], ["month", "Mes"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>{label}</button>)}
        </div>
        {mode !== "all" && <div className={s.dateNav}>
          <button type="button" aria-label={stepLabel + " anterior"} onClick={() => step(-1)}><ChevronLeft size={16} /></button>
          <input type="date" aria-label={mode === "day" ? "Día" : "Un día del período"} value={anchor} onChange={(event) => { if (event.target.value) setAnchor(event.target.value); }} />
          <button type="button" aria-label={stepLabel + " siguiente"} onClick={() => step(1)}><ChevronRight size={16} /></button>
        </div>}
        <span className={s.rangeText}>{rangeText}</span>
        <div className={s.segmented} role="group" aria-label="Tipo de formulario">
          {([["", "Todos"], ["PREVENTIVE", "Preventivos"], ["CORRECTIVE", "Correctivos"]] as const).map(([value, label]) => <button key={value || "all"} type="button" aria-pressed={type === value} onClick={() => setType(value)}>{label}</button>)}
        </div>
        <label className={s.search}><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar FO, sitio, técnico…" aria-label="Buscar formularios" /></label>
        <button type="button" className={s.order} onClick={() => setOrder(order === "desc" ? "asc" : "desc")}>{order === "desc" ? "Más recientes primero" : "Más antiguas primero"}</button>
      </div>
      {mode !== "all" && <p className={s.hint}>Realizados: fin de tareas dentro del período. Pendientes: plan en {mode === "month" ? "ese mes" : "el mes del período"}.</p>}
      <div className={s.chips} role="group" aria-label="Estado">
        <button type="button" aria-pressed={!progress.length} onClick={() => setProgress([])}>Todos <span className={s.count}>{first ? Object.values(first.progressCounts).reduce((a, b) => a + b, 0) : "…"}</span></button>
        {TASK_LIST_PROGRESS.map((value) => { const n = first?.progressCounts[value] ?? 0; return <button key={value} type="button" aria-pressed={progress.includes(value)} disabled={!!first && !n && !progress.includes(value)} onClick={() => toggle(setProgress, value)}><span className={`${s.dot} ${s[PROGRESS_TONE[value]]}`} />{PROGRESS_LABELS[value]} <span className={s.count}>{first ? n : "…"}</span></button>; })}
      </div>
      <div className={`${s.chips} ${s.secondary}`} role="group" aria-label="Estado en Sytex">
        <span className={s.chipsLabel}>Estado en Sytex:</span>
        {TASK_LIST_STATUSES.filter((status) => statuses.includes(status) || (first?.statusCounts[status] ?? 0) > 0).map((status) => <button key={status} type="button" aria-pressed={statuses.includes(status)} onClick={() => toggle(setStatuses, status)}>{STATUS_LABELS[status]} <span className={s.count}>{first?.statusCounts[status] ?? 0}</span></button>)}
        {statuses.length > 0 && <button type="button" onClick={() => setStatuses([])}>Quitar</button>}
      </div>
      {first && first.zones.length > 0 && <div className={s.zones} role="group" aria-label="Operación">
        <button type="button" aria-pressed={chosenZone === ""} onClick={() => setZoneSelection({ ...zones, places: [] })}><strong>Todas</strong><small>{allCount} formularios</small></button>
        {first.zones.map((zone) => { const n = zoneCount(zone.byProgress); return <button key={zone.zone} type="button" aria-pressed={chosenZone === zone.zone} onClick={() => setZoneSelection({ ...zones, places: [zone.zone] })} title={TASK_LIST_PROGRESS.filter((value) => zone.byProgress[value]).map((value) => `${PROGRESS_LABELS[value]}: ${zone.byProgress[value]}`).join(" · ")}>
          <strong>{zone.zone}</strong><small>{n} formularios</small>
          <span className={s.bar} aria-hidden="true">{TASK_LIST_PROGRESS.filter((value) => (!progress.length || progress.includes(value)) && zone.byProgress[value]).map((value) => <span key={value} className={s[PROGRESS_TONE[value]]} style={{ width: `${(100 * zone.byProgress[value]) / Math.max(1, n)}%` }} />)}</span>
        </button>; })}
      </div>}
      {current?.error ? <p className={s.error}>{current.error}</p> : null}
      {first && <p className={s.summary}>{first.total} formularios{first.total > items.length ? ` · se muestran ${items.length}` : ""}{loading ? " · actualizando…" : ""}</p>}
      {!first && loading && <p className={s.empty}>Cargando formularios…</p>}
      {first && !items.length && <p className={s.empty}>No hay formularios con estos filtros.</p>}
      {groups.map((group) => <div key={group.key}>
        <div className={s.day}>{group.title}<span>{group.items.length}</span></div>
        {group.items.map((task) => <TaskCard key={task.id} task={task} />)}
      </div>)}
      {first && first.total > items.length && <button type="button" className={s.more} disabled={loading} onClick={() => setMore({ key, count: count + 1 })}>{loading ? "Cargando…" : `Ver ${Math.min(PAGE_SIZE, first.total - items.length)} más (${first.total - items.length} restantes)`}</button>}
    </section>
  </>;
}
