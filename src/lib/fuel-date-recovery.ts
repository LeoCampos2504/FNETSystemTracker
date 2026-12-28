import type { SiteFuelLoad } from '@/contracts/operations';

/** Same rule the server applies before it asks Sytex for the date of a form (api/operations/fuel-form-date). */
export const canRecoverFuelDate = (load: Pick<SiteFuelLoad, 'formCode' | 'siteCode' | 'date' | 'dateBasis'>) =>
  (!load.date || load.dateBasis === 'ANSWER') && /^FO-\d{2}-\d{5,6}$/.test(load.formCode) && !!load.siteCode;

/** Loads that still have no date and can be recovered, one per form and site (a recovered date serves them all). */
export function loadsMissingDate<T extends Pick<SiteFuelLoad, 'formCode' | 'siteCode' | 'date' | 'dateBasis'>>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter(load => {
    if (!canRecoverFuelDate(load)) return false;
    const key = load.formCode + '|' + load.siteCode.trim().toUpperCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
