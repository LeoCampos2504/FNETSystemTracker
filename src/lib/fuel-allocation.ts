/**
 * Where the fuel of each load went. First the discharges registered by hand (a load used at another site, with its Sytex
 * form), then, for generator loads, the rest of the gas oil Sytex declares at the load's own site (oldest load first).
 * Litres consumed by a registered discharge are never counted again by the automatic pass.
 */
export type AllocationLoad = { id: string; siteKey: string | null; generator: boolean; liters: number; day: string };
export type AllocationDischarge = { id: string; loadId: string; siteKey: string; form: string };
/** Gas oil a form declares at a site, per tank answer. `inRange(day)` decides whether it belongs to a site's pool. */
export type AllocationUse = { form: string; siteKey: string; date: string | null; liters: number };

const round = (n: number) => Math.round(n * 100) / 100;
const formKey = (form: string, siteKey: string) => `${form}|${siteKey}`;

export function allocateFuel(input: {
  loads: AllocationLoad[];
  discharges: AllocationDischarge[];
  uses: AllocationUse[];
  /** Gas oil declared only as a supply of the form (no tank answers, so no site or date of its own). */
  formTotals?: Map<string, number>;
  inRange: (date: string | null, from: string) => boolean;
}) {
  const remaining = new Map(input.loads.map(l => [l.id, l.liters]));
  const declared = new Map<string, number>();
  for (const u of input.uses) declared.set(formKey(u.form, u.siteKey), (declared.get(formKey(u.form, u.siteKey)) ?? 0) + u.liters);
  const consumed = new Map<string, number>();
  const discharged = new Map<string, { declared: number | null; liters: number }>();
  const order = new Map(input.loads.map((l, i) => [l.id, i]));
  for (const d of [...input.discharges].sort((a, b) => (order.get(a.loadId) ?? 0) - (order.get(b.loadId) ?? 0))) {
    const rest = remaining.get(d.loadId);
    if (rest === undefined) continue;
    const bySite = declared.get(formKey(d.form, d.siteKey));
    const key = bySite === undefined ? formKey(d.form, '') : formKey(d.form, d.siteKey);
    const total = bySite ?? input.formTotals?.get(d.form) ?? null;
    const liters = total === null ? 0 : round(Math.min(rest, Math.max(0, total - (consumed.get(key) ?? 0))));
    consumed.set(key, (consumed.get(key) ?? 0) + liters);
    remaining.set(d.loadId, round(rest - liters));
    discharged.set(d.id, { declared: total === null ? null : round(total), liters });
  }

  const siteDeclared = new Map<string, number>();
  const bySite = new Map<string, AllocationLoad[]>();
  for (const l of input.loads) if (l.generator && l.siteKey) bySite.set(l.siteKey, [...(bySite.get(l.siteKey) ?? []), l]);
  for (const [siteKey, loads] of bySite) {
    const since = loads.reduce((min, l) => (l.day < min ? l.day : min), loads[0].day);
    const inPool = new Map<string, number>();
    for (const u of input.uses) if (u.siteKey === siteKey && input.inRange(u.date, since)) inPool.set(u.form, (inPool.get(u.form) ?? 0) + u.liters);
    let pool = 0, total = 0;
    for (const [form, liters] of inPool) { total += liters; pool += Math.max(0, liters - (consumed.get(formKey(form, siteKey)) ?? 0)); }
    siteDeclared.set(siteKey, round(total));
    for (const l of loads) {
      const rest = remaining.get(l.id)!, used = Math.min(rest, pool);
      pool -= used;
      remaining.set(l.id, round(rest - used));
    }
  }
  return { remaining, discharged, siteDeclared };
}
