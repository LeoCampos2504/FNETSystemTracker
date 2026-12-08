import { parseSytexFormRows } from "@/server/sytex-supply-export";
import {
  backfill, configuredProjectIds, monthlyWindows, runSytexSync, sheet, sytexConfig, sytexSettings, SytexError, sytexSyncStatus, syncWindowStart,
} from "./sytex-sync";

/**
 * Historical backfill of one zone. The regular synchronization only asks Sytex for the forms planned in the last
 * closed months and the current one, so anything older never reaches the control screens (in BAS, 29 of the 88
 * fuel loads of 2026). This pass downloads the older months of the zone's projects, one project and one month at a
 * time to keep memory low, and stores them through the same synchronization so every screen reads one model.
 */
export type SytexBackfillStatus = {
  running: boolean; zone: string | null; from: string | null; until: string | null;
  projects: { id: number; name: string }[]; done: number; total: number; forms: number;
  failed: string[]; error: string | null; startedAt: string | null; finishedAt: string | null;
};
type Config = Awaited<ReturnType<typeof sytexConfig>>;
type Fetcher = typeof fetch;

const initial: SytexBackfillStatus = { running: false, zone: null, from: null, until: null, projects: [], done: 0, total: 0, forms: 0, failed: [], error: null, startedAt: null, finishedAt: null };
let status: SytexBackfillStatus = { ...initial };

export const isZone = (zone: string) => /^[A-Z]{2,4}$/.test(zone);
const ofZone = (project: string, zone: string) => project.trim().toUpperCase().split(/\s+[-–—]\s+/)[0] === zone;
const knownError = (e: unknown) => e instanceof SytexError ? e.code : e instanceof Error && /^SYTEX_[A-Z_]+$/.test(e.message) ? e.message : "BACKFILL_FAILED";

/** Projects of the zone among the configured IDs, read from their form lists (the key cannot list projects). */
export async function zoneProjects(config: Config, zone: string, from: string, fetcher: Fetcher = fetch, ids = configuredProjectIds()) {
  const found: { id: number; name: string }[] = [];
  for (let offset = 0; offset < ids.length; offset += 4) {
    const batch = await Promise.all(ids.slice(offset, offset + 4).map(async (id) => {
      const rows = await sheet(config, fetcher, "formdata", id, `plan_date__gte=${from}`, [5_000]).catch(() => [] as unknown[][]);
      // A row that cannot be read must not hide the whole project: only the project name is needed here.
      const form = parseSytexFormRows(rows.length === 1 ? [rows[0], []] : rows, { onUnidentified: () => undefined }).find((f) => ofZone(f.project, zone));
      return form ? { id, name: form.project } : null;
    }));
    for (const project of batch) if (project) found.push(project);
  }
  return found;
}

export async function runSytexBackfill(
  userId: string, config: Config, zone: string, from: string, until: string,
  onProgress: (state: Partial<SytexBackfillStatus>) => void = () => undefined, fetcher: Fetcher = fetch,
) {
  const projects = await zoneProjects(config, zone, from, fetcher);
  if (!projects.length) throw new Error("SYTEX_ZONE_PROJECTS_MISSING");
  const windows = monthlyWindows(from, until);
  const total = projects.length * windows.length, failed: string[] = [];
  let done = 0, forms = 0;
  onProgress({ projects, total, done });
  for (const project of projects) {
    for (const window of windows) {
      const month = window.match(/plan_date__gte=(\d{4}-\d{2})/)?.[1] ?? window;
      try {
        const result = await runSytexSync(userId, config, fetcher, new Date(), [5_000, 20_000], () => undefined, false, { projects: [project], windows: [window] });
        forms += result.forms;
        if ("incomplete" in result && result.incomplete) failed.push(`${project.id} ${month}`);
      } catch (error) {
        failed.push(`${project.id} ${month}: ${knownError(error)}`);
      }
      onProgress({ done: ++done, forms, failed: [...failed] });
    }
  }
  return { projects, forms, failed };
}

export function sytexBackfillStatus(): SytexBackfillStatus { return { ...status, projects: [...status.projects], failed: [...status.failed] }; }

/** Starts the backfill in the background: from January of the current year up to the months the regular sync covers. */
export function startSytexBackfill(userId: string, zone: string, from?: string): SytexBackfillStatus {
  if (status.running) return sytexBackfillStatus();
  const until = syncWindowStart();
  const start = from && /^\d{4}-\d{2}-01$/.test(from) ? from : `${until.slice(0, 4)}-01-01`;
  if (!isZone(zone)) return { ...initial, error: "INVALID_ZONE" };
  if (sytexSyncStatus().running) return { ...initial, error: "SYTEX_SYNC_RUNNING" };
  const settings = sytexSettings();
  if (!settings) return { ...initial, error: "SYTEX_NOT_CONFIGURED" };
  status = { ...initial, running: true, zone, from: start, until, startedAt: new Date().toISOString() };
  backfill.running = true;
  void sytexConfig(settings)
    .then((config) => runSytexBackfill(userId, config, zone, start, until, (state) => { status = { ...status, ...state }; }))
    .catch((error: unknown) => { status.error = knownError(error); })
    .finally(() => { status.running = false; status.finishedAt = new Date().toISOString(); backfill.running = false; });
  return sytexBackfillStatus();
}
