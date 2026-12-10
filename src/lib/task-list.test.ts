import { describe, expect, it } from "vitest";
import { applyTaskListQuery, argentinaDay, dateColumnDay, parseTaskListQuery, realizationDate, taskListSearch, type TaskListItem } from "./task-list";

const at = (value: string) => new Date(value);
const item = (over: Partial<TaskListItem>): TaskListItem => ({
  id: over.code ?? "x", code: "FO-26-100000", type: "PREVENTIVE", description: "Mantenimiento", status: "APPROVED", sourceStatus: null,
  project: "NON - MPC Mantenimiento Preventivo", zone: "NON", kind: "PREVENTIVO", subZone: null, siteCode: "ST001", technicians: [],
  date: null, day: null, dateSource: "SIN_FECHA", planDay: null, approvedAt: null, rejectedAt: null, rejections: 0, link: null, ...over,
});
const query = (search: string) => parseTaskListQuery(new URLSearchParams(search));

describe("realization date of a task", () => {
  it("uses the moment the form passed to En revisión, as an Argentina day", () => {
    // 02:30 UTC of the 9th is still the 8th in Buenos Aires.
    expect(realizationDate({ status: "APPROVED", enRevision: at("2026-12-09T02:30:00Z"), enviado: at("2026-12-10T12:00:00Z"), plan: at("2026-12-01T03:00:00Z") }))
      .toEqual({ date: "2026-12-09T02:30:00.000Z", day: "2026-12-08", source: "EN_REVISION" });
  });
  it("falls back to sent, Sytex end day, start and approval, in that order, and says so", () => {
    expect(realizationDate({ status: "IN_REVIEW", enviado: at("2026-12-05T15:00:00Z"), enProceso: at("2026-12-04T15:00:00Z") }).source).toBe("ENVIADO");
    expect(realizationDate({ status: "APPROVED", finishedDay: "2026-12-03", enProceso: at("2026-12-02T15:00:00Z") })).toEqual({ date: "2026-12-03", day: "2026-12-03", source: "FIN_SYTEX" });
    expect(realizationDate({ status: "APPROVED", enProceso: at("2026-12-02T15:00:00Z"), aprobado: at("2026-12-06T15:00:00Z") }).source).toBe("INICIO");
    expect(realizationDate({ status: "APPROVED_WITH_PENDING", aprobado: at("2026-12-06T15:00:00Z"), aprobadoConPendientes: at("2026-12-07T15:00:00Z") })).toMatchObject({ day: "2026-12-07", source: "APROBADO" });
    expect(realizationDate({ status: "APPROVED", planDay: "2026-12-01" })).toMatchObject({ day: "2026-12-01", source: "PLAN" });
    expect(realizationDate({ status: "APPROVED" })).toEqual({ date: null, day: null, source: "SIN_FECHA" });
  });
  it("shows the plan date of a task not done yet, even if it was closed before and rejected", () => {
    expect(realizationDate({ status: "OPEN", plan: at("2026-12-15T03:00:00Z") })).toMatchObject({ day: "2026-12-15", source: "PLAN" });
    expect(realizationDate({ status: "REJECTED", enRevision: at("2026-12-02T15:00:00Z"), plan: at("2026-12-01T03:00:00Z") })).toMatchObject({ day: "2026-12-01", source: "PLAN" });
    expect(realizationDate({ status: "IN_PROGRESS", enProceso: at("2026-12-02T15:00:00Z") }).source).toBe("SIN_FECHA");
  });
  it("keeps Postgres DATE columns on their own day", () => {
    expect(dateColumnDay(at("2026-12-08T00:00:00Z"))).toBe("2026-12-08");
    expect(argentinaDay("2026-12-08")).toBe("2026-12-08");
    expect(argentinaDay(at("2026-12-08T03:00:00Z"))).toBe("2026-12-08");
    expect(argentinaDay(at("2026-12-08T02:59:59Z"))).toBe("2026-12-07");
  });
});

describe("task list filters", () => {
  it("reads a day, a week (Monday to Sunday) or a range, and ignores invalid values", () => {
    expect(query("day=2026-12-08")).toMatchObject({ from: "2026-12-08", to: "2026-12-08" });
    expect(query("week=2026-12-13")).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(query("week=2026-12-07")).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(query("from=2026-12-01&to=nope&status=APPROVED,BOGUS&type=X&pageSize=9999&page=-2")).toMatchObject({ from: "2026-12-01", to: "", statuses: ["APPROVED"], type: "", pageSize: 500, page: 1 });
    const back = query(taskListSearch({ from: "2026-12-07", to: "2026-12-13", statuses: ["OPEN", "REJECTED"], places: ["NON", "NOA|Metán"], kind: "CORRECTIVO", type: "CORRECTIVE", q: "st 1", order: "asc", page: 2, pageSize: 50 }));
    expect(back).toEqual({ from: "2026-12-07", to: "2026-12-13", statuses: ["OPEN", "REJECTED"], places: ["NON", "NOA|Metán"], kind: "CORRECTIVO", type: "CORRECTIVE", q: "st 1", order: "asc", page: 2, pageSize: 50 });
  });

  const tasks = [
    item({ code: "A", zone: "NON", status: "APPROVED", date: "2026-12-08T13:00:00.000Z", day: "2026-12-08" }),
    item({ code: "B", zone: "NON", status: "OPEN", date: "2026-12-14T03:00:00.000Z", day: "2026-12-14", dateSource: "PLAN" }),
    item({ code: "C", zone: "PCS", status: "REJECTED", date: "2026-12-09T02:30:00.000Z", day: "2026-12-08", type: "CORRECTIVE", kind: "CORRECTIVO" }),
    item({ code: "D", zone: "NOA", subZone: "Metán", status: "APPROVED", date: "2026-12-07", day: "2026-12-07" }),
    item({ code: "E", zone: "NOA", subZone: "Jujuy", status: "IN_REVIEW", date: "2026-12-10T12:00:00.000Z", day: "2026-12-10" }),
    item({ code: "F", zone: "BAS", status: "OPEN" }),
  ];

  it("filters by Argentina day and sorts newest first, tasks without date last", () => {
    expect(applyTaskListQuery(tasks, query("day=2026-12-08")).items.map((t) => t.code)).toEqual(["C", "A"]);
    expect(applyTaskListQuery(tasks, query("")).items.map((t) => t.code)).toEqual(["B", "E", "C", "A", "D", "F"]);
    expect(applyTaskListQuery(tasks, query("order=asc")).items.map((t) => t.code)).toEqual(["D", "A", "C", "E", "B", "F"]);
  });
  it("filters by week, status and type, and counts statuses within the other filters", () => {
    const week = applyTaskListQuery(tasks, query("week=2026-12-09&status=APPROVED"));
    expect(week.items.map((t) => t.code)).toEqual(["A", "D"]);
    expect(week.statusCounts).toEqual({ APPROVED: 2, REJECTED: 1, IN_REVIEW: 1 });
    expect(applyTaskListQuery(tasks, query("type=CORRECTIVE")).items.map((t) => t.code)).toEqual(["C"]);
    expect(applyTaskListQuery(tasks, query("kind=PREVENTIVO&status=OPEN")).items.map((t) => t.code)).toEqual(["B", "F"]);
  });
  it("separates by operation: zone and sub-zone filter, per-zone status counts", () => {
    const result = applyTaskListQuery(tasks, query("place=NOA|Metán&place=PCS"));
    expect(result.items.map((t) => t.code)).toEqual(["C", "D"]);
    expect(result.zones).toEqual([
      { zone: "BAS", total: 1, byStatus: { OPEN: 1 } },
      { zone: "NOA", total: 2, byStatus: { APPROVED: 1, IN_REVIEW: 1 } },
      { zone: "NON", total: 2, byStatus: { APPROVED: 1, OPEN: 1 } },
      { zone: "PCS", total: 1, byStatus: { REJECTED: 1 } },
    ]);
  });
  it("searches without accents across code, site, sub-zone and technicians, and pages", () => {
    expect(applyTaskListQuery([...tasks, item({ code: "G", technicians: ["José Pérez"] })], query("q=jose perez")).items.map((t) => t.code)).toEqual(["G"]);
    expect(applyTaskListQuery(tasks, query("q=metan")).items.map((t) => t.code)).toEqual(["D"]);
    const page = applyTaskListQuery(tasks, query("pageSize=2&page=2"));
    expect(page).toMatchObject({ total: 6, page: 2, pageSize: 2 });
    expect(page.items.map((t) => t.code)).toEqual(["C", "A"]);
  });
});
