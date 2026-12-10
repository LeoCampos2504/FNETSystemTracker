'use client';

import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, History, Plus, Repeat, Trash2, X } from 'lucide-react';
import {
  crewKey, crewLabel, dayGroup, guardDayAt, placeCalendar, placeKey, placeLabel, rotationBlocks, rotationEnd, rotationPlan, rotationStartOnOrAfter,
  rotationWeekday, technicianConflicts, weekdayLabels, type GuardCalendarOverview, type GuardCrewChoice, type GuardDayHistory, type PlaceDay,
} from '@/lib/guard-calendar';
import { daysBetween, monthRange, normalizeName } from '@/lib/guard-domain';
import { monthDays, shiftMonth } from '@/lib/mendel-calendar';
import { formatOperationalDate, formatOperationalDateTime } from '@/lib/operational-timezone';
import { Feedback, opCall, useOperation } from './operations-common';
import { useGuardClock } from './use-guard-clock';
import o from './operations.module.css';
import s from './guard-calendar.module.css';

const weekdayHeads = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const monthFormat = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const northSubZones = ['Salta', 'Jujuy', 'Metán', 'Orán'];
const palette = [['#e8f0ff', '#4f7be0'], ['#e5f6ef', '#2f9a6f'], ['#f3e9ff', '#8a55d6'], ['#fff0e0', '#d9822b'], ['#e3f5f8', '#2a93a8'], ['#fde8f1', '#c2477e'], ['#eef0d9', '#8a9a2a'], ['#ececf3', '#6b6f86']];
/** Same crew, same colour, in every month: rotations read at a glance. */
export function crewColors(technicians: string[]): CSSProperties {
  let hash = 0;
  for (const char of crewKey({ technicians })) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const [bg, line] = palette[hash % palette.length];
  return { '--crew-bg': bg, '--crew-line': line } as CSSProperties;
}
const surname = (name: string) => { const parts = name.trim().split(' '); return parts.length > 1 ? parts.slice(1).join(' ') : name; };
const shortCrew = (day: { crew?: string; technicians: string[] }) => day.crew?.trim() || day.technicians.map(surname).join(' + ');
const placeStorage = 'fnet-guardias-lugar';

type Props = { data: GuardCalendarOverview | null; month: string; onMonthChange: (month: string) => void; onSaved: () => void; loadError: boolean };

/** Monthly calendar of one zone/sub-zone: which crew is on duty each day, weekends and holidays marked; coordination programs and edits it. */
export function GuardCalendar({ data, month, onMonthChange, onSaved, loadError }: Props) {
  const clock = useGuardClock(), onDuty = guardDayAt(clock);
  const active = data?.from.slice(0, 7) === month ? data : null;
  const [chosen, setChosen] = useState<{ zone: string; subZone: string } | null>(() => {
    if (typeof window === 'undefined') return null;
    try { return JSON.parse(window.localStorage.getItem(placeStorage) ?? 'null'); } catch { return null; }
  });
  const [highlight, setHighlight] = useState(''), [open, setOpen] = useState(''), [programOpen, setProgramOpen] = useState(false);
  const zones = useMemo(() => data?.guardZones?.length ? data.guardZones : data?.zones ?? [], [data]);
  const zone = chosen && zones.includes(chosen.zone) ? chosen.zone : zones.find(z => data?.days?.some(d => d.zone === z)) ?? zones[0] ?? '';
  const subZones = useMemo(() => {
    const names = new Map<string, string>();
    const add = (name: string) => { const key = normalizeName(name); if (!names.has(key)) names.set(key, name.trim()); };
    for (const d of data?.days ?? []) if (d.zone === zone) add(d.subZone);
    for (const c of data?.crews ?? []) if (c.zone === zone) add(c.subZone ?? '');
    for (const c of data?.recentCrews ?? []) if (c.zone === zone) add(c.subZone);
    if (['NON', 'NOA'].includes(zone)) northSubZones.forEach(add);
    if (!names.size) add('');
    if (chosen?.zone === zone) add(chosen.subZone);
    return [...names.values()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, 'es')));
  }, [data, zone, chosen]);
  const subZone = chosen?.zone === zone && subZones.some(n => normalizeName(n) === normalizeName(chosen.subZone)) ? subZones.find(n => normalizeName(n) === normalizeName(chosen.subZone))! : subZones[0] ?? '';
  const choose = (next: { zone: string; subZone: string }) => { setChosen(next); try { window.localStorage.setItem(placeStorage, JSON.stringify(next)); } catch { /* private mode */ } };

  const calendar = useMemo(() => active ? placeCalendar(active.days ?? [], active.crews ?? [], zone, subZone, month) : new Map<string, PlaceDay>(), [active, zone, subZone, month]);
  const holidays = useMemo(() => new Map(active?.holidays.map(h => [h.day, h.name])), [active]);
  const holidaySet = useMemo(() => new Set(holidays.keys()), [holidays]);
  const conflicts = useMemo(() => technicianConflicts(active?.days ?? []).filter(c => c.places.includes(placeLabel(zone, subZone))), [active, zone, subZone]);
  const placeCrews = useMemo(() => {
    const list = new Map<string, GuardCrewChoice>();
    for (const c of data?.recentCrews ?? []) if (placeKey(c.zone, c.subZone) === placeKey(zone, subZone)) list.set(crewKey(c), { crew: c.crew, technicians: c.technicians });
    for (const d of calendar.values()) if (!list.has(crewKey(d))) list.set(crewKey(d), { crew: d.crew, technicians: d.technicians });
    return [...list.values()];
  }, [data, calendar, zone, subZone]);
  const technicians = useMemo(() => [...new Map([...(data?.technicians ?? []), ...[...calendar.values()].flatMap(d => d.technicians)].map(t => [normalizeName(t), t])).values()].sort((a, b) => a.localeCompare(b, 'es')), [data, calendar]);
  const { from, to } = monthRange(month), covered = daysBetween(from, to).filter(d => calendar.has(d)).length;
  const editable = !!active?.canEditDays;
  const changeMonth = (value: string) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value !== month) onMonthChange(value); };

  return <section className={s.panel} aria-labelledby="guard-calendar-title">
    <div className={s.head}>
      <div><h2 id="guard-calendar-title">Calendario de guardias pasivas</h2><p>Cada día va de las 08:00 a las 08:00 del día siguiente (hora Argentina). Tocá un día para ver o cambiar quién está de guardia.</p></div>
      <div className={s.filters}>
        <label>Zona<select value={zone} onChange={e => choose({ zone: e.target.value, subZone: '' })}>{zones.map(z => <option key={z}>{z}</option>)}</select></label>
        <label>Resaltar técnico<select value={highlight} onChange={e => setHighlight(e.target.value)}><option value="">Todos</option>{technicians.map(t => <option key={t} value={normalizeName(t)}>{t}</option>)}</select></label>
      </div>
    </div>
    {subZones.length > 1 && <div className={s.places} role="group" aria-label="Subzona">{subZones.map(name => <button key={name || '-'} type="button" aria-pressed={normalizeName(name) === normalizeName(subZone)} onClick={() => choose({ zone, subZone: name })}>{name || 'Toda la zona'}</button>)}</div>}
    <div className={s.navigation}>
      <button type="button" aria-label="Mes anterior" onClick={() => changeMonth(shiftMonth(month, -1))}><ChevronLeft size={18}/></button>
      <strong>{monthFormat.format(new Date(month + '-15T12:00:00Z'))}</strong>
      <button type="button" aria-label="Mes siguiente" onClick={() => changeMonth(shiftMonth(month, 1))}><ChevronRight size={18}/></button>
      <button type="button" onClick={() => changeMonth(onDuty.slice(0, 7))}>Hoy</button>
      {editable && <button type="button" className={o.primary} onClick={() => setProgramOpen(!programOpen)}><Repeat size={16}/> Programar guardias</button>}
    </div>
    <div className={s.summary} aria-live="polite">
      {active ? <><span><strong>{placeLabel(zone, subZone) || 'Sin zona'}</strong></span><span>{covered} de {daysBetween(from, to).length} días con guardia</span>{covered < daysBetween(from, to).length && <span>{daysBetween(from, to).length - covered} sin cargar</span>}</> : <span>{loadError ? 'No se pudo cargar este mes.' : 'Cargando el mes…'}</span>}
    </div>
    {active && active.dayStorageReady === false && <p className={s.warn}>El calendario por día todavía necesita su tabla en la base (se crea con el próximo despliegue). Se muestran las cuadrillas cargadas por período.</p>}
    {conflicts.length > 0 && <p className={s.warn}>Atención: {conflicts.map(c => c.technician + ' el ' + formatOperationalDate(c.day) + ' (' + c.places.join(' y ') + ')').join('; ')}. Está de guardia en dos lugares el mismo día; cuenta una sola vez.</p>}
    {programOpen && editable && <ProgramForm key={zone + "|" + subZone + "|" + month} zone={zone} subZone={subZone} month={month} onDuty={onDuty} crews={placeCrews} technicians={data?.technicians ?? []} calendar={calendar}
      onDone={(z, sz) => { choose({ zone: z, subZone: sz }); onSaved(); }} onClose={() => setProgramOpen(false)}/>}
    <div className={s.legend}>
      <span><i style={{ background: '#fff8eb' }}/>Sábado o domingo</span><span><i style={{ background: '#fdeeee' }}/>Feriado</span>
      <span><i style={{ background: '#dfe8ff' }}/>Relevo</span><span><i style={{ boxShadow: 'inset 0 0 0 2px #1e4fc2' }}/>Guardia de hoy</span><span><i style={{ borderStyle: 'dashed' }}/>Sin guardia cargada</span>
    </div>
    <div className={s.grid}>
      {weekdayHeads.map(label => <span className={s.weekday} key={label}>{label}</span>)}
      {monthDays(month).map((date, index) => {
        if (!date) return <span key={'empty-' + index} aria-hidden="true"/>;
        const entry = calendar.get(date), group = dayGroup(date, holidaySet), holiday = holidays.get(date);
        const dim = !!highlight && !entry?.technicians.some(t => normalizeName(t) === highlight);
        const classes = [s.day, group === 'FERIADO' ? s.holiday : group === 'FINDE' ? s.weekend : '', date === onDuty ? s.today : '', dim ? s.dimmed : '', !entry && active ? s.empty : ''].join(' ');
        const label = `${weekdayLabels[new Date(date + 'T00:00:00Z').getUTCDay()]} ${formatOperationalDate(date)}${holiday ? ', feriado ' + holiday : ''}: ${entry ? crewLabel(entry) + (entry.relief ? ', relevo' : '') : 'sin guardia'}`;
        return <button key={date} type="button" className={classes} aria-label={label} aria-current={date === onDuty ? 'date' : undefined} onClick={() => setOpen(date)}>
          <span className={s.top}><span className={s.number}>{Number(date.slice(8))}</span>{group === 'FERIADO' ? <span className={`${s.tag} ${s.tagHoliday}`}>Feriado</span> : group === 'FINDE' ? <span className={`${s.tag} ${s.tagWeekend}`}>{new Date(date + 'T00:00:00Z').getUTCDay() === 6 ? 'Sáb' : 'Dom'}</span> : null}</span>
          {holiday && <span className={s.holidayName}>{holiday}</span>}
          {entry && <><span className={`${s.crew} ${entry.source === 'CUADRILLA' ? s.legacy : ''}`} style={crewColors(entry.technicians)}>{shortCrew(entry)}</span>
            {entry.crew && <span className={s.members}>{entry.technicians.join(', ')}</span>}
            {entry.relief && <span className={`${s.tag} ${s.tagRelief}`}>Relevo</span>}</>}
        </button>;
      })}
    </div>
    <p className={o.note}>Las cuadrillas cargadas por período (sistema anterior) se ven en cursiva; si cargás un día en el calendario, ese día reemplaza a la cuadrilla de la misma zona y subzona.</p>
    {open && <DayDialog day={open} zone={zone} subZone={subZone} entry={calendar.get(open)} holiday={holidays.get(open)} group={dayGroup(open, holidaySet)} editable={editable}
      crews={placeCrews} technicians={data?.technicians ?? []} onClose={() => setOpen('')} onSaved={() => { setOpen(''); onSaved(); }}/>}
  </section>;
}

function TechnicianPicker({ value, onChange, technicians }: { value: string[]; onChange: (names: string[]) => void; technicians: string[] }) {
  const slots = value.length < 4 ? [...value, ''] : value;
  return <>{slots.map((name, i) => <label key={i}>{i === 0 ? 'Técnico' : 'Técnico ' + (i + 1) + (i >= 2 ? ' (opcional)' : '')}
    <select value={name} required={i === 0} onChange={e => { const next = [...value]; if (e.target.value) next[i] = e.target.value; else next.splice(i, 1); onChange(next.filter(Boolean)); }}>
      <option value="">{i === 0 ? 'Elegir técnico…' : '—'}</option>
      {technicians.map(t => <option key={t} value={t} disabled={value.some((v, j) => j !== i && normalizeName(v) === normalizeName(t))}>{t}</option>)}
    </select></label>)}</>;
}

function CrewEditor({ index, value, onChange, crews, technicians, onRemove }: { index: number; value: GuardCrewChoice; onChange: (c: GuardCrewChoice) => void; crews: GuardCrewChoice[]; technicians: string[]; onRemove?: () => void }) {
  return <div className={s.crewRow}>
    <strong>{index === 0 && !onRemove ? 'Cuadrilla' : 'Cuadrilla ' + (index + 1) + ' de la rotación'}</strong>
    {crews.length > 0 && <label>Cuadrilla guardada<select value={crews.findIndex(c => crewKey(c) === crewKey(value) && c.crew === value.crew)} onChange={e => { const c = crews[Number(e.target.value)]; if (c) onChange({ ...c }); }}>
      <option value={-1}>Elegir…</option>{crews.map((c, i) => <option key={i} value={i}>{crewLabel(c)}</option>)}</select></label>}
    <label>Nombre (opcional)<input maxLength={100} value={value.crew} placeholder="Ej.: Cuadrilla Salta 1" onChange={e => onChange({ ...value, crew: e.target.value })}/></label>
    <TechnicianPicker value={value.technicians} technicians={technicians} onChange={names => onChange({ ...value, technicians: names })}/>
    {onRemove && <button type="button" onClick={onRemove}><Trash2 size={15}/> Quitar</button>}
  </div>;
}

function ProgramForm({ zone, subZone, month, onDuty, crews, technicians, calendar, onDone, onClose }: { zone: string; subZone: string; month: string; onDuty: string; crews: GuardCrewChoice[]; technicians: string[]; calendar: Map<string, PlaceDay>; onDone: (zone: string, subZone: string) => void; onClose: () => void }) {
  const op = useOperation(), monthEnd = monthRange(month).to;
  const [weekday, setWeekday] = useState(() => rotationWeekday(zone)), [rotation, setRotation] = useState(false);
  const [place, setPlace] = useState(subZone);
  const [from, setFrom] = useState(() => rotationStartOnOrAfter(onDuty > monthRange(month).from ? onDuty : monthRange(month).from, rotationWeekday(zone)));
  const [to, setTo] = useState(() => rotationEnd(from, rotationWeekday(zone)));
  const [list, setList] = useState<GuardCrewChoice[]>(() => [crews[0] ? { ...crews[0] } : { crew: '', technicians: [] }]);
  const chosen = rotation ? list : list.slice(0, 1), valid = from <= to && daysBetween(from, to).length <= 92 && chosen.every(c => c.technicians.length > 0);
  const plan = valid ? rotationPlan(from, to, chosen, weekday) : [];
  const blocks = valid ? rotationBlocks(from, to, weekday).map((b, i) => ({ ...b, crew: chosen[i % chosen.length] })) : [];
  const overwritten = normalizeName(place) === normalizeName(subZone) ? plan.filter(p => calendar.get(p.day)?.source === 'CALENDARIO').length : 0;
  const changeFrom = (value: string) => { setFrom(value); if (!rotation) setTo(rotationEnd(value, weekday)); };
  const submit = (e: FormEvent) => { e.preventDefault(); if (overwritten && !window.confirm(`Se van a reemplazar ${overwritten} días ya cargados. ¿Continuar?`)) return; void op.run(async () => {
    const r = await opCall<{ days: number; zone: string; subZone: string }>('/api/operations/guard', { action: 'program', zone, subZone: place.trim() || undefined, from, to, crews: chosen.map(c => ({ crew: c.crew.trim(), technicians: c.technicians })), weekday });
    op.setSuccess(`Guardia programada: ${r.days} días.`); onDone(r.zone, r.subZone);
  }); };
  const clear = () => { if (!window.confirm(`¿Quitar las guardias de ${placeLabel(zone, place)} del ${formatOperationalDate(from)} al ${formatOperationalDate(to)}? Queda registro en el historial.`)) return; void op.run(async () => {
    const r = await opCall<{ removed: number }>('/api/operations/guard', { action: 'clearDays', zone, subZone: place.trim() || undefined, from, to });
    op.setSuccess(`Se quitaron ${r.removed} días.`); onDone(zone, place.trim());
  }); };
  return <form className={s.program} onSubmit={submit}>
    <div className={s.dialogHead}><h3><CalendarDays size={18}/> Programar guardias · {zone}</h3><button type="button" aria-label="Cerrar" onClick={onClose}><X size={16}/></button></div>
    <Feedback {...op}/>
    <div className={s.modes} role="group" aria-label="Tipo de programación">
      <button type="button" aria-pressed={!rotation} onClick={() => { setRotation(false); setTo(rotationEnd(from, weekday)); }}>Una cuadrilla</button>
      <button type="button" aria-pressed={rotation} onClick={() => { setRotation(true); setTo(monthEnd > from ? monthEnd : rotationEnd(from, weekday)); if (list.length < 2) setList([...list, crews[1] ? { ...crews[1] } : { crew: '', technicians: [] }]); }}>Rotación de varias cuadrillas</button>
    </div>
    <div className={s.row}>
      <label>Subzona<input list="guard-day-subzones" maxLength={100} value={place} placeholder="Toda la zona" onChange={e => setPlace(e.target.value)}/><datalist id="guard-day-subzones">{(['NON', 'NOA'].includes(zone) ? northSubZones : []).map(n => <option key={n} value={n}/>)}</datalist></label>
      <label>Cambio de guardia<select value={weekday} onChange={e => { const w = Number(e.target.value); setWeekday(w); if (!rotation) setTo(rotationEnd(from, w)); }}>{weekdayLabels.map((l, i) => <option key={l} value={i}>{l}{i === rotationWeekday(zone) ? ' (habitual)' : ''}</option>)}</select></label>
      <label>Desde (08:00)<input type="date" required value={from} onChange={e => e.target.value && changeFrom(e.target.value)}/></label>
      <label>Hasta (incluido)<input type="date" required min={from} value={to} onChange={e => e.target.value && setTo(e.target.value)}/></label>
    </div>
    {chosen.map((c, i) => <CrewEditor key={i} index={i} value={c} crews={crews} technicians={technicians} onChange={next => setList(list.map((v, j) => j === i ? next : v))} onRemove={rotation && chosen.length > 2 ? () => setList(list.filter((_, j) => j !== i)) : undefined}/>)}
    {rotation && list.length < 8 && <button type="button" onClick={() => setList([...list, { crew: '', technicians: [] }])}><Plus size={15}/> Agregar cuadrilla a la rotación</button>}
    {valid && <ul className={s.preview} aria-label="Vista previa">{blocks.map(b => <li key={b.from} style={crewColors(b.crew.technicians)}><i/>{formatOperationalDate(b.from)} → {formatOperationalDate(b.to)} · <strong>{crewLabel(b.crew)}</strong> ({daysBetween(b.from, b.to).length} días)</li>)}</ul>}
    {overwritten > 0 && <p className={s.warn}>{overwritten} días de este rango ya tienen guardia cargada: se reemplazan (queda historial).</p>}
    <div className={s.row}><button className={o.primary} disabled={op.busy || !valid}>{op.busy ? 'Guardando…' : `Guardar ${plan.length} días`}</button><button type="button" disabled={op.busy || from > to} onClick={clear}><Trash2 size={15}/> Quitar guardias del rango</button></div>
  </form>;
}

const historyText: Record<string, string> = { GUARD_DAY_PROGRAMMED: 'Programó', GUARD_DAY_SET: 'Cambió el día', GUARD_DAY_CLEARED: 'Quitó la guardia' };
function DayDialog({ day, zone, subZone, entry, holiday, group, editable, crews, technicians, onClose, onSaved }: { day: string; zone: string; subZone: string; entry?: PlaceDay; holiday?: string; group: string; editable: boolean; crews: GuardCrewChoice[]; technicians: string[]; onClose: () => void; onSaved: () => void }) {
  const op = useOperation();
  const [value, setValue] = useState<GuardCrewChoice>(() => entry ? { crew: entry.crew, technicians: entry.technicians } : { crew: '', technicians: [] });
  const [relief, setRelief] = useState(entry?.relief ?? false), [note, setNote] = useState(entry?.note ?? '');
  const [history, setHistory] = useState<GuardDayHistory[] | null>(null);
  useEffect(() => {
    let alive = true;
    const p = new URLSearchParams({ history: '1', zone, subZone, day });
    opCall<GuardDayHistory[]>('/api/operations/guard?' + p.toString()).then(h => { if (alive) setHistory(h); }).catch(() => { if (alive) setHistory([]); });
    return () => { alive = false; };
  }, [zone, subZone, day]);
  const changed = !entry || crewKey(entry) !== crewKey(value);
  const save = (e: FormEvent) => { e.preventDefault(); void op.run(async () => {
    const replaced = relief && entry && changed ? (entry.relief ? entry.replaced : entry.technicians) : undefined;
    await opCall('/api/operations/guard', { action: 'setDay', zone, subZone: subZone || undefined, day, crew: value.crew.trim(), technicians: value.technicians, relief, ...(replaced?.length ? { replaced } : {}), note: note.trim(), ...(entry?.row ? { version: entry.row.version } : {}) });
    onSaved();
  }); };
  const clear = () => { if (window.confirm('¿Quitar la guardia de este día? Queda registro en el historial.')) void op.run(async () => { await opCall('/api/operations/guard', { action: 'clearDays', zone, subZone: subZone || undefined, from: day, to: day }); onSaved(); }); };
  return <div className={o.overlay} role="dialog" aria-modal="true" aria-labelledby="guard-day-title" onClick={onClose}><div className={`${o.dialog} ${o.app}`} onClick={e => e.stopPropagation()}>
    <div className={s.dialogHead}><div><h2 id="guard-day-title">{weekdayLabels[new Date(day + 'T00:00:00Z').getUTCDay()]} {formatOperationalDate(day)}</h2>
      <p className={o.note}>{placeLabel(zone, subZone)} · {group === 'FERIADO' ? 'Feriado' + (holiday ? ': ' + holiday : '') : group === 'FINDE' ? 'Fin de semana' : 'Día hábil'} · de 08:00 a 08:00 del día siguiente</p></div>
      <button type="button" aria-label="Cerrar" onClick={onClose}><X size={16}/></button></div>
    {entry ? <p><strong style={crewColors(entry.technicians)} className={s.crew}>{crewLabel(entry)}</strong> {entry.technicians.join(', ')}{entry.relief && entry.replaced.length > 0 && <small>Relevo: cubrió a {entry.replaced.join(', ')}</small>}{entry.note && <small>Nota: {entry.note}</small>}{entry.source === 'CUADRILLA' && <small>Cargada como cuadrilla por período (sistema anterior).</small>}{entry.row?.updatedBy && <small>Último cambio: {entry.row.updatedBy} · {formatOperationalDateTime(entry.row.updatedAt)}</small>}</p> : <p className={o.note}>Sin guardia cargada para este día.</p>}
    <Feedback {...op}/>
    {editable && <form onSubmit={save} style={{ display: 'grid', gap: 12 }}>
      {crews.length > 0 && <div><p className={o.note} style={{ margin: '0 0 6px' }}>Elegí la cuadrilla de guardia:</p><div className={s.chips}>{crews.map((c, i) => <button key={i} type="button" style={crewColors(c.technicians)} aria-pressed={crewKey(c) === crewKey(value)} onClick={() => setValue({ ...c })}>{crewLabel(c)}</button>)}</div></div>}
      <div className={s.row}><label>Nombre de la cuadrilla (opcional)<input maxLength={100} value={value.crew} onChange={e => setValue({ ...value, crew: e.target.value })}/></label></div>
      <div className={s.row}><TechnicianPicker value={value.technicians} technicians={technicians} onChange={names => setValue({ ...value, technicians: names })}/></div>
      <label className={s.check}><input type="checkbox" checked={relief} onChange={e => setRelief(e.target.checked)}/> Es un relevo: estos técnicos cubrieron en lugar de la cuadrilla programada</label>
      <label>Nota{relief ? ' (motivo del relevo)' : ' (opcional)'}<textarea maxLength={500} required={relief} value={note} onChange={e => setNote(e.target.value)} placeholder="Ej.: no pudo hacerla por licencia, cubrió la otra cuadrilla"/></label>
      <div className={s.row}><button className={o.primary} disabled={op.busy || !value.technicians.length}>{op.busy ? 'Guardando…' : 'Guardar día'}</button>{entry?.source === 'CALENDARIO' && <button type="button" disabled={op.busy} onClick={clear}><Trash2 size={15}/> Quitar guardia del día</button>}</div>
    </form>}
    <h3 style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '18px 0 8px' }}><History size={16}/> Historial de cambios</h3>
    {history === null ? <p className={o.note}>Cargando…</p> : !history.length ? <p className={o.note}>Sin cambios registrados.</p> : <ul className={s.history}>{history.map((h, i) => <li key={i}><strong>{formatOperationalDateTime(h.at)}</strong> · {h.by || 'Usuario'} · {historyText[h.action] ?? h.action}{h.before ? ': ' + crewLabel(h.before) : ''}{h.after ? ' → ' + crewLabel(h.after) : ''}{h.relief ? ' (relevo)' : ''}{h.note ? ' · ' + h.note : ''}</li>)}</ul>}
  </div></div>;
}
