"use client";
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Holiday, OffHoursVisit } from '@/contracts/operations';
import { guardDayAt, placeLabel, type GuardCalendarOverview } from '@/lib/guard-calendar';
import { addDays, guardIsCurrent, guardStart, mondayOf, monthRange, weekdayName } from '@/lib/guard-domain';
import { formatOperationalDate, operationalDateTimeToEpoch } from '@/lib/operational-timezone';
import { GuardCrewBoard } from './guard-crew-board';
import { GuardCalendar, crewColors } from './guard-calendar';
import { GuardTechnicianReport } from './guard-technician-report';
import { useGuardClock } from './use-guard-clock';
import { Feedback, opCall, operationToday, projectLabel, useOperation } from './operations-common';
import s from './operations.module.css';
import c from './guard-calendar.module.css';

const fmt = formatOperationalDate;
const long = (day: string) => weekdayName(day) + ' ' + fmt(day);
const statusText: Record<string, string> = { PLANIFICADO: 'Planificado', EN_CURSO: 'En curso', REALIZADO: 'Realizado', CON_PENDIENTES: 'Con pendientes', CANCELADO: 'Cancelado' };
function useOverview(from: string, to: string, revision: number | string) {
  const [data, setData] = useState<GuardCalendarOverview | null>(null), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    opCall<GuardCalendarOverview>('/api/operations/guard?from=' + from + '&to=' + to).then(o => { if (active) { setData(o); setError(''); } }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [from, to, revision]);
  return { data, error };
}
/** Counter that changes when the tab comes back into view after at least five minutes: a cheap refresh instead of polling. */
function useFocusRevision(minimumMs = 5 * 60 * 1000) {
  const [revision, setRevision] = useState(0), last = useRef(0);
  useEffect(() => {
    last.current = Date.now();
    const wake = () => { if (document.visibilityState === 'visible' && Date.now() - last.current >= minimumMs) { last.current = Date.now(); setRevision(v => v + 1); } };
    document.addEventListener('visibilitychange', wake); window.addEventListener('focus', wake);
    return () => { document.removeEventListener('visibilitychange', wake); window.removeEventListener('focus', wake); };
  }, [minimumMs]);
  return revision;
}
function OffHoursTable({ items, editable, onSaved }: { items: OffHoursVisit[]; editable: boolean; onSaved: () => void }) {
  const op = useOperation();
  const save = (id: string, value: string) => op.run(async () => {
    const hours = value.trim() === '' ? null : Number(value.replace(',', '.'));
    await opCall('/api/operations/guard', { action: 'setHours', visitId: id, hours }); onSaved(); op.setSuccess('Horas guardadas.');
  });
  if (!items.length) return <p className={s.note}>No hay tareas fuera de horario laboral en este período.</p>;
  return <><Feedback {...op}/><div className={s.tableWrap}><table className={s.compact}><thead><tr>{['Fecha','Zona','Sitio','Tarea','Técnicos','Estado',...(editable ? ['Horas'] : ['Resultado'])].map(t => <th key={t}>{t}</th>)}</tr></thead><tbody>{items.map(v => <tr key={v.id}>
    <td className={s.nowrap}>{fmt(v.day)}</td><td className={s.nowrap}>{projectLabel(v.project)}</td><td>{v.siteCode}<small>{v.siteName}</small></td><td>{v.taskCode || 'Imprevisto'}</td><td>{v.technicians.join(' / ')}</td><td>{statusText[v.status] ?? v.status}</td>
    <td>{editable ? <input aria-label={'Horas de ' + v.siteCode} style={{ width: 90 }} inputMode="decimal" defaultValue={v.hours ?? ''} placeholder="0,5" onBlur={e => { if (e.target.value !== String(v.hours ?? '')) void save(v.id, e.target.value); }}/> : v.outcome || '—'}</td>
  </tr>)}</tbody></table></div></>;
}
/** Consecutive days with the same name read as one holiday ("24/03 al 25/03 · Feriado puente"). */
function holidayRuns(holidays: Holiday[]) {
  const runs: { from: string; to: string; name: string; days: string[] }[] = [];
  for (const h of [...holidays].sort((a, b) => a.day.localeCompare(b.day))) {
    const last = runs.at(-1);
    if (last && last.name === h.name && addDays(last.to, 1) === h.day) { last.to = h.day; last.days.push(h.day); } else runs.push({ from: h.day, to: h.day, name: h.name, days: [h.day] });
  }
  return runs;
}
function Holidays({ data, onSaved }: { data: GuardCalendarOverview | null; onSaved: () => void }) {
  const op = useOperation(), [from, setFrom] = useState(''), [to, setTo] = useState(''), [name, setName] = useState('');
  const add = (e: FormEvent) => { e.preventDefault(); void op.run(async () => {
    const r = await opCall<{ days: number }>('/api/operations/guard', { action: 'addHoliday', day: from, ...(to && to !== from ? { to } : {}), name });
    setFrom(''); setTo(''); setName(''); onSaved(); op.setSuccess(r.days > 1 ? r.days + ' feriados guardados.' : 'Feriado guardado.');
  }); };
  const remove = (days: string[]) => { if (window.confirm(days.length > 1 ? `¿Quitar los ${days.length} días de este feriado?` : '¿Quitar el feriado del ' + fmt(days[0]) + '?')) void op.run(async () => { for (const day of days) await opCall('/api/operations/guard', { action: 'removeHoliday', day }); onSaved(); }); };
  const runs = holidayRuns(data?.holidays ?? []);
  return <details className={s.card}><summary><strong>Feriados del mes{runs.length ? ' · ' + data!.holidays.length + (data!.holidays.length === 1 ? ' día' : ' días') : ''}</strong></summary>
    <p className={s.note}>Los feriados se marcan en rojo en el calendario y se cuentan aparte en el resumen. Podés cargar varios días seguidos (por ejemplo, un fin de semana largo); el nombre es opcional.</p>
    <Feedback {...op}/>
    {runs.map(r => <p key={r.from} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0' }}><span className={`${c.tag} ${c.tagHoliday}`}>Feriado</span><span>{r.from === r.to ? long(r.from) : long(r.from) + ' al ' + long(r.to)} · <strong>{r.name}</strong></span><button type="button" disabled={op.busy} onClick={() => remove(r.days)}>Quitar</button></p>)}
    {data && !runs.length && <p className={s.note}>No hay feriados cargados en este mes.</p>}
    <form onSubmit={add}><div className={s.fields}><label>Desde<input type="date" required value={from} onChange={e => setFrom(e.target.value)}/></label><label>Hasta (opcional)<input type="date" min={from} value={to} onChange={e => setTo(e.target.value)}/></label><label>Nombre (opcional)<input maxLength={200} value={name} onChange={e => setName(e.target.value)} placeholder="Ej.: Día de la Soberanía"/></label></div><button className={s.primary} disabled={op.busy}>Guardar feriado</button></form>
  </details>;
}
export function GuardDuty() {
  const [month, setMonth] = useState(() => operationToday().slice(0,7)), [revision, setRevision] = useState(0);
  const { from, to } = monthRange(month), { data, error } = useOverview(from, to, revision), refresh = (createdMonth?: string) => { if (createdMonth) setMonth(createdMonth); setRevision(v => v + 1); };
  return <section className={s.app}>
    <header className={s.heading}><div><div className={s.kicker}>Guardias pasivas · cuadrillas · relevos</div><h1>Guardias</h1><p className={s.note}>Programá quién está de guardia cada día por zona y subzona, registrá cambios y relevos, y descargá el conteo del mes por técnico.</p></div>
      <div className={s.toolbar}><label>Mes<input type="month" value={month} onChange={e => { if (e.target.value) setMonth(e.target.value); }}/></label><a className={s.button} href={'/api/operations/export?kind=guard&month=' + month}>Descargar Excel del mes</a></div></header>
    <Feedback error={error}/>
    <GuardCalendar data={data} month={month} onMonthChange={setMonth} onSaved={() => refresh()} loadError={!!error}/>
    <GuardTechnicianReport data={data} month={month}/>
    <Holidays data={data} onSaved={() => refresh()}/>
    <details className={s.card}><summary><strong>Cuadrillas por período (carga anterior)</strong></summary><p className={s.note}>La carga por período con reemplazos sigue funcionando y se cuenta en el resumen. Para lo nuevo conviene usar el calendario: si un día tiene guardia en el calendario, reemplaza a la cuadrilla de la misma zona y subzona.</p>
      {data ? <GuardCrewBoard data={data} onSaved={refresh}/> : !error && <p className={s.note}>Cargando guardias…</p>}</details>
    <div className={s.card}><h2>Actividad fuera de horario</h2><p className={s.note}>Visitas del cronograma marcadas como fuera de horario. Cada integrante recibe sus horas completas; no se dividen.</p>{data && <OffHoursTable items={data.offHours} editable onSaved={() => refresh()}/>}</div>
  </section>;
}
/** Read-only CTIC. "Who is on duty now" is computed from the local clock; the data is fetched again only at the 08:00 handover, when the day changes or when the tab returns after five minutes. */
export function CticView({ onLogout }: { onLogout: () => void }) {
  const clock = useGuardClock(), guardDay = guardDayAt(clock), focus = useFocusRevision();
  const from = addDays(mondayOf(guardDay),-7), to = addDays(guardDay,14), { data,error } = useOverview(from,to,guardDay + ':' + focus);
  const now = new Date(clock);
  const current = data?.periods.filter(w => guardIsCurrent(w,now)) ?? [];
  const next = data?.periods.filter(w => operationalDateTimeToEpoch(w.startAt ?? guardStart(w.from)) > now.getTime()) ?? [];
  const today = (data?.days ?? []).filter(d => d.day === guardDay);
  return <main className={s.shell}><div className={s.app}><header className={s.heading}><strong>FNET TRACKER · CTIC</strong><button onClick={async () => { const r = await fetch('/api/auth/logout',{ method:'POST' }); if (r.ok) onLogout(); }}>Cerrar sesión</button></header><Feedback error={error}/>
    <div className={s.card}><h2>De guardia hoy · {fmt(guardDay)} 08:00 a {fmt(addDays(guardDay, 1))} 08:00</h2>{data && !today.length && <p className={s.note}>No hay guardias cargadas en el calendario para hoy.</p>}
      {today.map(d => <p key={d.zone + d.subZone} style={{ margin: '6px 0' }}><span className={c.crew} style={{ ...crewColors(d.technicians), display: 'inline-block', marginRight: 8 }}>{placeLabel(d.zone, d.subZone)}</span><strong>{d.technicians.join(' + ')}</strong>{d.crew && ' · ' + d.crew}{d.relief && ' · relevo'}{d.note && <small>{d.note}</small>}</p>)}</div>
    {data && <GuardCrewBoard data={data} onSaved={() => undefined}/>}
    <div className={s.card}><h2>Integrantes de guardia ahora (cuadrillas por período)</h2>{data && !current.length && <p>No hay guardia cargada para este momento.</p>}{current.map(w => <p key={w.id}><strong>{w.technician}</strong> · {fmt(w.from)} → relevo {fmt(w.to)}</p>)}</div>
    <div className={s.card}><h2>Próximos relevos</h2>{data && !next.length && <p>No hay próximas guardias cargadas.</p>}{next.map(w => <p key={w.id}>{w.technician} · {fmt(w.from)} → {fmt(w.to)}</p>)}</div>
    <div className={s.card}><h2>Tareas fuera de horario laboral</h2><p className={s.note}>Fuera de lunes a viernes de 08:00 a 18:00, hora Argentina.</p>{data && <OffHoursTable items={data.offHours} editable={false} onSaved={() => undefined}/>}</div>
  </div></main>;
}
