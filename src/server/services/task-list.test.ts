import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  correctivos: vi.fn(), preventivos: vi.fn(), supplies: vi.fn(), quotes: vi.fn(), contexts: vi.fn(), states: vi.fn(), dates: vi.fn(), answers: vi.fn(), pendingBySite: vi.fn(),
}));
vi.mock("@/server/prisma", () => ({ getPrismaClient: () => ({
  correctivos: { findMany: m.correctivos, count: async () => 1 },
  preventivos: { findMany: m.preventivos, count: async () => 1 },
  cotizaciones: { findMany: m.quotes, count: async () => 0 },
  insumos: { findMany: m.supplies, count: async () => 1 },
  sytex_supply_form_contexts: { findMany: m.contexts },
  sytex_form_states: { findMany: m.states },
  sytex_form_links: { findMany: async () => [] },
  sytex_task_dates: { findMany: m.dates },
  sytex_site_answers: { findMany: m.answers },
}) }));
vi.mock("@/server/services/operational-data", () => ({
  getFuelData: async () => ({ items: [{ id: "f1" }], metrics: { totalCharges: 1 } }),
  getPendingData: async () => ({ items: [{ id: "p1" }], metrics: { total: 1 } }),
  getPendingBySites: m.pendingBySite,
}));
vi.mock("@/server/services/task-assignments", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/server/services/task-assignments")>(),
  listActiveTaskAssignments: async () => new Map(),
}));
import { clearSyncedCache, getSyncedData, getWorkspaceData } from "./synced-data";
import { listTasks } from "./task-list";
import { parseTaskListQuery } from "@/lib/task-list";

const synced = new Date("2026-12-09T12:00:00Z");
const row = (over: object) => ({
  id: BigInt(1), codigo: "FO-26-100001", nombre: "Mantenimiento GE", descripcion: null, tarea: null, estado: "Aprobado", proyecto: "NON - MPC Mantenimiento Preventivo",
  codigos_sitios_afectados: "ST00078", plantilla: null, fecha_plan: new Date("2026-12-01T03:00:00Z"), creado_el: null, abierto_el: null, atributos: null,
  contratista_asignado: null, asignado_a: "Técnico Uno", usuario_colaborador: "Técnico Dos", cantidad_rechazos: 0, enlace: "https://claro.sytex.io/d/f/1",
  sincronizado_el: synced, en_proceso_el: null, en_revision_el: new Date("2026-12-09T01:00:00Z"), enviado_el: null, aprobado_el: new Date("2026-12-09T14:00:00Z"), rechazado_el: null, ...over,
});
const query = (search: string) => parseTaskListQuery(new URLSearchParams(search));

beforeEach(() => {
  clearSyncedCache();
  vi.clearAllMocks();
  m.preventivos.mockResolvedValue([row({}), row({ id: BigInt(2), codigo: "FO-26-100002", estado: "Abierto", en_revision_el: null, fecha_plan: new Date("2026-12-15T03:00:00Z"), proyecto: "PCS - MPC Preventivo" })]);
  m.correctivos.mockResolvedValue([row({ id: BigInt(3), codigo: "TA-26-50001", estado: "Rechazado", proyecto: "NON - MCC Correctivo", rechazado_el: new Date("2026-12-10T12:00:00Z"), cantidad_rechazos: 2, aprobado_con_pendientes_el: null })]);
  m.contexts.mockResolvedValue([
    { code: "FO-26-99999", type: "PREVENTIVO", project: "BAS - MPC Preventivo", siteCode: "ST1", siteName: "", description: "Form directo", technicians: ["Ana"], import: { importedAt: synced } },
    // A corrective FO form: it only exists in the direct synchronization (the n8n correctivos table holds the TA task).
    { code: "FO-26-773997", type: "CORRECTIVO", project: "NON - MCC Correctivo", siteCode: "ST00122", siteName: "", description: "Correctivo civil", technicians: ["Beto"], import: { importedAt: synced } },
  ]);
  m.states.mockResolvedValue([{ code: "FO-26-99999", status: "Aprobado", planDate: new Date("2026-12-02T00:00:00Z") }, { code: "FO-26-773997", status: "En revisión", planDate: new Date("2026-12-01T00:00:00Z") }]);
  // The task of FO-26-773997 ended on 07/12 in Sytex: that is not when the technician finished the form.
  m.dates.mockResolvedValue([{ code: "FO-26-99999", subZone: "Centro", requestedOn: null, startedOn: null, finishedOn: new Date("2026-12-05T00:00:00Z") }, { code: "FO-26-100001", subZone: "Jujuy", finishedOn: null }, { code: "FO-26-773997", subZone: "", finishedOn: new Date("2026-12-07T00:00:00Z") }]);
  m.answers.mockResolvedValue([
    { formCode: "FO-26-773997", question: "FECHA Y HORA DE FIN DE TAREAS", answer: "2026-12-03 16:34", import: { importedAt: synced } },
    { formCode: "FO-26-773997", question: "Fecha y Hora de Inicio de tareas", answer: "2026-12-03 09:10", import: { importedAt: synced } },
    { formCode: "FO-26-100001", question: "Fecha y hora de fin de tareas", answer: "07/12/2026 18:05", import: { importedAt: new Date("2026-12-08T12:00:00Z") } },
    { formCode: "FO-26-100001", question: "Fecha y hora de fin de tareas", answer: "08/12/2026 18:05", import: { importedAt: synced } },
  ]);
  m.quotes.mockResolvedValue([]);
  m.supplies.mockResolvedValue([]);
  m.pendingBySite.mockResolvedValue({});
});

describe("Tareas endpoint service", () => {
  it("lists only FO forms, preventive and corrective, dated by the end-of-tasks answer", async () => {
    const result = await listTasks(query(""));
    expect(result.items.map((t) => [t.code, t.type, t.progress, t.zone, t.subZone, t.day, t.dateSource, t.planMonth])).toEqual([
      ["FO-26-100001", "PREVENTIVE", "REALIZADO", "NON", "Jujuy", "2026-12-08", "FIN_TAREAS", "2026-12"],
      ["FO-26-773997", "CORRECTIVE", "REALIZADO", "NON", null, "2026-12-03", "FIN_TAREAS", "2026-12"],
      ["FO-26-99999", "PREVENTIVE", "REALIZADO", "BAS", "Centro", null, "SIN_FECHA", "2026-12"],
      ["FO-26-100002", "PREVENTIVE", "PENDIENTE", "PCS", null, null, "SIN_FECHA", "2026-12"],
    ]);
    // The newest download's answer wins; Argentina time.
    expect(result.items[0]).toMatchObject({ date: "2026-12-08T21:05:00.000Z", approvedAt: "2026-12-09T14:00:00.000Z", technicians: ["Técnico Uno", "Técnico Dos"], link: "https://claro.sytex.io/d/f/1" });
    // FO-26-773997 (ST00122, NON): 3 dic 2026 16:34, not the 07/12 end of its task.
    expect(result.items[1]).toMatchObject({ date: "2026-12-03T19:34:00.000Z", siteCode: "ST00122", status: "IN_REVIEW", technicians: ["Beto"] });
    expect(result.items.some((t) => t.code.startsWith("TA-"))).toBe(false);
  });
  it("falls back to the moment it was closed in Sytex when the form has no end answer", async () => {
    m.answers.mockResolvedValue([]);
    const result = await listTasks(query("progress=REALIZADO&type=PREVENTIVE"));
    expect(result.items.map((t) => [t.code, t.day, t.dateSource])).toEqual([["FO-26-100001", "2026-12-08", "EN_REVISION"], ["FO-26-99999", null, "SIN_FECHA"]]);
  });
  it("counts an En revisión form as Realizado in its month even without any end date", async () => {
    m.answers.mockResolvedValue([]);
    const result = await listTasks(query("month=2026-12&place=BAS"));
    m.states.mockResolvedValue([{ code: "FO-26-99999", status: "En revisión", planDate: new Date("2026-12-02T00:00:00Z"), import: { importedAt: synced } }]);
    clearSyncedCache();
    const review = await listTasks(query("month=2026-12&place=BAS"));
    expect(result.progressCounts.REALIZADO).toBe(1);
    expect(review.items.map((t) => [t.code, t.status, t.progress, t.dateSource])).toEqual([["FO-26-99999", "IN_REVIEW", "REALIZADO", "SIN_FECHA"]]);
    expect(review.progressCounts).toEqual({ REALIZADO: 1 });
    expect(review.statusCounts).toMatchObject({ IN_REVIEW: 1 });
    // Not hidden in a shorter period of its plan month either.
    expect((await listTasks(query("week=2026-12-09&progress=REALIZADO&place=BAS"))).items.map((t) => t.code)).toEqual(["FO-26-99999"]);
  });
  it("dates a form without end answer by its \"En revisión el\" in Sytex, so it can be filtered by day", async () => {
    // FO-26-794088 (ST00206, NON correctivo): En revisión el 2026-12-09 16:34:55 (Argentina).
    m.contexts.mockResolvedValue([{ code: "FO-26-794088", type: "CORRECTIVO", project: "NON - MCCIntegral Mantenimiento Correctivo Civil O&M", siteCode: "ST00206", siteName: "", description: "Mantenimiento Correctivo Civil O&M", technicians: [], import: { importedAt: synced } }]);
    m.states.mockResolvedValue([{ code: "FO-26-794088", status: "En revisión", planDate: new Date("2026-12-15T00:00:00Z"), reviewAt: new Date("2026-12-09T19:34:55.196Z"), import: { importedAt: synced } }]);
    m.answers.mockResolvedValue([]);
    const result = await listTasks(query("day=2026-12-09&place=NON&type=CORRECTIVE"));
    expect(result.items.map((t) => [t.code, t.progress, t.day, t.dateSource, t.date])).toEqual([["FO-26-794088", "REALIZADO", "2026-12-09", "EN_REVISION", "2026-12-09T19:34:55.196Z"]]);
    expect((await listTasks(query("day=2026-12-10&place=NON&type=CORRECTIVE"))).items).toEqual([]);
    // An n8n row without its own review time takes the one of the direct synchronization.
    m.correctivos.mockResolvedValue([row({ id: BigInt(5), codigo: "FO-26-793261", estado: "En revisión", proyecto: "NON - MCCIntegral", en_revision_el: null, aprobado_el: null, aprobado_con_pendientes_el: null })]);
    m.states.mockResolvedValue([{ code: "FO-26-793261", status: "En revisión", planDate: null, reviewAt: new Date("2026-12-09T15:03:07.739Z"), import: { importedAt: synced } }]);
    clearSyncedCache();
    expect((await listTasks(query("type=CORRECTIVE"))).items.map((t) => [t.code, t.day, t.dateSource])).toContainEqual(["FO-26-793261", "2026-12-09", "EN_REVISION"]);
  });
  it("takes the newer status when the n8n row is older than the direct synchronization", async () => {
    // FO-26-793247 (correctivo, JU00084, NON): n8n kept "En proceso", Sytex has it En revisión since the technician closed it.
    m.correctivos.mockResolvedValue([row({ id: BigInt(4), codigo: "FO-26-793247", estado: "En proceso", proyecto: "NON - MCC Correctivo", codigos_sitios_afectados: "JU00084",
      sincronizado_el: new Date("2026-12-01T12:00:00Z"), en_revision_el: null, aprobado_el: null, aprobado_con_pendientes_el: null })]);
    m.states.mockResolvedValue([{ code: "FO-26-793247", status: "En revisión", planDate: new Date("2026-12-01T00:00:00Z"), import: { importedAt: synced } }]);
    m.answers.mockResolvedValue([]);
    const result = await listTasks(query("month=2026-12&place=NON&type=CORRECTIVE"));
    expect(result.items.map((t) => [t.code, t.status, t.sourceStatus, t.progress])).toEqual([["FO-26-793247", "IN_REVIEW", "En revisión", "REALIZADO"]]);
    expect(result.progressCounts).toEqual({ REALIZADO: 1 });
    // A newer n8n row keeps its own status.
    m.states.mockResolvedValue([{ code: "FO-26-793247", status: "Abierto", planDate: null, import: { importedAt: new Date("2026-11-30T12:00:00Z") } }]);
    clearSyncedCache();
    expect((await listTasks(query("type=CORRECTIVE&place=NON"))).items.find((t) => t.code === "FO-26-793247")?.status).toBe("IN_PROGRESS");
  });
  it("filters by day in Argentina, corrective forms and zone; pending forms by plan month", async () => {
    // FO-26-99999 is done with no date at all: it shows on every day of its plan month instead of vanishing.
    expect((await listTasks(query("day=2026-12-03&progress=REALIZADO"))).items.map((t) => [t.code, t.dateSource])).toEqual([["FO-26-773997", "FIN_TAREAS"], ["FO-26-99999", "SIN_FECHA"]]);
    expect((await listTasks(query("type=CORRECTIVE"))).items.map((t) => t.code)).toEqual(["FO-26-773997"]);
    expect((await listTasks(query("place=PCS&month=2026-12&progress=PENDIENTE"))).items.map((t) => t.code)).toEqual(["FO-26-100002"]);
    expect((await listTasks(query("month=2026-11"))).items).toEqual([]);
  });
  it("reads the Sytex tables once a minute; Actualizar reads them again", async () => {
    await listTasks(query(""));
    await listTasks(query("day=2026-12-08"));
    await getWorkspaceData();
    expect(m.preventivos).toHaveBeenCalledTimes(1);
    expect(m.answers).toHaveBeenCalledTimes(1);
    expect(m.answers.mock.calls[0][0].where).toMatchObject({ topic: "EJECUCION" });
    await listTasks(query(""), true);
    expect(m.preventivos).toHaveBeenCalledTimes(2);
  });
});

describe("main screen data", () => {
  it("leaves out insumos, fuel loads and pending rows and never reads raw_data", async () => {
    const data = await getWorkspaceData();
    expect(Object.keys(data).sort()).toEqual(["counts", "fuelMetrics", "pendingBySite", "pendingMetrics", "quotes", "source", "tasks"]);
    expect(data.tasks).toHaveLength(4);
    expect(m.supplies).not.toHaveBeenCalled();
    for (const [args] of [...m.preventivos.mock.calls, ...m.correctivos.mock.calls]) expect(args.select.raw_data).toBeUndefined();
  });
  it("keeps the full /api/synced-data answer identical in shape", async () => {
    const data = await getSyncedData();
    expect(Object.keys(data).sort()).toEqual(["counts", "fuel", "fuelMetrics", "insumos", "pendientes", "pendingBySite", "pendingMetrics", "quotes", "source", "tasks"]);
    expect(data.fuel).toEqual([{ id: "f1" }]);
    expect(data.pendientes).toEqual([{ id: "p1" }]);
    expect(data.tasks.map((t) => t.taskCode)).toEqual(["TA-26-50001", "FO-26-100001", "FO-26-100002", "FO-26-99999"]);
    expect(m.pendingBySite).toHaveBeenCalledWith(["ST00078", "ST00078", "ST00078", "ST1"]);
  });
});
