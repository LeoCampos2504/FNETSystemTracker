'use client';

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { GuardOverview } from '@/contracts/operations';
import { addDays, guardDailyCoverage, guardStart, normalizeName } from '@/lib/guard-domain';
import { monthDays, shiftMonth } from '@/lib/mendel-calendar';
import { formatOperationalDate, operationalDateKey, operationalDateTimeToEpoch } from '@/lib/operational-timezone';
import { useGuardClock } from './use-guard-clock';
import s from './guard-coverage-calendar.module.css';

const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const monthFormat = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const hoursFormat = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });

export function GuardCoverageCalendar({ data, month, onMonthChange, loadError }: {
  data: GuardOverview | null;
  month: string;
  onMonthChange: (month: string) => void;
  loadError: boolean;
}) {
  const [technician, setTechnician] = useState('');
  const [selected, setSelected] = useState('');
  const now = useGuardClock();
  const today = operationalDateKey(new Date(now));
  const day = selected.startsWith(month + '-') ? selected : '';
  const activeData = data?.from.slice(0, 7) === month ? data : null;
  const names = useMemo(() => {
    const options = new Map<string, string>();
    for (const name of [...(data?.technicians ?? []), ...(data?.periods ?? []).map(period => period.technician), technician]) {
      const key = normalizeName(name);
      if (key && !options.has(key)) options.set(key, name);
    }
    return [...options].sort(([, a], [, b]) => a.localeCompare(b, 'es'));
  }, [data, technician]);
  const { coverage, elapsed, holidays } = useMemo(() => {
    const periods = (activeData?.periods ?? []).filter(period => !technician || normalizeName(period.technician) === normalizeName(technician));
    const elapsedPeriods = periods.flatMap(period => {
      const start = operationalDateTimeToEpoch(period.startAt ?? guardStart(period.from));
      const end = operationalDateTimeToEpoch(period.endAt ?? guardStart(period.to));
      return start < now && Number.isFinite(end) ? [{ ...period, endAt: new Date(Math.min(end, now)).toISOString() }] : [];
    });
    const coverage = new Map<string, ReturnType<typeof guardDailyCoverage>>();
    for (const row of guardDailyCoverage(periods, month)) {
      const rows = coverage.get(row.day) ?? [];
      rows.push(row);
      coverage.set(row.day, rows);
    }
    return {
      coverage,
      elapsed: new Map(guardDailyCoverage(elapsedPeriods, month).map(row => [row.day + '|' + normalizeName(row.technician), row.hours])),
      holidays: new Map(activeData?.holidays.map(holiday => [holiday.day, holiday.name])),
    };
  }, [activeData, month, now, technician]);
  const elapsedHours = (date: string, name: string) => elapsed.get(date + '|' + normalizeName(name)) ?? 0;
  const workedDays = new Set([...elapsed.keys()].map(key => key.slice(0, 10))).size;

  function changeMonth(value: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value === month) return;
    setSelected('');
    onMonthChange(value);
  }

  return <section className={s.calendar} aria-labelledby="guard-calendar-title">
    <div className={s.header}>
      <div>
        <h2 id="guard-calendar-title">Calendario de guardias</h2>
        <p>Elegí un técnico y tocá un día para ver su cobertura.</p>
      </div>
      <label className={s.field}>Técnico
        <select value={normalizeName(technician)} onChange={event => setTechnician(names.find(([key]) => key === event.target.value)?.[1] ?? '')}>
          <option value="">Todos los técnicos</option>
          {names.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
    </div>
    <div className={s.navigation}>
      <button type="button" aria-label="Mes anterior" onClick={() => changeMonth(shiftMonth(month, -1))}><ChevronLeft size={18}/></button>
      <strong>{monthFormat.format(new Date(month + '-15T12:00:00Z'))}</strong>
      <button type="button" aria-label="Mes siguiente" onClick={() => changeMonth(shiftMonth(month, 1))}><ChevronRight size={18}/></button>
      <button type="button" onClick={() => { changeMonth(today.slice(0, 7)); setSelected(today); }}>Ir a hoy</button>
    </div>
    <div className={s.legend}>
      <span><i className={s.worked}/>Con cobertura registrada</span>
      <span><i className={s.planned}/>Programada</span>
      <span aria-live="polite">{activeData ? `${workedDays} días con cobertura registrada` : loadError ? 'No se pudo cargar este mes' : 'Cargando el mes…'}</span>
    </div>
    <div className={s.grid}>
      {weekdays.map(label => <span className={s.weekday} key={label}>{label}</span>)}
      {monthDays(month).map((date, index) => {
        if (!date) return <span key={`empty-${index}`} aria-hidden="true"/>;
        const rows = coverage.get(date) ?? [];
        const worked = rows.some(row => elapsedHours(date, row.technician) > 0);
        const status = worked ? 'Con cobertura registrada' : rows.length ? 'Programada' : activeData ? 'Sin guardia' : 'Cobertura sin cargar';
        const holiday = holidays.get(date);
        return <button key={date} type="button" className={`${s.day} ${worked ? s.worked : rows.length ? s.planned : ''}`}
          aria-label={`${formatOperationalDate(date)}, ${status}${holiday ? `, feriado ${holiday}` : ''}`}
          aria-current={date === today ? 'date' : undefined} aria-pressed={date === day} onClick={() => setSelected(date)}>
          <strong>{Number(date.slice(8))}</strong>
          {rows.length > 0 && <span className={s.mark} aria-hidden="true">{worked ? '●' : '○'}</span>}
          {holiday && <small className={s.holiday}>Feriado</small>}
        </button>;
      })}
    </div>
    <p className={s.note}>Cada día de guardia va de las 08:00 a las 08:00 del día siguiente, hora Argentina.</p>
    {day && <div className={s.detail} aria-live="polite">
      <h3>{formatOperationalDate(day)}{holidays.get(day) ? ` · ${holidays.get(day)}` : ''}</h3>
      {!activeData ? <p>{loadError ? 'No se pudo cargar el detalle.' : 'Cargando el detalle…'}</p> : !coverage.has(day) ? <p>Sin guardia para esta selección.</p> : <ul>
        {coverage.get(day)?.map(row => {
          const hours = elapsedHours(day, row.technician);
          const finished = operationalDateTimeToEpoch(guardStart(addDays(day, 1))) <= now;
          return <li key={normalizeName(row.technician)}>
            <strong>{row.technician}</strong>
            <span>{hours === 0 ? `${hoursFormat.format(row.hours)} h programadas` :
              finished || hours >= row.hours ? `${hoursFormat.format(hours)} h de cobertura` :
              `${hoursFormat.format(hours)} h transcurridas de ${hoursFormat.format(row.hours)} h previstas`}</span>
          </li>;
        })}
      </ul>}
    </div>}
  </section>;
}
