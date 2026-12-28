import type { SiteFuelLoad } from "@/contracts/operations";
import { operationalDateKey, operationalDateTimeToEpoch } from "./operational-timezone";
import { siteCodeKey, zoneCode, type DateRange } from "./filters";

/** Sum only checked events in the supplied (already filtered and authorized) list, never round away milliliters. */
export function reviewedFuelByOperation(rows:SiteFuelLoad[]) {
  const totals=new Map<string,{operation:string;liters:number;count:number;unknownLiters:number}>();
  for(const row of rows) if(row.review?.ok) {
    const operation=zoneCode(row.project)||"Sin operación", item=totals.get(operation)??{operation,liters:0,count:0,unknownLiters:0};
    item.count++;
    if(row.liters===null) item.unknownLiters++; else item.liters=Math.round((item.liters+row.liters)*1000)/1000;
    totals.set(operation,item);
  }
  return [...totals.values()].sort((a,b)=>a.operation.localeCompare(b.operation));
}

/** Report date and load date are different evidence. A date-only has no known hour. */
const epoch = (value: string | null) => {
  if (!value) return -Infinity;
  try { const n = operationalDateTimeToEpoch(value.length === 10 ? value + "T00:00" : value); return Number.isFinite(n) ? n : -Infinity; }
  catch { return -Infinity; }
};
export function fuelInDateRange(value: string | null, range: DateRange) {
  if (!range.from && !range.to) return true;
  if (!value) return false;
  try { const day = operationalDateKey(value); return (!range.from || day >= range.from) && (!range.to || day <= range.to); }
  catch { return false; }
}

const measure = (value: string | null) => value === null ? null : value.trim().replace(",", ".");
/** Only an exact, unique event match across sources may replace a row. Never deduplicate by site or form alone. */
function fingerprint(row: SiteFuelLoad) {
  if (row.dateBasis === 'FORM_START' || row.dateBasis === 'FORM_DATE' || row.dateBasis === 'UNVERIFIED' || row.dateBasis === 'ANSWER') return null;
  if (!row.siteCode || row.liters === null || !row.date || row.date.length <= 10 || !Number.isFinite(epoch(row.date))) return null;
  if (row.levelBefore === null && row.levelAfter === null && row.hourmeter === null) return null;
  return JSON.stringify([row.formCode, row.siteCode.trim().toUpperCase(), epoch(row.date), row.liters,
    measure(row.levelBefore), measure(row.levelAfter), measure(row.hourmeter)]);
}
export function reconcileFuelLoads(rows: SiteFuelLoad[]): SiteFuelLoad[] {
  const matches = new Map<string, SiteFuelLoad[]>();
  for (const row of rows) { const key = fingerprint(row); if (key) matches.set(key, [...(matches.get(key) ?? []), row]); }
  const replaced = new Set<string>();
  for (const group of matches.values()) {
    const sytex = group.filter((r) => r.source === "Sytex"), n8n = group.filter((r) => r.source === "n8n");
    if (sytex.length === 1 && n8n.length === 1) replaced.add(sytex[0].id);
  }
  return flagPossibleDuplicates(rows.filter((r) => !replaced.has(r.id)));
}

const formSite = (row: SiteFuelLoad) => JSON.stringify([row.formCode, siteCodeKey(row.siteCode)]);
const sameMeasure = (a: string | null, b: string | null) => a === null || b === null || measure(a) === measure(b);
const dayOf = (value: string) => { try { return operationalDateKey(value); } catch { return value.slice(0, 10); } };
const sameDay = (a: string | null, b: string | null) => a === null || b === null || dayOf(a) === dayOf(b);
const history = (row: SiteFuelLoad) => (row.review?.version ?? 0) + (row.downloadReview?.version ?? 0) > 0;

/**
 * The old n8n table repeats loads that Sytex already brings: same form, same site, same liters, a compatible
 * horómetro and the same day (or no date on either side). Listing both would count the fuel twice when it is downloaded in Intra, so only one copy stays, paired
 * one to one (two real loads of 100 L in one form stay two). The copy someone already reviewed or confirmed as
 * downloaded wins, so no confirmation is lost; otherwise the Sytex copy, which is the source.
 */
export function dropRepeatedSourceCopies(rows: SiteFuelLoad[]): SiteFuelLoad[] {
  const sytexByForm = new Map<string, SiteFuelLoad[]>();
  for (const row of rows) if (row.source === "Sytex" && row.liters !== null) sytexByForm.set(formSite(row), [...(sytexByForm.get(formSite(row)) ?? []), row]);
  const paired = new Set<string>(), dropped = new Set<string>();
  for (const old of rows) {
    if (old.source !== "n8n" || old.liters === null) continue;
    const twin = (sytexByForm.get(formSite(old)) ?? []).find((row) => !paired.has(row.id)
      && Math.abs((row.liters ?? 0) - (old.liters ?? 0)) < 0.001 && sameMeasure(row.hourmeter, old.hourmeter) && sameDay(row.dateBasis === 'ANSWER' ? null : row.date, old.date));
    if (!twin) continue;
    paired.add(twin.id);
    dropped.add(history(old) && !history(twin) ? twin.id : old.id);
  }
  return dropped.size ? flagPossibleDuplicates(rows.filter((row) => !dropped.has(row.id))) : rows;
}

/**
 * A technician may report the same load again in another form (BAS: FO-26-615661 repeats FO-26-582867: same site,
 * 140 L, horómetro 42.3, levels -1 → 100, twelve days later). With the same site, liters and horómetro the generator
 * did not run in between, so the later form is marked as a possible repeat: it asks for review and is not counted as
 * pending to download. The first report stays as it is. Without a horómetro nothing is inferred.
 */
export function flagRepeatedAcrossForms(rows: SiteFuelLoad[]): SiteFuelLoad[] {
  const meterOf = (row: SiteFuelLoad) => { const value = measure(row.hourmeter); return value && Number(value) > 0 ? String(Number(value)) : null; };
  const groups = new Map<string, SiteFuelLoad[]>();
  for (const row of rows) {
    const meter = meterOf(row);
    if (!meter || row.liters === null || row.liters <= 0) continue;
    const key = JSON.stringify([siteCodeKey(row.siteCode), Math.round(row.liters * 1000), meter]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const repeated = new Set<string>();
  for (const group of groups.values()) {
    if (new Set(group.map((row) => row.formCode)).size < 2) continue;
    const ordered = [...group].sort((a, b) => (Number.isFinite(epoch(a.date)) ? epoch(a.date) : Infinity) - (Number.isFinite(epoch(b.date)) ? epoch(b.date) : Infinity) || a.formCode.localeCompare(b.formCode));
    const first = ordered[0];
    for (const row of ordered) if (row.formCode !== first.formCode
      && sameMeasure(row.levelBefore, first.levelBefore) && sameMeasure(row.levelAfter, first.levelAfter)) repeated.add(row.id);
  }
  return repeated.size ? rows.map((row) => repeated.has(row.id) ? { ...row, possibleDuplicate: true } : row) : rows;
}

function flagPossibleDuplicates(kept: SiteFuelLoad[]): SiteFuelLoad[] {
  const byForm = new Map<string, SiteFuelLoad[]>();
  for (const row of kept) {
    const group = byForm.get(formSite(row)) ?? [];
    group.push(row);
    byForm.set(formSite(row), group);
  }
  return kept.map((row) => ({
    ...row,
    possibleDuplicate: byForm.get(formSite(row))!.some(other =>
      (other.evidence ?? other.source) !== (row.evidence ?? row.source)
      && (other.liters === null || row.liters === null || other.liters === row.liters)
      && (other.hourmeter === null || row.hourmeter === null || measure(other.hourmeter) === measure(row.hourmeter))),
  }))
    .sort((a, b) => epoch(b.date) - epoch(a.date) || a.id.localeCompare(b.id));
}
