import { describe, expect, it } from 'vitest';
import type { GuardCrew } from '@/contracts/guard-crew';
import { dayGroup, guardCoverage, guardDayAt, nextRotationDay, placeCalendar, rotationBlocks, rotationEnd, rotationPlan, rotationStartOnOrAfter, rotationWeekday, technicianConflicts, technicianMonthReport, type GuardDay } from './guard-calendar';

const row = (day: string, technicians: string[], extra: Partial<GuardDay> = {}): GuardDay => ({ zone: 'NON', subZone: 'Salta', day, crew: '', technicians, relief: false, replaced: [], note: '', version: 1, updatedAt: '2026-12-01T12:00:00.000Z', updatedBy: 'Coordinación', ...extra });
const crew = (id: string, zone: string, subZone: string, startAt: string, endAt: string, technicians: string[]): GuardCrew => ({ id, zone, subZone, startAt, endAt, initialTechnicians: technicians, version: 1, cancelled: false, legacyIds: [], segments: [{ startAt, endAt, technicians }], changes: [] });

describe('guard calendar: day classification', () => {
  it('splits hábil, sábado/domingo and feriado, a holiday outranking the weekend', () => {
    const holidays = new Set(['2026-12-08', '2026-12-05']);
    expect(dayGroup('2026-12-07', holidays)).toBe('HABIL');
    expect(dayGroup('2026-12-06', holidays)).toBe('FINDE');
    expect(dayGroup('2026-12-08', holidays)).toBe('FERIADO');
    expect(dayGroup('2026-12-05', holidays)).toBe('FERIADO');
  });
  it('keeps the previous guard day before the 08:00 handover (Argentina)', () => {
    expect(guardDayAt(Date.parse('2026-12-09T10:59:00Z'))).toBe('2026-12-08'); // 07:59 AR
    expect(guardDayAt(Date.parse('2026-12-09T11:00:00Z'))).toBe('2026-12-09'); // 08:00 AR
  });
});

describe('guard calendar: rotation defaults', () => {
  it('rotates NON (also written NOA) on Wednesday and the other zones on Friday', () => {
    expect(rotationWeekday('NON')).toBe(3);
    expect(rotationWeekday('noa')).toBe(3);
    expect(rotationWeekday('BAS')).toBe(5);
  });
  it('proposes the range until the day before the next rotation', () => {
    expect(rotationEnd('2026-12-02', 3)).toBe('2026-12-08');
    expect(rotationEnd('2026-12-07', 3)).toBe('2026-12-08');
    expect(rotationEnd('2026-12-04', 5)).toBe('2026-12-10');
    expect(nextRotationDay('2026-12-02', 3)).toBe('2026-12-09');
    expect(rotationStartOnOrAfter('2026-12-02', 3)).toBe('2026-12-02');
    expect(rotationStartOnOrAfter('2026-12-03', 5)).toBe('2026-12-04');
  });
  it('cuts the blocks at every rotation day and cycles the crews in order', () => {
    expect(rotationBlocks('2026-12-01', '2026-12-17', 3)).toEqual([{ from: '2026-12-01', to: '2026-12-01' }, { from: '2026-12-02', to: '2026-12-08' }, { from: '2026-12-09', to: '2026-12-15' }, { from: '2026-12-16', to: '2026-12-17' }]);
    const plan = rotationPlan('2026-12-02', '2026-12-22', [{ crew: 'A', technicians: ['Ana', 'Beto'] }, { crew: 'B', technicians: ['Caro', 'Dani'] }], 3);
    expect(plan).toHaveLength(21);
    expect(plan[0]).toEqual({ day: '2026-12-02', crew: 'A', technicians: ['Ana', 'Beto'] });
    expect(plan[6].crew).toBe('A');
    expect(plan[7]).toMatchObject({ day: '2026-12-09', crew: 'B' });
    expect(plan[14]).toMatchObject({ day: '2026-12-16', crew: 'A' });
    expect(rotationPlan('2026-12-02', '2026-12-01', [{ crew: 'A', technicians: ['Ana'] }], 3)).toEqual([]);
  });
});

describe('guard calendar: per-technician count', () => {
  const holidays = ['2026-12-08'];
  it('counts both members of a crew, splits by kind of day and lists the dates', () => {
    const days = ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'].map(d => row(d, ['Ana', 'Beto']));
    const report = technicianMonthReport(guardCoverage({ days, crews: [], periods: [], month: '2026-12' }), holidays);
    expect(report.map(r => r.technician)).toEqual(['Ana', 'Beto']);
    expect(report[0]).toMatchObject({ habiles: 2, findes: 2, feriados: 1, total: 5 });
    expect(report[0].dates.map(d => d.day)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']);
  });
  it('credits a relieved day to whoever actually covered, and a one-day override replaces the crew of that day only', () => {
    const days = [row('2026-12-02', ['Ana', 'Beto']), row('2026-12-03', ['Caro', 'Dani'], { relief: true, replaced: ['Ana', 'Beto'], note: 'Ana enferma' }), row('2026-12-04', ['Ana', 'Beto'])];
    const report = technicianMonthReport(guardCoverage({ days, crews: [], periods: [], month: '2026-12' }), holidays);
    const ana = report.find(r => r.technician === 'Ana')!, caro = report.find(r => r.technician === 'Caro')!;
    expect(ana.total).toBe(2);
    expect(caro).toMatchObject({ total: 1, habiles: 1 });
    expect(caro.dates[0]).toMatchObject({ day: '2026-12-03', relief: true });
  });
  it('counts a technician once per day even in two places, and ignores days outside the month', () => {
    const days = [row('2026-12-02', ['Ana', 'Beto']), row('2026-12-02', ['Ana', 'Eva'], { subZone: 'Jujuy' }), row('2026-11-30', ['Ana', 'Beto'])];
    const report = technicianMonthReport(guardCoverage({ days, crews: [], periods: [], month: '2026-12' }), holidays);
    expect(report.find(r => r.technician === 'Ana')).toMatchObject({ total: 1 });
    expect(report.find(r => r.technician === 'Ana')!.dates[0].places).toEqual(['NON · Salta', 'NON · Jujuy']);
    expect(technicianConflicts(days)).toEqual([{ technician: 'Ana', day: '2026-12-02', places: ['NON · Salta', 'NON · Jujuy'] }]);
  });
  it('keeps crews loaded by period, but a day assignment of the same place replaces them for that day', () => {
    // 2026-12-02 08:00 AR to 2026-12-04 08:00 AR = two guard days.
    const crews = [crew('c1', 'NON', 'Salta', '2026-12-02T11:00:00.000Z', '2026-12-04T11:00:00.000Z', ['Ana', 'Beto']), crew('c2', 'BAS', '', '2026-12-02T11:00:00.000Z', '2026-12-03T11:00:00.000Z', ['Fede', 'Gabi'])];
    const days = [row('2026-12-03', ['Caro', 'Dani'], { relief: true })];
    const entries = guardCoverage({ days, crews, periods: [], month: '2026-12' });
    const report = technicianMonthReport(entries, holidays);
    expect(report.find(r => r.technician === 'Ana')).toMatchObject({ total: 1 });
    expect(report.find(r => r.technician === 'Caro')).toMatchObject({ total: 1 });
    expect(report.find(r => r.technician === 'Fede')).toMatchObject({ total: 1 });
    const calendar = placeCalendar(days, crews, 'NON', 'salta', '2026-12');
    expect(calendar.get('2026-12-02')).toMatchObject({ source: 'CUADRILLA', technicians: ['Ana', 'Beto'] });
    expect(calendar.get('2026-12-03')).toMatchObject({ source: 'CALENDARIO', technicians: ['Caro', 'Dani'] });
    expect(calendar.has('2026-12-04')).toBe(false);
  });
  it('keeps old records without zone and counts the off-hours tasks per member', () => {
    const entries = guardCoverage({ days: [], crews: [], periods: [{ technician: 'Hugo', from: '2026-12-07', to: '2026-12-09' }], month: '2026-12' });
    const report = technicianMonthReport(entries, holidays, [{ technicians: ['Hugo', 'hugo'], hours: 2.5 }]);
    expect(report[0]).toMatchObject({ technician: 'Hugo', habiles: 1, feriados: 1, total: 2, tasks: 1, hours: 2.5 });
  });
});
