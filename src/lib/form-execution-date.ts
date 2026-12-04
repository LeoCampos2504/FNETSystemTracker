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
