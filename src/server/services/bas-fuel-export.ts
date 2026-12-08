import type { SiteFuelLoad } from "@/contracts/operations";
import { reconcileFuelLoads } from "@/lib/site-fuel-loads";
import { sytexFormLink } from "@/lib/intra-transactions";
import { getPrismaClient } from "@/server/prisma";
import { parseSytexExportSheets, parseSytexFormRows, type SytexFormContext } from "@/server/sytex-supply-export";
import { ecpFuelFromSupplies, fuelLoadsFromAnswers } from "./site-control";
import { listProjects, sheet, sytexConfig, sytexSettings, SytexError, sytexSyncStatus } from "./sytex-sync";

type Project = { id: number; name: string };
type Config = Awaited<ReturnType<typeof sytexConfig>>;
type ProjectResult = { project: Project; forms: number; loads: number; undated: number; conflicts: number; error: string | null };
export type BasFuelExportStatus = {
  running: boolean; scope: "SYTEX" | "FNET" | null; projects: ProjectResult[]; totalProjects: number;
  error: string | null; finishedAt: string | null; loads: number; downloadable: boolean;
};
type ExportLoad = SiteFuelLoad & { status?: string; group: string; index: string };
type Result = { summary: ProjectResult; loads: ExportLoad[] };
const isBas = (name: string) => /^BAS(?:$|[\s–—-])/i.test(name.trim());
const isEcp = (name: string) => /\bECP\b/i.test(name);
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const knownError = (e: unknown) => e instanceof SytexError ? e.code : e instanceof Error && /^SYTEX_[A-Z_]+$/.test(e.message) ? e.message : "EXPORT_FAILED";

async function knownBasProjects(): Promise<Project[]> {
  const rows = await getPrismaClient().$queryRaw<Project[]>`
    SELECT DISTINCT sytex_proyecto_id AS id, proyecto AS name
    FROM (
      SELECT sytex_proyecto_id, proyecto FROM preventivos
      UNION
      SELECT sytex_proyecto_id, proyecto FROM correctivos
      UNION
      SELECT sytex_proyecto_id, proyecto FROM cotizaciones
    ) projects
    WHERE sytex_proyecto_id IS NOT NULL AND proyecto ~* '^BAS([[:space:]–—-]|$)'
    ORDER BY id, name`;
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

function formatLoads(rows: unknown[][], forms: SytexFormContext[]): { loads: ExportLoad[]; conflicts: number } {
  const byCode = new Map(forms.map(form => [form.code, form]));
  const parsed = parseSytexExportSheets([rows], undefined, byCode);
  const answers = (parsed.siteAnswers ?? []).filter(a => byCode.has(a.formCode)).map(a => ({
    ...a, groupName: a.group, position: a.index,
  }));
  const links = new Map(forms.map(form => [form.code, sytexFormLink(form.link ?? "")?.url ?? null]));
  const ecpForms = forms.map(form => isEcp(form.project) && !isEcp(form.description) ? { ...form, description: "ECP" } : form);
  const conflicts = new Set(parsed.errors.map(issue => issue.form)).size;
  const supplies = parsed.items.flatMap(item => item.description && byCode.has(item.formulario) ? [{
    formCode: item.formulario, description: item.description, quantity: item.quantity,
    groupName: item.grupo, position: item.indice,
    usedQuantity: item.sourceAnswers.some(a => /^cantidad.*utilizad/.test(normalize(a.question))),
  }] : []);
  const measured = fuelLoadsFromAnswers(answers).map(load => {
    const form = byCode.get(load.formCode)!;
    return { ...load, project: form.project, link: links.get(form.code) ?? null,
      origin: isEcp(form.description) || isEcp(form.project) ? "ECP" : form.type, source: "Sytex" as const };
  });
  const declared = ecpFuelFromSupplies(supplies, ecpForms, answers, links);
  const loads = reconcileFuelLoads([...measured, ...declared]).map(load => {
    const identity = JSON.parse(load.id.slice(load.id.indexOf(":") + 1)) as [string, string, string];
    return { ...load, status: byCode.get(load.formCode)?.status, group: identity[1], index: identity[2] };
  });
  return { loads, conflicts };
}

async function exportProject(config: Config, project: Project, fetcher: typeof fetch): Promise<Result> {
  const empty: ProjectResult = { project, forms: 0, loads: 0, undated: 0, conflicts: 0, error: null };
  const rows = await sheet(config, fetcher, "formdata", project.id, "", [5_000]);
  if (rows.length === 1) {
    // The normal parser expects at least one data row. A blank placeholder validates the spreadsheet headers.
    parseSytexFormRows([rows[0], []]);
    return { summary: empty, loads: [] };
  }
  const forms = parseSytexFormRows(rows);
  if (forms.some(form => !isBas(form.project))) throw new Error("SYTEX_PROJECT_MISMATCH");
  const summary = { ...empty, forms: forms.length };
  try {
    const data = formatLoads(await sheet(config, fetcher, "entryanswerdata", project.id, "", []), forms);
    return { summary: { ...summary, loads: data.loads.length, undated: data.loads.filter(load => !load.date).length, conflicts: data.conflicts }, loads: data.loads };
  } catch (error) {
    // A large export can fail upstream. Partition only on dates observed in the complete form list.
    const code = knownError(error);
    if (!/^(?:SYTEX_UNREACHABLE|SYTEX_RESPONSE_(?:429|5\d\d)|SYTEX_EXPORT_TOO_MANY_ROWS)$/.test(code)) {
      return { summary: { ...summary, error: code }, loads: [] };
    }
    const months = new Map<string, SytexFormContext[]>();
    for (const form of forms) {
      const month = form.planDate?.slice(0, 7) ?? "";
      const group = months.get(month) ?? [];
      group.push(form);
      months.set(month, group);
    }
    if (!months.size) return { summary: { ...summary, error: code }, loads: [] };
    const loads: ExportLoad[] = [];
    const failed: string[] = [];
    for (const [month, group] of months) {
      // An unplanned FO cannot be inferred from a month filter. Preserve that gap in the report.
      if (!month) { failed.push("sin fecha plan"); continue; }
      const [year, number] = month.split("-").map(Number);
      const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
      try {
        const answers = await sheet(config, fetcher, "entryanswerdata", project.id, `plan_date__gte=${month}-01&plan_date__lte=${month}-${last}`, [5_000]);
        const parsed = formatLoads(answers, group);
        loads.push(...parsed.loads);
        summary.conflicts += parsed.conflicts;
      } catch { failed.push(month); }
    }
    return { summary: { ...summary, loads: loads.length, undated: loads.filter(load => !load.date).length, error: failed.length ? failed.join(", ") : null }, loads };
  }
}

export async function exportBasFuel(
  config: Config, progress: (scope: "SYTEX" | "FNET", count: number, result?: Result) => void,
  fetcher: typeof fetch = fetch, databaseProjects: () => Promise<Project[]> = knownBasProjects,
) {
  let scope: "SYTEX" | "FNET" = "SYTEX";
  let projects: Project[];
  try {
    projects = (await listProjects(config, fetcher, ["BAS"])).filter(project => isBas(project.name));
    if (!projects.length) { scope = "FNET"; projects = await databaseProjects(); }
  } catch (error) {
    if (!(error instanceof SytexError) || error.code !== "SYTEX_CREDENTIAL_REJECTED") throw error;
    scope = "FNET";
    projects = await databaseProjects();
  }
  if (!projects.length) throw new Error("SYTEX_BAS_PROJECTS_MISSING");
  progress(scope, projects.length);
  // Query one project at a time to avoid competing with the regular synchronization.
  for (const project of projects) {
    let result: Result;
    try { result = await exportProject(config, project, fetcher); }
    catch (error) {
      result = { loads: [], summary: { project, loads: 0, forms: 0, undated: 0, conflicts: 0, error: knownError(error) } };
    }
    progress(scope, projects.length, result);
  }
}

const initial: BasFuelExportStatus = { running: false, scope: null, projects: [], totalProjects: 0, error: null, finishedAt: null, loads: 0, downloadable: false };
const ttl = 30 * 60 * 1000;
let job: { owner: string; status: BasFuelExportStatus; loads: Map<string, ExportLoad> } | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;

export function basFuelExportStatus(owner: string): BasFuelExportStatus {
  if (job?.owner === owner) return job.status;
  return { ...initial, error: job?.status.running ? "EXPORT_BUSY" : null };
}

export function startBasFuelExport(owner: string): BasFuelExportStatus {
  if (job?.status.running) return basFuelExportStatus(owner);
  if (sytexSyncStatus().running) return { ...initial, error: "SYTEX_SYNC_RUNNING" };
  const settings = sytexSettings();
  if (!settings) return { ...initial, error: "SYTEX_NOT_CONFIGURED" };
  clearTimeout(expiry);
  const current = { owner, status: { ...initial, projects: [], running: true } as BasFuelExportStatus, loads: new Map<string, ExportLoad>() };
  job = current;
  void sytexConfig(settings).then(config => exportBasFuel(config, (scope, count, result) => {
    current.status.scope = scope;
    current.status.totalProjects = count;
    if (!result) return;
    current.status.projects.push(result.summary);
    for (const row of result.loads) {
      const previous = current.loads.get(row.id);
      if (previous && previous.project !== row.project) result.summary.conflicts++;
      if (!previous) current.loads.set(row.id, row);
    }
    current.status.loads = current.loads.size;
  })).catch((error: unknown) => { current.status.error = knownError(error); }).finally(() => {
    current.status.running = false;
    current.status.finishedAt = new Date().toISOString();
    current.status.downloadable = current.status.projects.some(project => !project.error) || current.loads.size > 0;
    expiry = setTimeout(() => { if (job === current) job = undefined; }, ttl);
    expiry.unref();
  });
  return current.status;
}

/** Excel-friendly CSV with formula protection for all text originating in Sytex. */
export function basFuelCsv(rows: ExportLoad[]): string {
  function cell(value: string | number | null | undefined) {
    const raw = typeof value === "number" ? value.toString().replace(".", ",") : value ?? "";
    const safe = typeof value === "string" && /^(?:\s*[=+\-@]|[\t\r\n])/.test(value) ? "'" + raw : raw;
    return '"' + safe.replace(/"/g, '""') + '"';
  }
  const headers = ["Fecha informada", "Origen de fecha", "Fecha de edición", "Formulario", "Sitio", "Nombre del sitio", "Identificación de sitio", "Proyecto", "Tipo", "Estado en Sytex", "Litros", "Combustible", "Horómetro", "Nivel antes", "Nivel después", "Grupo", "Índice", "Enlace", "Evidencia", "Posible duplicado"];
  const dates = { LOAD: "Fecha de carga", FORM_DATE: "Fecha del FO", FORM_START: "Inicio informado en el FO", REPORTED: "Fecha del reporte", UNVERIFIED: "Sin verificar" };
  const records = [...rows].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.formCode.localeCompare(b.formCode)).map(row => [
    row.date, row.dateBasis ? dates[row.dateBasis] : "", row.reportedAt, row.formCode, row.siteCode, row.siteName, !row.siteCode || /[,;]/.test(row.siteCode) ? "Sin sitio único, revisar" : "", row.project, row.origin, row.status,
    row.liters, row.fuel, row.hourmeter, row.levelBefore, row.levelAfter, row.group, row.index, row.link,
    row.evidence ? "Consumo declarado en ECP" : "Carga informada en formulario", row.possibleDuplicate ? "Sí, revisar" : "",
  ]);
  return "\uFEFF" + [headers, ...records].map(line => line.map(cell).join(";")).join("\r\n") + "\r\n";
}

export function downloadBasFuel(owner: string): string | null {
  return job?.owner === owner && job.status.downloadable ? basFuelCsv([...job.loads.values()]) : null;
}
