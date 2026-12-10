import { TaskType } from "@/contracts";
import { projectZone } from "@/lib/filters";
import { applyTaskListQuery, dateColumnDay, realizationDate, type TaskListItem, type TaskListQuery, type TaskListResponse } from "@/lib/task-list";
import { sytexLink } from "@/lib/task-order";
import { cached, SYNCED_CACHE_TTL_MS } from "@/server/memory-cache";
import { loadTaskSources, taskStatus } from "@/server/services/synced-data";
import { splitTechnicianAssignments } from "@/lib/technician-scoring";

type Sources = Awaited<ReturnType<typeof loadTaskSources>>;
type SourceRow = Sources["preventivos"][number] & { aprobado_con_pendientes_el?: Date | null };

const NO_PROJECT = "Sin proyecto informado";
const iso = (value: Date | null | undefined) => value && !Number.isNaN(value.getTime()) ? value.toISOString() : null;

/** One row of the n8n tables (correctivos / preventivos) as the "Tareas" screen shows it. */
export function taskListItemFromRow(row: SourceRow, type: "CORRECTIVE" | "PREVENTIVE", dates?: { subZone?: string | null; finishedOn?: Date | null }): TaskListItem {
  const status = taskStatus(row.estado), project = row.proyecto?.trim() || NO_PROJECT, zone = projectZone(project);
  const when = realizationDate({
    status, enRevision: row.en_revision_el, enviado: row.enviado_el, finishedDay: dateColumnDay(dates?.finishedOn), enProceso: row.en_proceso_el,
    aprobado: row.aprobado_el, aprobadoConPendientes: row.aprobado_con_pendientes_el ?? null, plan: row.fecha_plan,
  });
  return {
    id: type.toLowerCase() + "-" + row.id.toString(), code: row.codigo, type,
    description: row.nombre ?? row.descripcion ?? row.tarea ?? "Sin descripción informada", status, sourceStatus: row.estado,
    project, zone: zone.zone, kind: zone.type, subZone: dates?.subZone?.trim() || null, siteCode: row.codigos_sitios_afectados?.trim() || "Sin sitio informado",
    technicians: splitTechnicianAssignments([row.asignado_a, row.usuario_colaborador]),
    date: when.date, day: when.day, dateSource: when.source, planDay: realizationDate({ status: "", plan: row.fecha_plan }).day,
    approvedAt: iso(row.aprobado_con_pendientes_el ?? row.aprobado_el), rejectedAt: iso(row.rechazado_el), rejections: row.cantidad_rechazos ?? 0,
    link: sytexLink(row.enlace),
  };
}

/** A form of the direct Sytex synchronization: it only has the plan day and the "Fecha de fin" day. */
export function taskListItemFromForm(task: Sources["formTasks"][number]): TaskListItem {
  const zone = projectZone(task.zoneId), planDay = /^\d{4}-\d{2}-\d{2}$/.test(task.scheduledDate) ? task.scheduledDate : null;
  const when = realizationDate({ status: task.status, finishedDay: task.completedDate, planDay });
  return {
    id: task.id, code: task.taskCode, type: task.type === TaskType.CORRECTIVE ? "CORRECTIVE" : "PREVENTIVE", description: task.description,
    status: task.status, sourceStatus: null, project: task.zoneId, zone: zone.zone, kind: zone.type, subZone: task.subZone, siteCode: task.siteCode,
    technicians: [task.assignedTo, task.collaborator].filter((name): name is string => !!name),
    date: when.date, day: when.day, dateSource: when.source, planDay, approvedAt: null, rejectedAt: null, rejections: 0, link: sytexLink(task.externalUrl),
  };
}

export function buildTaskListItems({ correctivos, preventivos, formTasks, taskDates }: Sources): TaskListItem[] {
  return [
    ...correctivos.map((row) => taskListItemFromRow(row, "CORRECTIVE", taskDates.get(row.codigo))),
    ...preventivos.map((row) => taskListItemFromRow(row, "PREVENTIVE", taskDates.get(row.codigo))),
    ...formTasks.map(taskListItemFromForm),
  ];
}

/** Every task of the screen, built from the kept Sytex read (at most one database read a minute). */
export function getTaskListItems(fresh = false): Promise<TaskListItem[]> {
  return cached("synced:task-list", SYNCED_CACHE_TTL_MS, async () => buildTaskListItems(await loadTaskSources(fresh)), fresh);
}

export async function listTasks(query: TaskListQuery, fresh = false): Promise<TaskListResponse> {
  return applyTaskListQuery(await getTaskListItems(fresh), query);
}
