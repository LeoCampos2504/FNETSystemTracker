import { describe, expect, it } from 'vitest';
import { canRecoverFuelDate, loadsMissingDate } from './fuel-date-recovery';

const load = (formCode: string, siteCode: string, date: string | null) => ({ formCode, siteCode, date });

describe('loadsMissingDate', () => {
  it('keeps only loads without a date that have a valid FO and a site', () => {
    const rows = [load('FO-26-470081', 'ST00079', null), load('FO-26-773127', 'ST00079', '2026-12-11T12:52:00.000Z'), load('TA-26-1', 'ST00001', null), load('FO-26-12345', '', null)];
    expect(loadsMissingDate(rows).map(row => row.formCode)).toEqual(['FO-26-470081']);
  });
  it('asks once per form and site, even if the form has several loads', () => {
    const rows = [load('FO-26-470081', 'ST00079', null), load('FO-26-470081', ' st00079', null), load('FO-26-470081', 'ST00080', null)];
    expect(loadsMissingDate(rows)).toHaveLength(2);
  });
  it('accepts 5 and 6 digit form codes only', () => {
    expect(canRecoverFuelDate(load('FO-26-97807', 'ST1', null))).toBe(true);
    expect(canRecoverFuelDate(load('FO-26-1234', 'ST1', null))).toBe(false);
    expect(canRecoverFuelDate(load('FO-26-1234567', 'ST1', null))).toBe(false);
  });
});
