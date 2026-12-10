import { describe, expect, it } from "vitest";
import { formAnswerDateTime, isFormEndQuestion, isFormStartQuestion } from "./form-execution-date";
import { applyTaskListQuery, argentinaDay, dateColumnDay, inPeriod, isFormCode, parseTaskListQuery, planMonth, realizationDate, taskListSearch, taskProgress, type TaskListItem } from "./task-list";

const at = (value: string) => new Date(value);
const item = (over: Partial<TaskListItem>): TaskListItem => ({
  id: over.code ?? "x", code: "FO-26-100000", type: "PREVENTIVE", description: "Mantenimiento", progress: "REALIZADO", status: "APPROVED", sourceStatus: null,
  project: "NON - MPC Mantenimiento Preventivo", zone: "NON", kind: "PREVENTIVO", subZone: null, siteCode: "ST001", technicians: [],
  date: null, day: null, dateSource: "SIN_FECHA", planMonth: null, approvedAt: null, rejectedAt: null, rejections: 0, link: null, ...over,
});
const query = (search: string) => parseTaskListQuery(new URLSearchParams(search));

describe("end-of-tasks answer of a form", () => {
  it("recognizes question 1.25 and not the start or the plan", () => {
    expect(isFormEndQuestion("FECHA Y HORA DE FIN DE TAREAS")).toBe(true);
    expect(isFormEndQuestion("Fecha y Hora de Fin de tareas:")).toBe(true);
    expect(isFormEndQuestion("Fecha de finalización del trabajo")).toBe(true);
    expect(isFormEndQuestion("Fecha y Hora de Inicio de tareas")).toBe(false);
    expect(isFormEndQuestion("Fecha de fin plan")).toBe(false);
    expect(isFormStartQuestion("FECHA Y HORA DE FIN DE TAREAS")).toBe(false);
  });
  it("reads the answer as Argentina time", () => {
    expect(formAnswerDateTime("2026-12-03 16:34")).toBe("2026-12-03T19:34:00.000Z");
    expect(formAnswerDateTime("03/12/2026 16:34:00")).toBe("2026-12-03T19:34:00.000Z");
    expect(formAnswerDateTime("3/12/2026 9:05")).toBe("2026-12-03T12:05:00.000Z");
    expect(formAnswerDateTime("2026-12-03")).toBe("2026-12-03");
    expect(formAnswerDateTime("31/02/2026 10:00")).toBeNull();
    expect(formAnswerDateTime("ayer")).toBeNull();
  });
});

describe("realized or pending", () => {
  it("counts a form as done once the technician closed it, approved or not", () => {
    for (const status of ["IN_REVIEW", "SENT", "APPROVED", "APPROVED_WITH_PENDING", "REJECTED"]) expect(taskProgress(status)).toBe("REALIZADO");
    expect(taskProgress("OPEN")).toBe("PENDIENTE");
    expect(taskProgress("IN_PROGRESS")).toBe("PENDIENTE");
    expect(taskProgress("CANCELLED")).toBe("CANCELADO");
  });
  it("dates a done form by its end-of-tasks answer first, then by when it was closed in Sytex", () => {
    // FO-26-773997: the answer says 3 dic 16:34; closed (and the task ended) days later.
    expect(realizationDate({ status: "IN_REVIEW", endAnswer: "2026-12-03T19:34:00.000Z", enRevision: at("2026-12-07T15:00:00Z") }))
      .toEqual({ date: "2026-12-03T19:34:00.000Z", day: "2026-12-03", source: "FIN_TAREAS" });
    expect(realizationDate({ status: "APPROVED", enRevision: at("2026-12-09T02:30:00Z"), enviado: at("2026-12-10T12:00:00Z") }))
      .toEqual({ date: "2026-12-09T02:30:00.000Z", day: "2026-12-08", source: "EN_REVISION" });
    expect(realizationDate({ status: "SENT", enviado: at("2026-12-05T15:00:00Z") }).source).toBe("ENVIADO");
    expect(realizationDate({ status: "APPROVED_WITH_PENDING", aprobado: at("2026-12-06T15:00:00Z"), aprobadoConPendientes: at("2026-12-07T15:00:00Z") })).toMatchObject({ day: "2026-12-07", source: "APROBADO" });
    expect(realizationDate({ status: "APPROVED" })).toEqual({ date: null, day: null, source: "SIN_FECHA" });
  });
  it("never gives a pending form a realization date, not even its plan", () => {
    expect(realizationDate({ status: "OPEN", endAnswer: "2026-12-03" })).toEqual({ date: null, day: null, source: "SIN_FECHA" });
    expect(realizationDate({ status: "IN_PROGRESS", enRevision: at("2026-12-02T15:00:00Z") }).source).toBe("SIN_FECHA");
  });
  it("keeps only the month of the plan date", () => {
    expect(planMonth(at("2026-12-01T03:00:00Z"))).toBe("2026-12");
    expect(planMonth(at("2026-12-01T02:00:00Z"))).toBe("2026-11");
    expect(planMonth(at("2026-12-01T00:00:00Z"), true)).toBe("2026-12");
    expect(dateColumnDay(at("2026-12-08T00:00:00Z"))).toBe("2026-12-08");
    expect(argentinaDay(at("2026-12-08T02:59:59Z"))).toBe("2026-12-07");
  });
  it("accepts only FO form codes of 5 or 6 digits", () => {
    expect(isFormCode("FO-26-97807")).toBe(true);
    expect(isFormCode("FO-26-773997")).toBe(true);
    expect(isFormCode("TA-26-394939")).toBe(false);
    expect(isFormCode("QO-26-1234")).toBe(false);
  });
});

describe("task list filters", () => {
  it("reads a day, a week (Monday to Sunday), a month or a range, and ignores invalid values", () => {
    expect(query("day=2026-12-08")).toMatchObject({ from: "2026-12-08", to: "2026-12-08" });
    expect(query("week=2026-12-13")).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(query("month=2026-02")).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
    expect(query("from=2026-12-01&to=nope&progress=REALIZADO,X&status=APPROVED,BOGUS&type=X&pageSize=9999&page=-2"))
      .toMatchObject({ from: "2026-12-01", to: "", progress: ["REALIZADO"], statuses: ["APPROVED"], type: "", pageSize: 500, page: 1 });
    const back = query(taskListSearch({ from: "2026-12-07", to: "2026-12-13", progress: ["PENDIENTE"], statuses: ["OPEN"], places: ["NON", "NOA|Metán"], kind: "CORRECTIVO", type: "CORRECTIVE", q: "st 1", order: "asc", page: 2, pageSize: 50 }));
    expect(back).toEqual({ from: "2026-12-07", to: "2026-12-13", progress: ["PENDIENTE"], statuses: ["OPEN"], places: ["NON", "NOA|Metán"], kind: "CORRECTIVO", type: "CORRECTIVE", q: "st 1", order: "asc", page: 2, pageSize: 50 });
  });
  it("puts a done form in the period of its realization day and a pending one in its plan month", () => {
    expect(inPeriod({ progress: "REALIZADO", day: "2026-12-03", planMonth: "2026-11" }, "2026-12-01", "2026-12-07")).toBe(true);
    // A done form without any date is never hidden: it counts in its plan month.
    expect(inPeriod({ progress: "REALIZADO", day: null, planMonth: "2026-12" }, "2026-12-01", "2026-12-07")).toBe(true);
    expect(inPeriod({ progress: "REALIZADO", day: null, planMonth: "2026-11" }, "2026-12-01", "2026-12-07")).toBe(false);
    expect(inPeriod({ progress: "PENDIENTE", day: null, planMonth: "2026-12" }, "2026-12-07", "2026-12-13")).toBe(true);
    expect(inPeriod({ progress: "PENDIENTE", day: null, planMonth: "2026-11" }, "2026-12-07", "2026-12-13")).toBe(false);
  });

  const tasks = [
    item({ code: "FO-26-000001", zone: "NON", status: "APPROVED", date: "2026-12-08T13:00:00.000Z", day: "2026-12-08", dateSource: "FIN_TAREAS" }),
    item({ code: "FO-26-000002", zone: "NON", progress: "PENDIENTE", status: "OPEN", planMonth: "2026-12" }),
    item({ code: "FO-26-000003", zone: "PCS", status: "REJECTED", date: "2026-12-09T02:30:00.000Z", day: "2026-12-08", type: "CORRECTIVE", kind: "CORRECTIVO" }),
    item({ code: "FO-26-000004", zone: "NOA", subZone: "Metán", status: "APPROVED", date: "2026-12-07", day: "2026-12-07" }),
    item({ code: "FO-26-000005", zone: "NOA", subZone: "Jujuy", status: "IN_REVIEW", date: "2026-12-10T12:00:00.000Z", day: "2026-12-10" }),
    item({ code: "FO-26-000006", zone: "BAS", progress: "PENDIENTE", status: "IN_PROGRESS", planMonth: "2026-11" }),
    item({ code: "TA-26-000007", zone: "BAS", status: "APPROVED", date: "2026-12-08T13:00:00.000Z", day: "2026-12-08" }),
  ];
  const codes = (search: string) => applyTaskListQuery(tasks, query(search)).items.map((t) => t.code.slice(-1));

  it("shows only FO forms: done ones newest first, then pending ones by plan month", () => {
    expect(codes("")).toEqual(["5", "3", "1", "4", "2", "6"]);
    expect(codes("order=asc")).toEqual(["4", "1", "3", "5", "6", "2"]);
    expect(codes("day=2026-12-08")).toEqual(["3", "1", "2"]);
  });
  it("filters by Realizado / Pendiente and by the Sytex status as a second filter", () => {
    const done = applyTaskListQuery(tasks, query("progress=REALIZADO"));
    expect(done.items.map((t) => t.code.slice(-1))).toEqual(["5", "3", "1", "4"]);
    expect(done.progressCounts).toEqual({ REALIZADO: 4, PENDIENTE: 2 });
    expect(done.statusCounts).toEqual({ APPROVED: 2, REJECTED: 1, IN_REVIEW: 1 });
    expect(codes("progress=REALIZADO&status=REJECTED")).toEqual(["3"]);
    expect(codes("progress=PENDIENTE&month=2026-11")).toEqual(["6"]);
    expect(codes("type=CORRECTIVE")).toEqual(["3"]);
  });
  it("separates by operation: zone and sub-zone filter, per-zone counts", () => {
    const result = applyTaskListQuery(tasks, query("place=NOA|Metán&place=PCS"));
    expect(result.items.map((t) => t.code.slice(-1))).toEqual(["3", "4"]);
    expect(result.zones.map((zone) => [zone.zone, zone.total, zone.byProgress])).toEqual([
      ["BAS", 1, { PENDIENTE: 1 }], ["NOA", 2, { REALIZADO: 2 }], ["NON", 2, { REALIZADO: 1, PENDIENTE: 1 }], ["PCS", 1, { REALIZADO: 1 }],
    ]);
  });
  it("searches without accents and pages", () => {
    expect(applyTaskListQuery([...tasks, item({ code: "FO-26-000008", technicians: ["José Pérez"] })], query("q=jose perez")).items.map((t) => t.code)).toEqual(["FO-26-000008"]);
    expect(codes("q=metan")).toEqual(["4"]);
    const page = applyTaskListQuery(tasks, query("pageSize=2&page=2"));
    expect(page).toMatchObject({ total: 6, page: 2, pageSize: 2 });
    expect(page.items.map((t) => t.code.slice(-1))).toEqual(["1", "4"]);
  });
});
