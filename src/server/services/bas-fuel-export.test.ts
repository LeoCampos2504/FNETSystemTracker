import { expect, it, vi } from "vitest";
import { basFuelCsv, exportBasFuel } from "./bas-fuel-export";

vi.mock("read-excel-file/node", () => ({ readSheet: async (bytes: Buffer) => JSON.parse(bytes.toString("utf8")) }));

const config = { baseUrl: "https://sytex.example.invalid", authorization: "Token test", organization: "1" };
const project = { id: 8, name: "BAS - MCC" };
const formHeaders = ["Código", "Nombre", "Plantilla", "Proyecto", "Códigos de sitios afectados", "Nombres de sitios afectados", "Fecha de plan"];
const answerHeaders = ["Formulario", "Grupo", "Índice", "Pregunta", "Respuesta", "Códigos de sitios afectados"];
const form = ["FO-26-391162", "Correctivo", "Mantenimiento Correctivo Civil", project.name, "BA00360", "=test", "2026-07-14"];
const answers = [
  answerHeaders,
  [form[0], "Datos del formulario", "1", "Fecha del formulario", "2026-07-14", ""],
  [form[0], "[#1] Tanque", "2.1", "Litros cargados", "45", ""],
  [form[0], "[#2] Tanque", "2.1", "Litros cargados", "17,5", ""],
  [form[0], "[#2] Tanque", "2.2", "Nivel final", "75%", ""],
  ["FO-26-700000", "[#1] Tanque", "2.1", "Litros cargados", "999", "ST00012"],
];
const json = (data: unknown) => Response.json(data);

it("reads BAS project pages and unbounded exports, keeps tank rows and ignores foreign forms", async () => {
  const progress = vi.fn<Parameters<typeof exportBasFuel>[1]>();
  const fetcher = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    if (url.searchParams.has("plan_date__gte")) throw new Error("unexpected date limit");
    if (url.pathname === "/api/project/") {
      return url.searchParams.has("offset") ? json({ results: [project] }) :
        json({ next: "/api/project/?offset=200", results: [{ id: 9, name: "NON - MCC" }] });
    }
    expect(url.searchParams.get("project")).toBe("8");
    return url.pathname === "/api/formdata/" ? json([formHeaders, form]) : json(answers);
  });
  const fallback = vi.fn();
  await exportBasFuel(config, progress, fetcher, fallback);
  expect(fallback).not.toHaveBeenCalled();
  const [, , result] = progress.mock.calls[1];
  expect(result?.summary).toMatchObject({ loads: 2, forms: 1, error: null });
  expect(result?.loads).toEqual(expect.arrayContaining([
    expect.objectContaining({ formCode: form[0], siteCode: "BA00360", liters: 45, group: "[#1] Tanque", date: "2026-07-14" }),
    expect.objectContaining({ formCode: form[0], siteCode: "BA00360", liters: 17.5, group: "[#2] Tanque", levelAfter: "75%" }),
  ]));
  expect(basFuelCsv(result!.loads)).toContain('"17,5"');
  expect(basFuelCsv(result!.loads)).toContain('"\'=test"');
});

it("reports coverage when the project catalog is unavailable and a failed full export leaves unplanned forms", async () => {
  const progress = vi.fn<Parameters<typeof exportBasFuel>[1]>();
  const fetcher = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    if (url.pathname === "/api/project/") return new Response(null, { status: 403 });
    if (url.pathname === "/api/formdata/") return json([formHeaders, form, ["FO-26-391163", ...form.slice(1, -1), null]]);
    if (url.searchParams.get("plan_date__gte") === "2026-07-01" && url.searchParams.get("plan_date__lte") === "2026-07-31") return json(answers);
    return new Response(null, { status: 504 });
  });
  await exportBasFuel(config, progress, fetcher, async () => [project]);
  expect(progress.mock.calls[0]).toEqual(["FNET", 1]);
  expect(progress.mock.calls[1][2]?.summary).toMatchObject({ loads: 2, forms: 2, error: "sin fecha plan" });
});

it("exports ECP diesel consumption with separate evidence and excludes lubricants", async () => {
  const progress = vi.fn<Parameters<typeof exportBasFuel>[1]>();
  const fetcher = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    if (url.pathname === "/api/project/") return json({ results: [project] });
    if (url.pathname === "/api/formdata/") return json([formHeaders, [form[0], "ECP Civil", ...form.slice(2)]]);
    return json([
      answerHeaders,
      [form[0], "[#1] Insumos utilizados", "4.1", "Descripción", "Gasoil", "BA00360"],
      [form[0], "[#1] Insumos utilizados", "4.2", "Cantidad utilizada", 50, "BA00360"],
      [form[0], "[#2] Insumos utilizados", "4.1", "Descripción", "Aceite para motor diésel", "BA00360"],
      [form[0], "[#2] Insumos utilizados", "4.2", "Cantidad utilizada", 19, "BA00360"],
    ]);
  });
  await exportBasFuel(config, progress, fetcher);
  expect(progress.mock.calls[1][2]?.loads).toEqual([
    expect.objectContaining({ origin: "ECP", liters: 50, evidence: "SUPPLY_DECLARATION" }),
  ]);
});

it("discovers BAS from configured IDs when the project endpoint and local catalog find nothing", async () => {
  const progress = vi.fn<Parameters<typeof exportBasFuel>[1]>();
  const discovery = vi.fn<NonNullable<Parameters<typeof exportBasFuel>[4]>>();
  const fetcher = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    const id = url.searchParams.get("project");
    if (url.pathname === "/api/project/") return new Response(null, { status: 403 });
    if (url.pathname === "/api/entryanswerdata/" && id === "8") return json(answers);
    if (url.pathname === "/api/formdata/" && id === "8") return json([formHeaders, form]);
    if (url.pathname === "/api/formdata/" && id === "9") return json([formHeaders, [form[0], "Correctivo", "Correctivo", "NON - MCC", "ST01234", "", form[6]]]);
    return new Response(null, { status: 404 });
  });
  await exportBasFuel(config, progress, fetcher, async () => [], discovery, [8, 9, 10]);
  expect(discovery.mock.calls.at(-1)?.[0]).toMatchObject({ total: 3, checked: 3, unresolved: [10] });
  expect(progress.mock.calls[1][2]?.summary).toMatchObject({ project, loads: 2 });
  const called = fetcher.mock.calls.map(([input]) => String(input));
  expect(called.filter(url => url.includes("/api/formdata/") && url.includes("project=8") && !url.includes("plan_date"))).toHaveLength(1);
  expect(called.filter(url => url.includes("/api/formdata/") && url.includes("project=9") && !url.includes("plan_date"))).toHaveLength(0);
  expect(called.filter(url => url.includes("/api/entryanswerdata/"))).toHaveLength(1);
});

it("keeps good historical forms after encountering incomplete source rows", async () => {
  const progress = vi.fn<Parameters<typeof exportBasFuel>[1]>();
  const fetcher = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    if (url.pathname === "/api/project/") return json({ results: [project] });
    if (url.pathname === "/api/formdata/") return json([
      formHeaders,
      [form[0], form[1], form[2], null, ...form.slice(4)],
      [null, "fila sin código de FO", ...form.slice(2)],
    ]);
    return json(answers);
  });
  await exportBasFuel(config, progress, fetcher);
  expect(progress.mock.calls[1][2]?.summary).toMatchObject({ loads: 2, forms: 1, unidentified: 1, error: null });
});
