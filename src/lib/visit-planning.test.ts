import { describe, expect, it } from 'vitest';
import { planningWorkbookSheets } from '@/server/visit-planning-export';
import { groupBoard, planningInputSchema, projectionText, reportSummary, siteCodeCandidates, weekOf, type PlannedVisit } from './visit-planning';

const visit = (over: Partial<PlannedVisit>): PlannedVisit => ({ id: crypto.randomUUID(), day: '2026-12-09', zone: 'NON', subZone: 'Metán', project: 'NON - MPC', siteCode: 'ST00213', siteName: 'Metán Centro', taskType: 'PREVENTIVO', taskCode: 'FO-26-100001', formLink: null, technicians: ['Ana', 'Beto'], status: 'PLANIFICADO', outcome: '', shift: 'LABORAL', version: 0, addedDuringDay: false, closed: false, createdAt: '2026-12-08T12:00:00Z', reschedule: null, rescheduledFrom: null, ...over });

describe('planilla del cronograma', () => {
  it('asks the database for every padding of a site code', () => {
    expect(siteCodeCandidates(' st213 ')).toEqual(['ST213', 'ST0213', 'ST00213', 'ST000213']);
    expect(siteCodeCandidates('ST00078')).toEqual(['ST00078', 'ST78', 'ST078', 'ST0078', 'ST000078']);
    expect(siteCodeCandidates('')).toEqual([]);
  });
  it('weeks go from Monday to Sunday', () => {
    expect(weekOf('2026-12-09')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(weekOf('2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
  });
  it('groups the day by zone, sub-zone and crew, regardless of the order of the technicians', () => {
    const board = groupBoard([visit({}), visit({ siteCode: 'ST00300', technicians: ['beto', 'ana'], createdAt: '2026-12-08T12:01:00Z' }), visit({ subZone: '', siteCode: 'ST00400' }), visit({ zone: 'BAS', subZone: 'Tandil' })]);
    expect(board.map(z => z.zone)).toEqual(['BAS', 'NON']);
    expect(board[1].subZones.map(s => s.subZone)).toEqual(['Metán', '']);
    expect(board[1].subZones[0].crews).toHaveLength(1);
    expect(board[1].subZones[0].crews[0].visits.map(v => v.siteCode)).toEqual(['ST00213', 'ST00300']);
  });
  it('writes the projection for the boss, one block per zone', () => {
    const text = projectionText('2026-12-09', [visit({}), visit({ siteCode: 'ST00999', siteName: '', taskType: 'CORRECTIVO', taskCode: '', addedDuringDay: true, technicians: [] }), visit({ siteCode: 'ST00300', rescheduledFrom: { id: 'x', originalDay: '2026-12-05', reason: 'Lluvia' } })]);
    expect(text).toContain('Proyección miércoles 09/12/2026 · NON');
    expect(text).toContain('3 sitios (2 planificados, 1 agregados en el día)');
    expect(text).toContain('• ST00213 Metán Centro — Preventivo FO-26-100001');
    expect(text).toContain('[reprogramado del 05/12]');
    expect(text).toContain('Cuadrilla: sin asignar');
    expect(projectionText('2026-12-09', [])).toContain('Sin sitios programados');
  });
  it('counts planned, added, done, not done, reprogrammed and waiting per zone and in total', () => {
    const { summary, byDay } = reportSummary([visit({ status: 'REALIZADO' }), visit({ status: 'CANCELADO', reschedule: { id: 'r', status: 'REPROGRAMADO', reason: 'x', newDay: '2026-12-10', version: 1 } }),
      visit({ status: 'CANCELADO', reschedule: { id: 's', status: 'PENDIENTE', reason: 'x', newDay: null, version: 0 } }), visit({ addedDuringDay: true, status: 'CON_PENDIENTES' }), visit({ zone: 'BAS', day: '2026-12-10' })]);
    expect(summary.find(s => s.zone === 'NON')).toEqual({ zone: 'NON', planned: 3, added: 1, done: 2, notDone: 2, rescheduled: 1, waiting: 1, open: 0 });
    expect(summary.at(-1)).toMatchObject({ zone: 'TOTAL', planned: 4, open: 1 });
    expect(byDay.map(d => d.day + ' ' + d.zone)).toEqual(['2026-12-09 NON', '2026-12-10 BAS']);
  });
  it('a "No realizado" needs a reason, and the planning row needs a site', () => {
    expect(() => planningInputSchema.parse({ action: 'notDone', id: crypto.randomUUID(), version: 0, reason: ' ' })).toThrow();
    expect(() => planningInputSchema.parse({ action: 'plan', requestKey: crypto.randomUUID(), day: '2026-12-09', zone: 'NON', siteCode: '', taskType: 'PREVENTIVO' })).toThrow();
  });
  it('the weekly Excel has the summary, per day, visits, reprogramming and added sheets', () => {
    const v = [visit({ formLink: 'https://claro.sytex.io/d/f/x', status: 'CANCELADO', outcome: 'Salió correctivo', reschedule: { id: 'r', status: 'REPROGRAMADO', reason: 'Salió correctivo', newDay: '2026-12-11', version: 1 } }), visit({ addedDuringDay: true, siteCode: 'ST00999' })];
    const sheets = planningWorkbookSheets({ from: '2026-12-07', to: '2026-12-13', zone: '', visits: v, reschedules: [], ...reportSummary(v) }, { generatedBy: 'Coord', generatedAt: '2026-12-09T12:00:00Z', period: 'week' });
    expect(sheets.map(s => s.name)).toEqual(['Resumen', 'Por día', 'Visitas', 'No realizados y reprog.', 'Agregados en el día', 'Datos del reporte']);
    expect(sheets[0].rows.at(-1)).toEqual(['TOTAL', 1, 1, 0, 1, 1, 0, 1, 0]);
    expect(sheets[2].rows[1]).toEqual(expect.arrayContaining([{ text: 'FO-26-100001', link: 'https://claro.sytex.io/d/f/x' }, 'No realizado', 'Salió correctivo', 'Reprogramado al 11/12/2026']));
    expect(sheets[4].rows).toHaveLength(2);
    expect(planningWorkbookSheets({ from: '2026-12-09', to: '2026-12-09', zone: 'NON', visits: [], reschedules: [], ...reportSummary([]) }, { generatedBy: 'C', generatedAt: '', period: 'day' }).map(s => s.name)).not.toContain('Por día');
  });
});
