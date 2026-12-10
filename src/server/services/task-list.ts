import { projectZone } from "@/lib/filters";
import { applyTaskListQuery, isFormCode, planMonth, realizationDate, taskProgress, type TaskListItem, type TaskListQuery, type TaskListResponse } from "@/lib/task-list";
import { sytexLink } from "@/lib/task-order";
import { cached, SYNCED_CACHE_TTL_MS } from "@/server/memory-cache";
import { loadTaskSources, taskStatus } from "@/server/services/synced-data";
import { splitTechnicianAssignments } from "@/lib/technician-scoring";

type Sources = Awaited<ReturnType<typeof loadTaskSources>>;
type SourceRow = Sources["preventivos"][number] & { aprobado_con_pendientes_el?: Date | null };

const NO_PROJECT = "Sin proyecto informado";
const iso = (value: Date | null | undefined) => value && !Number.isNaN(value.getTime()) ? value.toISOString() : null;

type SyncedState = { status: string; syncedAt: Date | null; reviewAt?: Date | null };

/**
 * The n8n row keeps the status it had when n8n last wrote it; the direct synchronization reads Sytex again every run.
 * The newer of the two wins (the direct one when the n8n row has no sync time).
 */
export function newerStatus(row: Pick<SourceRow, "estado" | "sincronizado_el">, synced?: SyncedState): string | null {
  if (!synced?.status) return row.estado;
  const n8n = row.sincronizado_el?.getTime(), direct = synced.syncedAt?.getTime();
  if (n8n == null || Number.isNaN(n8n) || (direct != null && direct >= n8n)) return synced.status;
  return row.estado;
}

/** An FO form of the n8n tables (preventivos, or correctivos when they hold forms) as the "Tareas" screen shows it. */
export function taskListItemFromRow(row: SourceRow, type: "CORRECTIVE" | "PREVENTIVE", extra: { subZone?: string | null; endAnswer?: string | null; synced?: SyncedState } = {}): TaskListItem {
  const sourceStatus = newerStatus(row, extra.synced), status = taskStatus(sourceStatus), project = row.proyecto?.trim() || NO_PROJECT, zone = projectZone(project);
  const when = realizationDate({ status, endAnswer: extra.endAnswer, enRevision: row.en_revision_el ?? extra.synced?.reviewAt, enviado: row.enviado_el, aprobado: row.aprobado_el, aprobadoConPendientes: row.aprobado_con_pendientes_el ?? null });
  return {
    id: "fo-" + row.codigo, code: row.codigo, type,
    description: row.nombre ?? row.descripcion ?? row.tarea ?? "Sin descripción informada", progress: taskProgress(status), status, sourceStatus,
    project, zone: zone.zone, kind: zone.type, subZone: extra.subZone?.trim() || null, siteCode: row.codigos_sitios_afectados?.trim() || "Sin sitio informado",
    technicians: splitTechnicianAssignments([row.asignado_a, row.usuario_colaborador]),
    date: when.date, day: when.day, dateSource: when.source, planMonth: planMonth(row.fecha_plan),
    approvedAt: iso(row.aprobado_con_pendientes_el ?? row.aprobado_el), rejectedAt: iso(row.rechazado_el), rejections: row.cantidad_rechazos ?? 0,
    link: sytexLink(row.enlace),
  };
}

/** An FO form of the direct Sytex synchronization (preventive or corrective): closed on its "En revisión el" when it has no end answer. */
export function taskListItemFromForm(form: Sources["forms"][number], endAnswer?: string | null): TaskListItem {
  const status = taskStatus(form.status), zone = projectZone(form.project || NO_PROJECT);
  const when = realizationDate({ status, endAnswer, enRevision: form.reviewAt });
  const technicians = Array.isArray(form.technicians) ? form.technicians.filter((name): name is string => typeof name === "string" && name.trim() !== "") : [];
  return {
    id: "fo-" + form.code, code: form.code, type: form.type === "CORRECTIVO" ? "CORRECTIVE" : "PREVENTIVE", description: form.description || "Sin descripción informada",
    progress: taskProgress(status), status, sourceStatus: form.status || null, project: form.project || NO_PROJECT, zone: zone.zone, kind: zone.type,
    subZone: form.subZone?.trim() || null, siteCode: form.siteCode?.trim() || "Sin sitio informado", technicians: technicians.slice(0, 2),
    date: when.date, day: when.day, dateSource: when.source, planMonth: planMonth(form.planDate, true), approvedAt: null, rejectedAt: null, rejections: 0, link: sytexLink(form.link),
  };
}

/** Only FO forms (preventive and corrective); the correctivo tasks themselves (TA-…) are left out. */
export function buildTaskListItems({ correctivos, preventivos, forms, taskDates, endDates, formStates }: Sources): TaskListItem[] {
  const extra = (code: string) => ({ subZone: taskDates.get(code)?.subZone, endAnswer: endDates.get(code), synced: formStates?.get(code) });
  return [
    ...correctivos.filter((row) => isFormCode(row.codigo)).map((row) => taskListItemFromRow(row, "CORRECTIVE", extra(row.codigo))),
    ...preventivos.filter((row) => isFormCode(row.codigo)).map((row) => taskListItemFromRow(row, "PREVENTIVE", extra(row.codigo))),
    ...forms.map((form) => taskListItemFromForm(form, endDates.get(form.code))),
  ];
}

/** Every form of the screen, built from the kept Sytex read (at most one database read a minute). */
export function getTaskListItems(fresh = false): Promise<TaskListItem[]> {
  return cached("synced:task-list", SYNCED_CACHE_TTL_MS, async () => buildTaskListItems(await loadTaskSources(fresh)), fresh);
}

export async function listTasks(query: TaskListQuery, fresh = false): Promise<TaskListResponse> {
  return applyTaskListQuery(await getTaskListItems(fresh), query);
}
