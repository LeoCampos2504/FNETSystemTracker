import type { ExcelCell } from '@/server/operations-xlsx';
import { planStatusLabels, rescheduleLabels, shortDay, visitTypeLabels, type PlannedVisit, type PlanningReport, type ZoneSummary } from '@/lib/visit-planning';

const dmy = (day: string | null) => day ? day.split('-').reverse().join('/') : '';
const link = (text: string, url: string | null): ExcelCell => url ? { text, link: url } : text;
const rate = (s: ZoneSummary) => { const total = s.planned + s.added; return total ? Math.round(s.done / total * 1000) / 10 : null; };
const summaryHead = ['Planificados', 'Agregados en el día (correctivos / imprevistos)', 'Realizados', 'No realizados', 'Reprogramados', 'Por reprogramar', 'Sin resultado cargado', 'Cumplimiento %'];
const summaryCells = (s: ZoneSummary): ExcelCell[] => [s.planned, s.added, s.done, s.notDone, s.rescheduled, s.waiting, s.open, rate(s)];
const origin = (v: PlannedVisit) => v.rescheduledFrom ? `Reprogramado del ${shortDay(v.rescheduledFrom.originalDay)}` : v.addedDuringDay ? 'Agregado en el día' : 'Planificado';
const followUp = (v: PlannedVisit) => !v.reschedule ? '' : v.reschedule.status === 'REPROGRAMADO' ? `Reprogramado al ${dmy(v.reschedule.newDay)}` : rescheduleLabels[v.reschedule.status];
const visitRow = (v: PlannedVisit): ExcelCell[] => [dmy(v.day), v.zone, v.subZone, v.siteCode, v.siteName, visitTypeLabels[v.taskType] ?? v.taskType, link(v.taskCode, v.formLink), v.technicians.join(' / '),
  v.shift === 'FUERA_DE_HORARIO' ? 'Fuera de horario' : 'Horario laboral', origin(v), planStatusLabels[v.status], v.outcome, followUp(v), v.closed ? 'Sí' : 'No'];

/** Sheets of the daily or weekly report, for one zone or every zone (general). */
export function planningWorkbookSheets(report: PlanningReport, meta: { generatedBy: string; generatedAt: string; period: 'day' | 'week' }) {
  const visitsHead = ['Día', 'Zona', 'Subzona', 'Sitio', 'Nombre del sitio', 'Tipo', 'Formulario Sytex', 'Técnicos', 'Horario', 'Origen', 'Estado', 'Resultado / motivo', 'Reprogramación', 'Jornada cerrada'];
  const sheets: { name: string; rows: ExcelCell[][] }[] = [
    { name: 'Resumen', rows: [['Zona', ...summaryHead], ...report.summary.map(s => [s.zone, ...summaryCells(s)])] },
  ];
  if (meta.period === 'week') sheets.push({ name: 'Por día', rows: [['Día', 'Zona', ...summaryHead], ...report.byDay.map(s => [dmy(s.day), s.zone, ...summaryCells(s)])] });
  sheets.push(
    { name: 'Visitas', rows: [visitsHead, ...report.visits.map(visitRow)] },
    { name: 'No realizados y reprog.', rows: [['Sitio', 'Nombre del sitio', 'Zona', 'Subzona', 'Tipo', 'Formulario Sytex', 'Día original', 'Motivo', 'Estado', 'Nuevo día', 'Nota', 'Cargado por', 'Resuelto por', 'Fecha de resolución'],
      ...report.reschedules.map(r => [r.siteCode, r.siteName, r.zone, r.subZone, visitTypeLabels[r.taskType] ?? r.taskType, link(r.taskCode, r.formLink), dmy(r.originalDay), r.reason, rescheduleLabels[r.status], dmy(r.newDay), r.note, r.createdBy, r.resolvedBy ?? '', r.resolvedAt ? dmy(r.resolvedAt.slice(0, 10)) : ''])] },
    { name: 'Agregados en el día', rows: [visitsHead, ...report.visits.filter(v => v.addedDuringDay).map(visitRow)] },
    { name: 'Datos del reporte', rows: [['Campo', 'Valor'], ['Período', report.from === report.to ? dmy(report.from) : `${dmy(report.from)} al ${dmy(report.to)}`], ['Zona', report.zone || 'General (todas las zonas)'], ['Generado por', meta.generatedBy], ['Fecha de generación', meta.generatedAt],
      ['Planificados', 'Sitios cargados en la planilla antes de la jornada'], ['Agregados en el día', 'Correctivos o imprevistos que se sumaron durante la jornada'], ['No realizados', 'Sitios marcados "No realizado" con su motivo; pasan a la bandeja "Por reprogramar"'],
      ['Cumplimiento %', 'Realizados (con o sin pendientes) sobre el total de sitios del período'], ['Origen', 'Cronograma de coordinadores FNET']] },
  );
  return sheets;
}
