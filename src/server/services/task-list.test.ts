import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  correctivos: vi.fn(), preventivos: vi.fn(), supplies: vi.fn(), quotes: vi.fn(), contexts: vi.fn(), states: vi.fn(), dates: vi.fn(), pendingBySite: vi.fn(),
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
  m.contexts.mockResolvedValue([{ code: "FO-26-99999", type: "PREVENTIVO", project: "BAS - MPC Preventivo", siteCode: "ST1", siteName: "", description: "Form directo", technicians: ["Ana"], import: { importedAt: synced } }]);
  m.states.mockResolvedValue([{ code: "FO-26-99999", status: "Aprobado", planDate: new Date("2026-12-02T00:00:00Z") }]);
  m.dates.mockResolvedValue([{ code: "FO-26-99999", subZone: "Centro", requestedOn: null, startedOn: null, finishedOn: new Date("2026-12-05T00:00:00Z") }, { code: "FO-26-100001", subZone: "Jujuy", finishedOn: null }]);
  m.quotes.mockResolvedValue([]);
  m.supplies.mockResolvedValue([]);
  m.pendingBySite.mockResolvedValue({});
});

describe("Tareas endpoint service", () => {
  it("dates every task by realization, plan or fallback, with zone and sub-zone", async () => {
    const result = await listTasks(query(""));
    expect(result.items.map((t) => [t.code, t.zone, t.subZone, t.day, t.dateSource])).toEqual([
      ["FO-26-100002", "PCS", null, "2026-12-15", "PLAN"],
      ["FO-26-100001", "NON", "Jujuy", "2026-12-08", "EN_REVISION"],
      ["FO-26-99999", "BAS", "Centro", "2026-12-05", "FIN_SYTEX"],
      ["TA-26-50001", "NON", null, "2026-12-01", "PLAN"],
    ]);
    expect(result.items[1]).toMatchObject({ approvedAt: "2026-12-09T14:00:00.000Z", technicians: ["Técnico Uno", "Técnico Dos"], link: "https://claro.sytex.io/d/f/1", planDay: "2026-12-01" });
    expect(result.items[3]).toMatchObject({ status: "REJECTED", type: "CORRECTIVE", rejectedAt: "2026-12-10T12:00:00.000Z", rejections: 2 });
  });
  it("filters by day in Argentina and by zone", async () => {
    expect((await listTasks(query("day=2026-12-08"))).items.map((t) => t.code)).toEqual(["FO-26-100001"]);
    expect((await listTasks(query("place=NON&status=REJECTED"))).items.map((t) => t.code)).toEqual(["TA-26-50001"]);
  });
  it("reads the Sytex tables once a minute; Actualizar reads them again", async () => {
    await listTasks(query(""));
    await listTasks(query("day=2026-12-08"));
    await getWorkspaceData();
    expect(m.preventivos).toHaveBeenCalledTimes(1);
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
