'use client';

import { Fragment, useMemo, useState } from 'react';
import { guardCoverage, technicianMonthReport, type GuardCalendarOverview } from '@/lib/guard-calendar';
import o from './operations.module.css';
import s from './guard-calendar.module.css';

const number = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
const short = (day: string) => day.slice(8) + '/' + day.slice(5, 7);

/** Month-end count per technician: días hábiles, sábados y domingos, feriados and total, with the exact dates. */
export function GuardTechnicianReport({ data, month }: { data: GuardCalendarOverview | null; month: string }) {
  const [place, setPlace] = useState(''), [open, setOpen] = useState('');
  const active = data?.from.slice(0, 7) === month ? data : null;
  const entries = useMemo(() => active ? guardCoverage({ days: active.days ?? [], crews: active.crews ?? [], periods: active.periods, month }) : [], [active, month]);
  const places = useMemo(() => [...new Set(entries.map(e => e.place.split(' · ')[0]).filter(Boolean))].sort(), [entries]);
  const rows = useMemo(() => active ? technicianMonthReport(place ? entries.filter(e => e.place.split(' · ')[0] === place) : entries, active.holidays.map(h => h.day), place ? [] : active.offHours) : [], [active, entries, place]);
  const withDays = rows.filter(r => r.total > 0), totals = withDays.reduce((t, r) => ({ habiles: t.habiles + r.habiles, findes: t.findes + r.findes, feriados: t.feriados + r.feriados, total: t.total + r.total }), { habiles: 0, findes: 0, feriados: 0, total: 0 });
  return <section className={`${o.card} ${s.report}`} aria-labelledby="guard-report-title">
    <div className={s.head}>
      <div><h2 id="guard-report-title" style={{ margin: 0 }}>Días de guardia por técnico · {month.split('-').reverse().join('/')}</h2>
        <p>Cada integrante de la cuadrilla suma el día. En un relevo suma quien cubrió. Un feriado en fin de semana cuenta como feriado, una sola vez.</p></div>
      <div className={s.filters}>
        <label>Zona<select value={place} onChange={e => setPlace(e.target.value)}><option value="">Todas las zonas</option>{places.map(p => <option key={p}>{p}</option>)}</select></label>
        <a className={o.button} href={'/api/operations/export?kind=guard&month=' + month}>Descargar Excel</a>
      </div>
    </div>
    {!active ? <p className={o.note}>Cargando…</p> : !withDays.length ? <p className={o.note}>Sin guardias cargadas en este mes.</p> : <div className={o.tableWrap}><table className={o.compact}>
      <thead><tr><th>Técnico</th><th className={s.num}>Hábiles</th><th className={s.num}>Sáb. y dom.</th><th className={s.num}>Feriados</th><th className={s.num}>Total</th><th>Fechas</th></tr></thead>
      <tbody>{withDays.map(r => <Fragment key={r.technician}>
        <tr><td><button type="button" aria-expanded={open === r.technician} style={{ border: 0, padding: 0, minHeight: 0, background: 'none', fontWeight: 700 }} onClick={() => setOpen(open === r.technician ? '' : r.technician)}>{r.technician}</button></td>
          <td className={s.num}>{number(r.habiles)}</td><td className={s.num}>{number(r.findes)}</td><td className={s.num}>{number(r.feriados)}</td><td className={s.num}><strong>{number(r.total)}</strong></td>
          <td><span className={s.dates}>{r.dates.map(d => <span key={d.day} className={d.group === 'FERIADO' ? s.dHoliday : d.group === 'FINDE' ? s.dWeekend : ''} title={[d.places.join(', '), d.crews.join(', '), d.relief ? 'relevo' : '', d.days < 1 ? number(d.days) + ' de día (relevo a mitad del día)' : ''].filter(Boolean).join(' · ')}>{short(d.day)}{d.relief ? ' R' : ''}{d.days < 1 ? ' ½' : ''}</span>)}</span></td></tr>
        {open === r.technician && <tr><td colSpan={6}><ul className={s.history}>{r.dates.map(d => <li key={d.day}><strong>{short(d.day)}</strong> · {d.group === 'FERIADO' ? 'Feriado' : d.group === 'FINDE' ? 'Fin de semana' : 'Hábil'} · {d.places.join(', ') || 'Carga anterior sin zona'}{d.crews.length ? ' · ' + d.crews.join(', ') : ''}{d.relief ? ' · relevo' : ''}{d.days < 1 ? ' · ' + number(d.days) + ' día' : ''}</li>)}</ul></td></tr>}
      </Fragment>)}</tbody>
      <tfoot><tr><th>Total</th><th className={s.num}>{number(totals.habiles)}</th><th className={s.num}>{number(totals.findes)}</th><th className={s.num}>{number(totals.feriados)}</th><th className={s.num}>{number(totals.total)}</th><th/></tr></tfoot>
    </table></div>}
    <p className={o.note}>Referencias: fondo amarillo = sábado o domingo, rojo = feriado, «R» = relevo. Tocá un técnico para ver el detalle de cada día.</p>
  </section>;
}
