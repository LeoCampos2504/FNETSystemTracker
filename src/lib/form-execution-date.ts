import { fold } from './filters';

/** A general date question belongs to the form header, even when no site is attached to that answer. */
export function isFormDateQuestion(group: string, question: string) {
  if (/^\[#\d+\]/.test(group.trim())) return false;
  const q = fold(question).replace(/^[¿¡]+\s*/, '').replace(/[?:.]+$/, '').trim();
  return /^fecha(?: y hora)? (?:del|de) formulario$/.test(q)
    || /^(?:fecha|fecha y hora)$/.test(q)
      && /^(?:|general|datos generales|informacion general|datos del formulario|encabezado)$/.test(fold(group));
}

/** Explicit answers verified in the preventive and corrective FO templates.
 * Submission, approval, last edit, plan and end dates are not the start of the work. */
export function isFormStartQuestion(question: string) {
  const q = fold(question).replace(/^[¿¡]+\s*/, '').replace(/[?:.]+$/, '').trim();
  return /^fecha y hora de inicio de (?:las? )?(?:tareas?|trabajo|mantenimiento)$/.test(q)
    || /^fecha(?: y hora)? de inicio (?:de|del|de la|de las) (?:trabajo|tarea|tareas|mantenimiento)$/.test(q)
    || /^el mantenimiento (?:correctivo|preventivo) inicia el$/.test(q)
    || /^fecha de (?:realizacion|ejecucion)(?: (?:de|del|de la|de las) (?:trabajo|tarea|tareas|mantenimiento))?$/.test(q);
}

/**
 * "FECHA Y HORA DE FIN DE TAREAS" (1.25 in the FO templates): when the technician finished the work. It is the
 * realization date of the form; the task's "Fecha de fin" and the plan date are not.
 */
export function isFormEndQuestion(question: string) {
  const q = fold(question).replace(/^[¿¡]+\s*/, '').replace(/[?:.]+$/, '').trim();
  return /^fecha y hora de (?:fin|finalizacion) de (?:las? )?(?:tareas?|trabajos?|mantenimiento)$/.test(q)
    || /^fecha(?: y hora)? de (?:fin|finalizacion) (?:de|del|de la|de las) (?:trabajo|trabajos|tarea|tareas|mantenimiento)$/.test(q)
    || /^el mantenimiento (?:correctivo|preventivo) (?:finaliza|termina) el$/.test(q);
}

/**
 * A date or date-and-time answer as Sytex exports it ("2026-12-03 16:34", "03/12/2026 16:34:00"): the time is
 * Argentina's, returned as an ISO instant; a bare day stays YYYY-MM-DD. Anything else, or an impossible date, is null.
 */
export function formAnswerDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const local = value.trim().replace(/^(\d{1,2})([-/])(\d{1,2})\2(\d{4})/, (_, d: string, _sep: string, m: string, y: string) => [y, m.padStart(2, '0'), d.padStart(2, '0')].join('-'))
    .replace(/\s+(?:a las\s+)?(?=\d{1,2}:)/i, 'T').replace(/T(\d):/, 'T0$1:').replace(/(T\d{2}:\d{2}:\d{2})\.\d+$/, '$1');
  const match = local.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?(?:\s*h(?:s|rs)?\.?)?$/i);
  if (!match) return null;
  const [, y, m, d, hh, mm, ss] = match;
  const civil = `${y}-${m}-${d}`;
  if (Number.isNaN(Date.parse(civil + 'T00:00:00Z')) || new Date(civil + 'T00:00:00Z').toISOString().slice(0, 10) !== civil) return null;
  if (hh === undefined) return civil;
  if (Number(hh) > 23 || Number(mm) > 59 || Number(ss ?? 0) > 59) return null;
  // Argentina has no daylight saving time: its offset is always -03:00.
  return new Date(`${civil}T${hh}:${mm}:${ss ?? '00'}-03:00`).toISOString();
}
