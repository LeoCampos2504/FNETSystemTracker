import type { Prisma } from "@prisma/client";
import { CrewRole, ExternalSource, QuoteStatus, TaskCriticality, TaskStatus, TaskType } from "@/contracts";
import type { InternalTaskAssignment, PostgresQuote, PostgresSupply, SyncedCounts, SyncedData } from "@/contracts";
import { getPrismaClient } from "@/server/prisma";
import { getFuelData, getPendingBySites, getPendingData } from "@/server/services/operational-data";
import { normalizeQuoteStatus } from "@/lib/quote-status";
import { splitTechnicianAssignments } from "@/lib/technician-scoring";
import { assignmentMapKey, listActiveTaskAssignments } from "@/server/services/task-assignments";
import { cached, clearCache, SYNCED_CACHE_TTL_MS } from "@/server/memory-cache";
import { formAnswerDateTime, isFormEndQuestion } from "@/lib/form-execution-date";
import type { WorkspaceData } from "@/lib/workspace-data";

type DateLike = Date | null;
function iso(value: DateLike): string | null { return value?.toISOString() ?? null; }
function dateOnly(value: DateLike): string { return value ? value.toISOString().slice(0, 10) : "sin-fecha"; }
function decimal(value: Prisma.Decimal | null): string | null { return value?.toString() ?? null; }
function numberValue(value: Prisma.Decimal | null): number | null { return value === null ? null : Number(value.toString()); }
function normalized(value: string | null): string { return value?.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[\s-]+/g, "_") ?? ""; }

function jsonText(value: Prisma.JsonValue, keys: string[]): string | null {
  const wanted = new Set(keys.map((key) => normalized(key)));
  const visit = (candidate: unknown): string | null => {
    if (Array.isArray(candidate)) {
      for (const item of candidate) { const found = visit(item); if (found) return found; }
      return null;
    }
    if (!candidate || typeof candidate !== "object") return null;
    for (const [key, item] of Object.entries(candidate)) {
      if (wanted.has(normalized(key)) && (typeof item === "string" || typeof item === "number")) return String(item);
      const found = visit(item); if (found) return found;
    }
    return null;
  };
  return visit(value);
}

export function taskStatus(value: string | null): TaskStatus {
  const status = normalized(value);
  if (status.includes("IN_PROGRESS") || status.includes("PROCESS") || status.includes("PROCESO")) return TaskStatus.IN_PROGRESS;
  if (status.includes("IN_REVIEW") || status.includes("REVIEW") || status.includes("REVISION") || status.includes("REVISI")) return TaskStatus.IN_REVIEW;
  if (status.includes("ENVIAD") || status.includes("SENT")) return TaskStatus.SENT;
  if (status.includes("RECHAZ") || status.includes("REJECT")) return TaskStatus.REJECTED;
  if (status.includes("CANCEL")) return TaskStatus.CANCELLED;
  if ((status.includes("APROBAD") || status.includes("APPROVED") || status.includes("COMPLET")) && (status.includes("PENDIENT") || status.includes("PENDING") || status.includes("SNAG"))) return TaskStatus.APPROVED_WITH_PENDING;
  if (status.includes("APROBAD") || status.includes("APPROVED") || status.includes("COMPLET")) return TaskStatus.APPROVED;
  if (status.includes("OPEN") || status.includes("ABIER")) return TaskStatus.OPEN;
  return TaskStatus.OPEN;
}
export function quoteStatus(value: string | null): QuoteStatus { return normalizeQuoteStatus(value); }
function siteLabel(codes: string | null): string { return codes?.trim() || "Sin sitio informado"; }
function attributeValue(attributes: string | null, keys: string[]): string | null {
  if (!attributes) return null;
  const wanted = new Set(keys.map((key) => normalized(key)));
  const visit = (value: unknown): string | null => {
    if (Array.isArray(value)) { for (const item of value) { const found = visit(item); if (found) return found; } return null; }
    if (!value || typeof value !== "object") return null;
    for (const [key, item] of Object.entries(value)) {
      if (wanted.has(normalized(key)) && (typeof item === "string" || typeof item === "number")) return String(item);
      const found = visit(item); if (found) return found;
    }
    return null;
  };
  try { const found = visit(JSON.parse(attributes)); if (found) return found; }
  catch { const match = attributes.match(/(?:prioridad|priority|criticidad|criticality)\s*[:=]\s*["']?([^,"'}\n]+)/i); if (match?.[1]) return match[1].trim(); }
  return null;
}
export function taskPriority(attributes: string | null): string { return attributeValue(attributes, ["prioridad", "priority", "criticidad", "criticality"]) ?? "Sin prioridad informada"; }
export function taskCriticality(priority: string, status: string | null): TaskCriticality { const value = normalized(priority + " " + status); return value.includes("URGENT") || value.includes("CRITIC") ? TaskCriticality.URGENT : TaskCriticality.NORMAL; }

function mapTask(row: {
  id: bigint; codigo: string; nombre: string | null; descripcion: string | null; tarea: string | null; estado: string | null;
  proyecto: string | null; codigos_sitios_afectados: string | null; plantilla: string | null; fecha_plan: Date | null;
  creado_el: Date | null; cantidad_rechazos: number | null; enlace: string | null; abierto_el: Date | null; atributos: string | null;
  contratista_asignado: string | null; asignado_a: string | null; usuario_colaborador: string | null; sincronizado_el: Date;
}, type: TaskType, internalAssignment?: InternalTaskAssignment) {
  const plannedAt = row.fecha_plan;
  const priority = taskPriority(row.atributos);
  const siteCode = siteLabel(row.codigos_sitios_afectados);
  const assignmentNames = internalAssignment ? [internalAssignment.technicianPrimary, internalAssignment.technicianCollaborator] : type === TaskType.PREVENTIVE ? splitTechnicianAssignments([row.asignado_a, row.usuario_colaborador]) : [];
  const taskId = type.toLowerCase() + "-" + row.id.toString();
  return {
    id: taskId, taskCode: row.codigo, formCode: row.plantilla, type,
    description: row.nombre ?? row.descripcion ?? row.tarea ?? "Sin descripción informada",
    priority, criticality: taskCriticality(priority, row.estado), status: taskStatus(row.estado),
    scheduledDate: dateOnly(plannedAt), scheduledAt: iso(plannedAt), requestDate: iso(row.abierto_el ?? row.creado_el),
    assignedTo: row.asignado_a, collaborator: row.usuario_colaborador, contractor: row.contratista_asignado,
    siteId: siteCode, siteCode, zoneId: row.proyecto ?? "Sin proyecto informado", coordinates: { latitude: 0, longitude: 0 },
    assignments: assignmentNames.map((technicianId, index) => ({ technicianId, crewRole: index === 0 ? CrewRole.PRIMARY : CrewRole.COLLABORATOR })),
    arrivalAt: null, departureAt: null,
    rejections: Array.from({ length: row.cantidad_rechazos ?? 0 }, (_, index) => ({ id: taskId + "-rejection-" + (index + 1), taskId, rejectedAt: iso(plannedAt) ?? "", reason: null })),
    externalSource: ExternalSource.SYTEX, externalId: row.codigo, sourceUpdatedAt: row.sincronizado_el.toISOString(), externalUrl: row.enlace,
  };
}

type FormTaskInput = { code: string; type: string; project: string; siteCode: string; description: string; technicians: unknown; status: string; planDate: Date | null; link: string | null; syncedAt: Date; subZone?: string; requestedOn?: Date | null; finishedOn?: Date | null };
/** A form or corrective task from the direct Sytex synchronization, shown as a task of its zone. A corrective is shown by its task (TA-…), not by its forms. */
export function formTask(row: FormTaskInput) {
  const type = row.type === "CORRECTIVO" && row.code.startsWith("TA-") ? TaskType.CORRECTIVE : row.type === "PREVENTIVO" ? TaskType.PREVENTIVE : null;
  if (!type) return null;
  const technicians = Array.isArray(row.technicians) ? row.technicians.filter((name): name is string => typeof name === "string" && name.trim() !== "") : [];
  const priority = "Sin prioridad informada", siteCode = siteLabel(row.siteCode);
  return {
    id: "form-" + row.code, taskCode: row.code, formCode: null as string | null, type, description: row.description || "Sin descripción informada",
    priority, criticality: taskCriticality(priority, row.status), status: taskStatus(row.status),
    scheduledDate: dateOnly(row.planDate), scheduledAt: iso(row.planDate), requestDate: iso(row.requestedOn ?? null), completedDate: row.finishedOn ? dateOnly(row.finishedOn) : null as string | null, subZone: row.subZone || null as string | null,
    assignedTo: technicians[0] ?? null, collaborator: technicians[1] ?? null, contractor: null as string | null,
    siteId: siteCode, siteCode, zoneId: row.project || "Sin proyecto informado", coordinates: { latitude: 0, longitude: 0 },
    assignments: technicians.slice(0, 2).map((technicianId, index) => ({ technicianId, crewRole: index === 0 ? CrewRole.PRIMARY : CrewRole.COLLABORATOR })),
    arrivalAt: null as string | null, departureAt: null as string | null, rejections: [] as { id: string; taskId: string; rejectedAt: string; reason: string | null }[],
    externalSource: ExternalSource.SYTEX, externalId: row.code, sourceUpdatedAt: row.syncedAt.toISOString(), externalUrl: row.link,
  };
}

/*
 * Loaders. Each one reads only what its screens need and keeps the result for a minute (memory-cache), so the
 * dashboard, the task list and the old per-resource endpoints share one read of the Sytex tables. `fresh` is the
 * "Actualizar" button: it skips the kept copy. Internal assignments are always read again (small table, edited here).
 */
const CACHE = "synced:";
/** Forgets every kept Sytex read, e.g. after a synchronization or an import wrote new rows. */
export function clearSyncedCache() { clearCache(CACHE); }

const taskColumns = {
  id: true, codigo: true, nombre: true, descripcion: true, tarea: true, estado: true, proyecto: true, codigos_sitios_afectados: true, plantilla: true, fecha_plan: true,
  creado_el: true, abierto_el: true, atributos: true, contratista_asignado: true, asignado_a: true, usuario_colaborador: true, cantidad_rechazos: true, enlace: true, sincronizado_el: true,
  en_proceso_el: true, en_revision_el: true, enviado_el: true, aprobado_el: true, rechazado_el: true,
} as const;

/** Own table created by db:prepare-app: until it exists, tasks just come without sub-zone and real dates. */
async function readTaskDates() {
  try { return await getPrismaClient().sytex_task_dates.findMany({ orderBy: [{ import: { importedAt: "asc" } }, { id: "asc" }] }); }
  catch { return []; }
}

/**
 * "FECHA Y HORA DE FIN DE TAREAS" of each form (stored with the other form dates, topic EJECUCION, by the Sytex
 * synchronization). Only those answers are read. The newest download wins; inside it, the latest time.
 */
async function readFormEndDates(): Promise<Map<string, string>> {
  let rows: { formCode: string; question: string; answer: string; import: { importedAt: Date } }[];
  try {
    rows = await getPrismaClient().sytex_site_answers.findMany({
      where: { topic: "EJECUCION", question: { contains: "fin", mode: "insensitive" } },
      select: { formCode: true, question: true, answer: true, import: { select: { importedAt: true } } },
    });
  } catch { return new Map(); }
  const best = new Map<string, { at: number; value: string }>();
  for (const row of rows) {
    if (!isFormEndQuestion(row.question)) continue;
    const value = formAnswerDateTime(row.answer);
    if (!value) continue;
    const at = row.import.importedAt.getTime(), previous = best.get(row.formCode);
    if (!previous || at > previous.at || (at === previous.at && value > previous.value)) best.set(row.formCode, { at, value });
  }
  return new Map([...best].map(([code, { value }]) => [code, value]));
}

/** The Sytex tasks as stored (n8n tables plus the forms of the direct synchronization), read at most once a minute. */
export function loadTaskSources(fresh = false) {
  return cached(CACHE + "task-sources", SYNCED_CACHE_TTL_MS, async () => {
    const prisma = getPrismaClient();
    const [correctivos, preventivos, contexts, states, links, dates, endDates] = await Promise.all([
      prisma.correctivos.findMany({ select: { ...taskColumns, aprobado_con_pendientes_el: true }, orderBy: { actualizado_bd: "desc" } }),
      prisma.preventivos.findMany({ select: taskColumns, orderBy: { actualizado_bd: "desc" } }),
      prisma.sytex_supply_form_contexts.findMany({ include: { import: { select: { importedAt: true } } }, orderBy: [{ import: { importedAt: "asc" } }, { id: "asc" }] }),
      prisma.sytex_form_states.findMany({ include: { import: { select: { importedAt: true } } }, orderBy: [{ import: { importedAt: "asc" } }, { id: "asc" }] }),
      prisma.sytex_form_links.findMany({ select: { code: true, link: true } }),
      readTaskDates(),
      readFormEndDates(),
    ]);
    // Later imports win: each map keeps the last row of a code.
    const taskDates = new Map(dates.map((row) => [row.code, row]));
    const latest = new Map(contexts.map((row) => [row.code, row])), state = new Map(states.map((row) => [row.code, row])), link = new Map(links.map((row) => [row.code, row.link]));
    const skip = new Set([...correctivos, ...preventivos].map((row) => row.codigo));
    const formTasks = [...latest.values()].filter((row) => !skip.has(row.code)).flatMap((row) => {
      const task = formTask({ code: row.code, type: row.type, project: row.project, siteCode: row.siteCode, description: row.description, technicians: row.technicians, status: state.get(row.code)?.status ?? "", planDate: state.get(row.code)?.planDate ?? null, link: link.get(row.code) ?? null, syncedAt: row.import.importedAt, subZone: taskDates.get(row.code)?.subZone, requestedOn: taskDates.get(row.code)?.requestedOn, finishedOn: taskDates.get(row.code)?.finishedOn });
      return task ? [task] : [];
    });
    // Every FO form of the direct synchronization, preventive or corrective, for the "Tareas" screen.
    const forms = [...latest.values()].filter((row) => !skip.has(row.code) && /^FO-\d{2}-\d{5,6}$/.test(row.code)).map((row) => ({
      code: row.code, type: row.type, project: row.project, siteCode: row.siteCode, description: row.description, technicians: row.technicians,
      status: state.get(row.code)?.status ?? "", planDate: state.get(row.code)?.planDate ?? null, reviewAt: state.get(row.code)?.reviewAt ?? null, link: link.get(row.code) ?? null, subZone: taskDates.get(row.code)?.subZone ?? null,
    }));
    // The status each form had at the newest direct synchronization: it can be newer than the n8n row of the same form.
    const formStates = new Map([...state].map(([code, row]) => [code, { status: row.status, syncedAt: row.import?.importedAt ?? null, reviewAt: row.reviewAt ?? null }]));
    return { correctivos, preventivos, formTasks, forms, taskDates, endDates, formStates };
  }, fresh);
}

/** Every task as the dashboard and the old endpoints show it (same shape and order as before). */
export async function getSyncedTasks(fresh = false) {
  const [{ correctivos, preventivos, formTasks }, internalAssignments] = await Promise.all([loadTaskSources(fresh), listActiveTaskAssignments()]);
  return [
    ...correctivos.map((row) => mapTask(row, TaskType.CORRECTIVE, internalAssignments.get(assignmentMapKey("CORRECTIVO", row.codigo)))),
    ...preventivos.map((row) => mapTask(row, TaskType.PREVENTIVE, internalAssignments.get(assignmentMapKey("PREVENTIVO", row.codigo)))),
    ...formTasks,
  ];
}

export function getSyncedCounts(fresh = false): Promise<SyncedCounts> {
  return cached(CACHE + "counts", SYNCED_CACHE_TTL_MS, async () => {
    const prisma = getPrismaClient();
    const [correctivos, preventivos, cotizaciones, insumos] = await Promise.all([prisma.correctivos.count(), prisma.preventivos.count(), prisma.cotizaciones.count(), prisma.insumos.count()]);
    return { correctivos, preventivos, cotizaciones, insumos };
  }, fresh);
}

export async function getSyncedQuotes(fresh = false): Promise<PostgresQuote[]> {
  const [{ correctivos }, quotes] = await Promise.all([
    loadTaskSources(fresh),
    cached(CACHE + "quotes", SYNCED_CACHE_TTL_MS, () => getPrismaClient().cotizaciones.findMany({ select: { id: true, codigo: true, estado: true, proyecto: true, proveedor: true, total: true, divisa: true, codigo_tarea: true, codigo_sitio: true, nombre_sitio: true, fecha_creacion: true, actualizado_bd: true, sincronizado_el: true, enlace: true }, orderBy: { actualizado_bd: "desc" } }), fresh),
  ]);
  const correctiveCodes = new Set(correctivos.map((row) => row.codigo));
  return quotes.map((row) => ({ id: row.id.toString(), code: row.codigo, status: quoteStatus(row.estado), sourceStatus: row.estado, syncedAt: row.sincronizado_el.toISOString(), zoneId: row.codigo_sitio ?? "Sin sitio informado", projectId: row.proyecto, supplier: row.proveedor, total: decimal(row.total), currency: row.divisa, taskCode: row.codigo_tarea, relatedCorrectiveCode: row.codigo_tarea && correctiveCodes.has(row.codigo_tarea) ? row.codigo_tarea : null, siteCode: row.codigo_sitio, siteName: row.nombre_sitio, createdAt: iso(row.fecha_creacion), updatedAt: row.actualizado_bd.toISOString(), link: row.enlace }));
}

/**
 * Insumos are the only rows read with `raw_data` (the technician and the last editor live there). Only the insumos
 * screens ask for them; the JSON is reduced to those two names right away and not kept.
 */
export function getSyncedSupplies(fresh = false): Promise<PostgresSupply[]> {
  return cached(CACHE + "supplies", SYNCED_CACHE_TTL_MS, async () => {
    const [{ preventivos }, insumos] = await Promise.all([
      loadTaskSources(fresh),
      getPrismaClient().insumos.findMany({ select: { id: true, formulario: true, grupo: true, indice: true, cantidad: true, descripcion: true, provisto_por: true, codigo_sitio: true, nombre_sitio: true, estado: true, imagen: true, ultima_edicion_el: true, sincronizado_el: true, raw_data: true }, orderBy: { actualizado_bd: "desc" } }),
    ]);
    const preventiveByForm = new Map(preventivos.map((row) => [row.codigo, row]));
    return insumos.map((row) => ({
      id: row.id.toString(), formulario: row.formulario, grupo: row.grupo, indice: row.indice, quantity: numberValue(row.cantidad), description: row.descripcion,
      provider: row.provisto_por, siteCode: row.codigo_sitio, siteName: row.nombre_sitio, status: row.estado, image: row.imagen,
      technician: jsonText(row.raw_data, ["tecnico", "technician", "asignado_a", "assigned_to", "responsable", "usuario_responsable"]) ?? preventiveByForm.get(row.formulario)?.asignado_a ?? null,
      lastEditedBy: jsonText(row.raw_data, ["ultima_edicion_por", "last_edited_by", "edited_by", "updated_by", "editor"]), lastEditedAt: iso(row.ultima_edicion_el),
      syncedAt: row.sincronizado_el.toISOString(),
    }));
  }, fresh);
}

const fuelData = (fresh: boolean) => cached(CACHE + "fuel", SYNCED_CACHE_TTL_MS, () => getFuelData(), fresh);
const pendingData = (fresh: boolean) => cached(CACHE + "pending", SYNCED_CACHE_TTL_MS, () => getPendingData(), fresh);
/** Open pendings of the sites that have tasks; the sites only change when the task sources do. */
const pendingBySiteData = (fresh: boolean) => cached(CACHE + "pending-by-site", SYNCED_CACHE_TTL_MS, async () => {
  const { correctivos, preventivos, formTasks } = await loadTaskSources(fresh);
  return getPendingBySites([...correctivos.map((row) => siteLabel(row.codigos_sitios_afectados)), ...preventivos.map((row) => siteLabel(row.codigos_sitios_afectados)), ...formTasks.map((task) => task.siteCode)]);
}, fresh);

/**
 * What the main screen needs (dashboard, zone lists, quotations): the tasks and quotations plus the fuel and
 * pending metrics, without the insumos, the fuel loads or the pending rows themselves, which no part of it shows.
 */
export async function getWorkspaceData(fresh = false): Promise<WorkspaceData> {
  const [counts, tasks, quotes, fuel, pending, pendingBySite] = await Promise.all([getSyncedCounts(fresh), getSyncedTasks(fresh), getSyncedQuotes(fresh), fuelData(fresh), pendingData(fresh), pendingBySiteData(fresh)]);
  return { source: "postgresql", counts, tasks, quotes, fuelMetrics: fuel.metrics, pendingMetrics: pending.metrics, pendingBySite };
}

/** Everything, as /api/synced-data always returned it (kept for external readers such as the agent scripts). */
export async function getSyncedData(fresh = false): Promise<SyncedData> {
  const [workspace, insumos, fuel, pending] = await Promise.all([getWorkspaceData(fresh), getSyncedSupplies(fresh), fuelData(fresh), pendingData(fresh)]);
  return { source: workspace.source, counts: workspace.counts, tasks: workspace.tasks, quotes: workspace.quotes, insumos, fuel: fuel.items, fuelMetrics: fuel.metrics, pendientes: pending.items, pendingMetrics: pending.metrics, pendingBySite: workspace.pendingBySite };
}
