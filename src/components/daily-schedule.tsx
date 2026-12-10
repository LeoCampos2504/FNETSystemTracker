"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { VisitShift, VisitStatus } from '@/contracts/operations';
import { argentinaToday, dayLabel, groupBoard, planStatusLabels, projectionText, rescheduleLabels, shiftDay, shortDay, summarize, visitTypeLabels, weekOf, type PlannedVisit, type PlanningReport, type PlanningZone, type RescheduleItem, type SiteLookup } from '@/lib/visit-planning';
import { opCall } from './operations-common';
import s from './cronograma.module.css';

const API = '/api/operations/planning';
const ZONE_KEY = 'fnet-cronograma-zona';
const REASONS = ['Salió correctivo', 'Sin acceso al sitio', 'Clima', 'Falta de material', 'No alcanzó el tiempo', 'Vehículo / logística'];
const qs = (params: Record<string, string>) => API + '?' + new URLSearchParams(params).toString();
const dmy = (day: string) => day.split('-').reverse().join('/');
const splitNames = (v: string) => v.split(/[,;/\n]/).map(t => t.trim()).filter(Boolean);
type Tab = 'planilla' | 'bandeja' | 'reportes';

/** Cronograma de coordinadores: the planning sheet of the day, the "Por reprogramar" tray and the reports. */
export function DailySchedule() {
  const [day, setDay] = useState(() => argentinaToday());
  const [zone, setZoneState] = useState('');
  const [tab, setTab] = useState<Tab>('planilla');
  const [zones, setZones] = useState<PlanningZone[]>([]);
  const [items, setItems] = useState<PlannedVisit[] | null>(null);
  const [tray, setTray] = useState<{ pending: RescheduleItem[]; resolved: RescheduleItem[] } | null>(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0), [projection, setProjection] = useState<string | null>(null);
  const refresh = () => setRevision(v => v + 1);
  const setZone = (z: string) => { setZoneState(z); try { localStorage.setItem(ZONE_KEY, z); } catch { /* private mode */ } };

  useEffect(() => {
    let active = true;
    try { const saved = localStorage.getItem(ZONE_KEY); if (saved) setTimeout(() => { if (active) setZoneState(saved); }, 0); } catch { /* private mode */ }
    opCall<{ zones: PlanningZone[] }>(API).then(r => { if (active) setZones(r.zones); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  // Only the day and zone on screen are asked for; nothing is polled.
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      opCall<{ items: PlannedVisit[] }>(qs({ kind: 'day', day, zone })).then(r => { if (active) { setItems(r.items); setError(''); } }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    }, 0);
    return () => { active = false; clearTimeout(timer); };
  }, [day, zone, revision]);
  useEffect(() => {
    let active = true;
    opCall<{ pending: RescheduleItem[]; resolved: RescheduleItem[] }>(qs({ kind: 'tray', zone })).then(r => { if (active) setTray(r); }).catch(() => { if (active) setTray(null); });
    return () => { active = false; };
  }, [zone, revision]);

  async function act(body: object, success?: string) {
    setError(''); setNotice('');
    try { await opCall(API, body); if (success) setNotice(success); refresh(); return true; } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar.'); return false; }
  }
  const today = argentinaToday();
  const summary = summarize(items ?? []);
  const closeDay = () => {
    const projects = [...new Set((items ?? []).filter(v => !v.closed).map(v => v.project))];
    if (!projects.length || !window.confirm('¿Cerrar la jornada de las zonas visibles? El resultado queda guardado y no podrá editarse.')) return;
    void opCall('/api/operations', { action: 'close', day, projects }).then(() => { setNotice('Jornada cerrada y guardada en el historial.'); refresh(); }).catch(e => setError(e.message));
  };

  return <section className={s.page}>
    <header className={s.head}>
      <div><div className={s.kicker}>Operación diaria</div><h1>Cronograma de coordinadores</h1><p className={s.sub}>Escribí el código del sitio y la app completa nombre, zona, subzona, formulario de Sytex y técnicos.</p></div>
      <div className={s.dayNav}>
        <span className={s.dayName}>{dayLabel(day)}</span>
        <button aria-label="Día anterior" onClick={() => setDay(shiftDay(day, -1))}>◀</button>
        <input type="date" aria-label="Día de trabajo" value={day} onChange={e => { if (e.target.value) setDay(e.target.value); }} />
        <button aria-label="Día siguiente" onClick={() => setDay(shiftDay(day, 1))}>▶</button>
        <button disabled={day === today} onClick={() => setDay(today)}>Hoy</button>
        <button disabled={day === shiftDay(today, 1)} onClick={() => setDay(shiftDay(today, 1))}>Mañana</button>
      </div>
    </header>
    <div className={s.zones} role="group" aria-label="Zona">
      <button aria-pressed={!zone} onClick={() => setZone('')}>Todas las zonas</button>
      {zones.map(z => <button key={z.zone} aria-pressed={zone === z.zone} onClick={() => setZone(z.zone)}>{z.zone}</button>)}
    </div>
    <nav className={s.tabs}>
      <button aria-pressed={tab === 'planilla'} onClick={() => setTab('planilla')}>Planilla del día</button>
      <button aria-pressed={tab === 'bandeja'} onClick={() => setTab('bandeja')}>Por reprogramar {!!tray?.pending.length && <span className={s.count}>{tray.pending.length}</span>}</button>
      <button aria-pressed={tab === 'reportes'} onClick={() => setTab('reportes')}>Reportes</button>
    </nav>
    {error && <p className={s.error} role="alert">{error}</p>}
    {notice && <p className={s.success} role="status">{notice}</p>}

    {tab === 'planilla' && <>
      <EntryBar day={day} zone={zone} zones={zones} items={items ?? []} onSaved={msg => { setNotice(msg); setError(''); refresh(); }} onError={setError} />
      <div className={s.stats}>
        <div className={s.stat}><span>Sitios del día</span><strong>{summary.planned + summary.added}</strong></div>
        <div className={s.stat}><span>Planificados</span><strong>{summary.planned}</strong></div>
        <div className={s.stat + ' ' + s.added}><span>Agregados en el día</span><strong>{summary.added}</strong></div>
        <div className={s.stat + ' ' + s.good}><span>Realizados</span><strong>{summary.done}</strong></div>
        <div className={s.stat + ' ' + s.bad}><span>No realizados</span><strong>{summary.notDone}</strong></div>
        <div className={s.stat}><span>Sin resultado</span><strong>{summary.open}</strong></div>
      </div>
      <div className={s.actions}>
        <button className={s.primary} disabled={!items?.length} onClick={() => setProjection(projectionText(day, items ?? []))}>Copiar proyección</button>
        <a className={s.button} href={`${API}/export?${new URLSearchParams({ period: 'day', day, zone })}`}>Excel del día</a>
        <span className={s.spacer} />
        <button className={s.ghost} onClick={refresh}>Actualizar</button>
        <button disabled={!items?.some(v => !v.closed) || day > today} onClick={closeDay}>Cerrar jornada</button>
      </div>
      {loading && !items ? <p role="status" className={s.muted}>Consultando la jornada…</p> : items && (items.length ? groupBoard(items).map(g => <ZoneBoard key={g.zone} group={g} day={day} act={act} onCopy={() => setProjection(projectionText(day, items.filter(v => v.zone === g.zone)))} />)
        : <div className={s.empty}>Todavía no hay sitios para {dayLabel(day)}{zone ? ' en ' + zone : ''}. Escribí el primer código de sitio arriba.</div>)}
    </>}
    {tab === 'bandeja' && <Tray tray={tray} act={act} today={today} />}
    {tab === 'reportes' && <Reports day={day} zone={zone} zones={zones} />}
    {projection !== null && <ProjectionDialog text={projection} onClose={() => setProjection(null)} />}
  </section>;
}

/** The spreadsheet-like row: site code first, Enter adds it and keeps zone, sub-zone, type and crew for the next one. */
function EntryBar({ day, zone, zones, items, onSaved, onError }: { day: string; zone: string; zones: PlanningZone[]; items: PlannedVisit[]; onSaved: (msg: string) => void; onError: (msg: string) => void }) {
  const [entryZone, setEntryZone] = useState(zone), [subZone, setSubZone] = useState(''), [site, setSite] = useState(''), [type, setType] = useState('PREVENTIVO');
  const [technicians, setTechnicians] = useState(''), [shift, setShift] = useState<VisitShift>('LABORAL'), [added, setAdded] = useState(false);
  const [lookup, setLookup] = useState<{ code: string; data: SiteLookup } | null>(null), [form, setForm] = useState<string | null>(null), [linkTray, setLinkTray] = useState(true), [busy, setBusy] = useState(false);
  const siteRef = useRef<HTMLInputElement>(null), seq = useRef(0);
  const [zoneSeen, setZoneSeen] = useState(zone);
  if (zone !== zoneSeen) { setZoneSeen(zone); if (zone) setEntryZone(zone); }
  const code = site.trim().toUpperCase();
  const shown = lookup && lookup.code === code ? lookup.data : null;
  const candidates = useMemo(() => shown?.forms ?? [], [shown]);
  const subZones = zones.find(z => z.zone === entryZone)?.subZones ?? [];
  const knownTechs = useMemo(() => [...new Set(items.flatMap(v => v.technicians))].sort(), [items]);

  const fetchSite = (value: string) => opCall<SiteLookup>(qs({ kind: 'site', site: value, day }));
  const apply = (value: string, data: SiteLookup, keepType = false) => {
    setLookup({ code: value, data });
    if (data.zone) setEntryZone(data.zone);
    if (data.subZone) setSubZone(data.subZone);
    const match = data.forms.find(f => f.type === type) ?? (keepType ? undefined : data.forms[0]);
    setForm(match?.code ?? null);
    if (match && !keepType) setType(match.type);
    setLinkTray(true);
  };
  useEffect(() => {
    if (code.length < 3) return;
    const mine = ++seq.current;
    const timer = setTimeout(() => { fetchSite(code).then(d => { if (seq.current === mine) apply(code, d); }).catch(() => undefined); }, 300);
    return () => clearTimeout(timer);
  }, [code, day]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy || code.length < 2) return;
    if (!entryZone) { onError('Elegí la zona del sitio.'); return; }
    setBusy(true);
    try {
      // Enter can arrive before the site lookup: ask for it once more so the form and name are not lost.
      let data = shown, chosen = form;
      if (!data && code.length >= 3) { data = await fetchSite(code); const m = data.forms.find(f => f.type === type) ?? data.forms[0]; chosen = m?.code ?? null; }
      const f = data?.forms.find(x => x.code === chosen) ?? null;
      const crew = splitNames(technicians);
      const z = f?.zone || data?.zone || entryZone;
      await opCall(API, { action: 'plan', requestKey: crypto.randomUUID(), day, zone: z, subZone: (subZone || f?.subZone || data?.subZone || '').trim(), siteCode: data?.siteCode || code, siteName: data?.siteName ?? '',
        taskType: f?.type ?? type, taskCode: f?.code ?? '', project: f?.project ?? '', technicians: crew.length ? crew : f?.technicians ?? [], shift, addedDuringDay: added,
        rescheduleId: linkTray ? data?.pendingReschedules.find(r => r.zone === z)?.id ?? data?.pendingReschedules[0]?.id ?? null : null });
      onSaved(`${data?.siteCode || code} agregado a ${dayLabel(day)}.`);
      setSite(''); setLookup(null); setForm(null);
    } catch (err) { onError(err instanceof Error ? err.message : 'No se pudo guardar.'); }
    finally { setBusy(false); siteRef.current?.focus(); }
  }
  const onSiteKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { setSite(''); setLookup(null); setForm(null); }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && candidates.length) {
      e.preventDefault();
      const list = [null, ...candidates.map(c => c.code)], i = list.indexOf(form), next = list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length];
      setForm(next); const f = candidates.find(c => c.code === next); if (f) setType(f.type);
    }
  };
  const chooseType = (t: string) => { setType(t); if (t === 'CORRECTIVO' && day <= argentinaToday()) setAdded(true); const f = candidates.find(c => c.type === t); setForm(f?.code ?? null); };

  return <form className={s.entry} onSubmit={submit} aria-label="Agregar sitio a la planilla">
    <div className={s.entryGrid}>
      <label>Zona<select value={entryZone} onChange={e => { setEntryZone(e.target.value); setSubZone(''); }} required><option value="">Elegí…</option>{zones.map(z => <option key={z.zone} value={z.zone}>{z.zone}</option>)}</select></label>
      <label>Subzona<input list="cronograma-subzonas" value={subZone} onChange={e => setSubZone(e.target.value)} maxLength={100} placeholder="Ej.: Metán" /><datalist id="cronograma-subzonas">{subZones.map(z => <option key={z} value={z} />)}</datalist></label>
      <label className={s.siteInput}>Código de sitio<input ref={siteRef} autoFocus value={site} onChange={e => setSite(e.target.value)} onKeyDown={onSiteKey} maxLength={40} placeholder="ST00213" autoComplete="off" spellCheck={false} /></label>
      <label>Tipo<div className={s.segmented} role="group" aria-label="Tipo de visita">
        <button type="button" aria-pressed={type === 'PREVENTIVO'} onClick={() => chooseType('PREVENTIVO')}>Preventivo</button>
        <button type="button" className={s.corrective} aria-pressed={type === 'CORRECTIVO'} onClick={() => chooseType('CORRECTIVO')}>Correctivo</button>
        <button type="button" aria-pressed={type === 'OTRO'} onClick={() => chooseType('OTRO')}>Otro</button>
      </div></label>
      <label>Técnicos (cuadrilla)<input list="cronograma-tecnicos" value={technicians} onChange={e => setTechnicians(e.target.value)} placeholder={shown?.forms.find(f => f.code === form)?.technicians.join(', ') || 'Nombre, otro nombre'} /><datalist id="cronograma-tecnicos">{knownTechs.map(t => <option key={t} value={t} />)}</datalist></label>
      <button className={s.primary} disabled={busy || code.length < 2}>{busy ? 'Guardando…' : 'Agregar ↵'}</button>
    </div>
    <div className={s.entryOptions}>
      <label><input type="checkbox" checked={added} onChange={e => setAdded(e.target.checked)} /> Surgió en el día (correctivo / imprevisto)</label>
      <label>Horario <select value={shift} onChange={e => setShift(e.target.value as VisitShift)}><option value="LABORAL">Laboral</option><option value="FUERA_DE_HORARIO">Fuera de horario</option></select></label>
      <span className={s.keys}><kbd>Enter</kbd> agrega · <kbd>↑</kbd><kbd>↓</kbd> formulario · <kbd>Esc</kbd> limpia</span>
    </div>
    {shown && <div className={s.preview}>
      <div className={s.previewHead}><strong>{shown.siteCode}{shown.siteName && ' · ' + shown.siteName}</strong><span className={s.muted}>{[shown.zone, shown.subZone].filter(Boolean).join(' · ') || 'Zona no informada en Sytex'}</span></div>
      {shown.forms.length ? <div className={s.forms}>
        <button type="button" aria-pressed={form === null} onClick={() => setForm(null)}>Sin formulario<small>imprevisto o sin tarea en Sytex</small></button>
        {shown.forms.map(f => <button type="button" key={f.code} aria-pressed={form === f.code} onClick={() => { setForm(f.code); setType(f.type); }}>{f.code} · {visitTypeLabels[f.type] ?? f.type}<small>{[f.description, f.planDate && 'plan ' + dmy(f.planDate), f.technicians.join(' / ')].filter(Boolean).join(' · ')}</small></button>)}
      </div> : <p className={s.muted}>No hay formularios abiertos de este sitio en Sytex. Se agrega igual, sin formulario.</p>}
      {shown.pendingReschedules.length > 0 && <div className={s.alert}><label><input type="checkbox" checked={linkTray} onChange={e => setLinkTray(e.target.checked)} /> Está en «Por reprogramar»: no realizado el {dmy(shown.pendingReschedules[0].originalDay)} ({shown.pendingReschedules[0].reason}). Al agregarlo sale de la bandeja.</label></div>}
      {items.some(v => v.siteCode === shown.siteCode) && <div className={s.alert}>Este sitio ya está en la planilla de este día.</div>}
      {shown.previous.length > 0 && <p className={s.muted}>Últimas visitas: {shown.previous.slice(0, 3).map(p => `${dmy(p.day)} ${planStatusLabels[p.status].toLowerCase()}${p.outcome ? ' (' + p.outcome.slice(0, 60) + ')' : ''}`).join(' · ')}</p>}
    </div>}
  </form>;
}

type Act = (body: object, success?: string) => Promise<boolean>;
function ZoneBoard({ group, day, act, onCopy }: { group: ReturnType<typeof groupBoard>[number]; day: string; act: Act; onCopy: () => void }) {
  const t = group.summary;
  return <article className={s.zoneCard}>
    <header className={s.zoneHead}>
      <h2>{group.zone}</h2>
      <div className={s.zoneTotals}>
        <span className={s.pill}>{t.planned + t.added} sitios</span>
        {t.added > 0 && <span className={s.pill + ' ' + s.added}>+{t.added} en el día</span>}
        <span className={s.pill + ' ' + s.done}>✓ {t.done}</span>
        {t.notDone > 0 && <span className={s.pill + ' ' + s.notDone}>✕ {t.notDone}</span>}
        {t.open > 0 && <span className={s.pill + ' ' + s.open}>{t.open} sin resultado</span>}
        <button className={s.ghost} onClick={onCopy}>Proyección de {group.zone}</button>
      </div>
    </header>
    {group.subZones.map(sub => <div className={s.subZone} key={sub.subZone}>
      <h3>{sub.subZone || 'Sin subzona'}</h3>
      {sub.crews.map(crew => <div className={s.crew} key={crew.technicians.join('|') || 'sin'}>
        <div className={s.crewName}>{crew.technicians.length ? crew.technicians.join(' / ') : 'Cuadrilla sin asignar'}</div>
        <div className={s.rows}>{crew.visits.map(v => <VisitRow key={v.id} visit={v} day={day} act={act} />)}</div>
      </div>)}
    </div>)}
  </article>;
}

function VisitRow({ visit: v, day, act }: { visit: PlannedVisit; day: string; act: Act }) {
  const [panel, setPanel] = useState<'notDone' | 'edit' | 'pending' | null>(null);
  const [reason, setReason] = useState(''), [outcome, setOutcome] = useState(v.outcome), [techs, setTechs] = useState(v.technicians.join(', ')), [sub, setSub] = useState(v.subZone), [status, setStatus] = useState<VisitStatus>(v.status === 'CANCELADO' ? 'PLANIFICADO' : v.status);
  const set = (next: VisitStatus, text = v.outcome) => act({ action: 'update', id: v.id, version: v.version, status: next, outcome: text });
  const waiting = v.reschedule?.status === 'PENDIENTE';
  return <div className={s.row + ' ' + (s['s_' + v.status] ?? '')}>
    <div className={s.rowMain}>
      <div className={s.rowTitle}><strong>{v.siteCode}</strong><span>{v.siteName}</span></div>
      <div className={s.rowMeta}>
        <span className={s.type + ' ' + (s[v.taskType] ?? '')}>{visitTypeLabels[v.taskType] ?? v.taskType}</span>
        {v.taskCode && (v.formLink ? <a href={v.formLink} target="_blank" rel="noopener noreferrer">{v.taskCode} ↗</a> : <span>{v.taskCode}</span>)}
        {v.addedDuringDay && <span className={s.pill + ' ' + s.added}>Agregado en el día</span>}
        {v.rescheduledFrom && <span className={s.pill + ' ' + s.waiting} title={v.rescheduledFrom.reason}>Reprogramado del {shortDay(v.rescheduledFrom.originalDay)}</span>}
        {v.shift === 'FUERA_DE_HORARIO' && <span className={s.pill}>Fuera de horario</span>}
        {v.auto && <span className={s.pill + ' ' + s.auto} title={'Lo cambió la app según el formulario de Sytex' + (v.auto.formStatus ? ' (' + v.auto.formStatus + ')' : '') + '. Podés deshacerlo o cambiarlo.'}>Automático (Sytex)</span>}
        <span className={s.pill + ' ' + (v.status === 'CANCELADO' ? s.notDone : ['REALIZADO', 'CON_PENDIENTES'].includes(v.status) ? s.done : s.open)}>{planStatusLabels[v.status]}</span>
        {v.reschedule && <span className={s.pill + ' ' + s.waiting}>{v.reschedule.status === 'REPROGRAMADO' && v.reschedule.newDay ? 'Reprogramado al ' + shortDay(v.reschedule.newDay) : rescheduleLabels[v.reschedule.status]}</span>}
      </div>
      {v.outcome && <p className={s.outcome}>{v.status === 'CANCELADO' ? 'Motivo: ' : ''}{v.outcome}</p>}
    </div>
    {v.closed ? <span className={s.muted}>Jornada cerrada</span> : <div className={s.rowActions}>
      {v.status !== 'REALIZADO' && v.status !== 'CANCELADO' && <button className={s.okButton} onClick={() => set('REALIZADO')}>✓ Realizado</button>}
      {v.status !== 'CON_PENDIENTES' && v.status !== 'CANCELADO' && <button className={s.warnButton} onClick={() => setPanel(panel === 'pending' ? null : 'pending')}>Con pendientes</button>}
      {v.status !== 'CANCELADO' && !['REALIZADO', 'CON_PENDIENTES'].includes(v.status) && <button className={s.danger} onClick={() => setPanel(panel === 'notDone' ? null : 'notDone')}>No realizado</button>}
      {v.status === 'CANCELADO' && waiting && <button onClick={() => set('PLANIFICADO', '')}>Deshacer</button>}
      {['REALIZADO', 'CON_PENDIENTES'].includes(v.status) && <button className={s.ghost} onClick={() => set('PLANIFICADO', v.outcome)}>Deshacer</button>}
      {v.status !== 'CANCELADO' && <button className={s.ghost} onClick={() => setPanel(panel === 'edit' ? null : 'edit')}>Editar</button>}
    </div>}
    {panel === 'notDone' && <div className={s.inline}>
      <strong>¿Por qué no se hizo? El sitio pasa a «Por reprogramar».</strong>
      <div className={s.chips}>{REASONS.map(r => <button key={r} type="button" onClick={() => setReason(r + (r === 'Salió correctivo' ? ' ' : ''))}>{r}</button>)}</div>
      <input autoFocus value={reason} onChange={e => setReason(e.target.value)} maxLength={1000} placeholder="Ej.: Salió correctivo FO-26-123456" onKeyDown={e => { if (e.key === 'Enter' && reason.trim().length >= 3) { e.preventDefault(); void act({ action: 'notDone', id: v.id, version: v.version, reason }, `${v.siteCode} pasó a «Por reprogramar».`); } }} />
      <div className={s.inlineActions}><button className={s.danger} disabled={reason.trim().length < 3} onClick={() => act({ action: 'notDone', id: v.id, version: v.version, reason }, `${v.siteCode} pasó a «Por reprogramar».`)}>Marcar no realizado</button><button className={s.ghost} onClick={() => setPanel(null)}>Cancelar</button></div>
    </div>}
    {panel === 'pending' && <div className={s.inline}>
      <strong>¿Qué quedó pendiente?</strong>
      <textarea autoFocus value={outcome} onChange={e => setOutcome(e.target.value)} maxLength={4000} placeholder="Ej.: falta cambiar filtro, volver con repuesto" />
      <div className={s.inlineActions}><button className={s.warnButton} onClick={() => set('CON_PENDIENTES', outcome)}>Guardar con pendientes</button><button className={s.ghost} onClick={() => setPanel(null)}>Cancelar</button></div>
    </div>}
    {panel === 'edit' && <div className={s.inline}>
      <div className={s.inlineGrid}>
        <label>Técnicos<input value={techs} onChange={e => setTechs(e.target.value)} placeholder="Nombre, otro nombre" /></label>
        <label>Subzona<input value={sub} onChange={e => setSub(e.target.value)} maxLength={100} /></label>
        <label>Estado<select value={status} onChange={e => setStatus(e.target.value as VisitStatus)}>{(['PLANIFICADO', 'EN_CURSO', 'REALIZADO', 'CON_PENDIENTES'] as VisitStatus[]).map(k => <option key={k} value={k}>{planStatusLabels[k]}</option>)}</select></label>
      </div>
      <label>Resultado / observaciones<textarea value={outcome} onChange={e => setOutcome(e.target.value)} maxLength={4000} /></label>
      <div className={s.inlineActions}>
        <button className={s.primary} onClick={() => act({ action: 'update', id: v.id, version: v.version, status, outcome, technicians: splitNames(techs), subZone: sub })}>Guardar</button>
        {v.status === 'PLANIFICADO' && <button className={s.danger} onClick={() => { if (window.confirm(`¿Quitar ${v.siteCode} de la planilla del ${dmy(day)}?`)) void act({ action: 'remove', id: v.id, version: v.version }, `${v.siteCode} se quitó de la planilla.`); }}>Quitar de la planilla</button>}
        <button className={s.ghost} onClick={() => setPanel(null)}>Cancelar</button>
      </div>
    </div>}
  </div>;
}

function Tray({ tray, act, today }: { tray: { pending: RescheduleItem[]; resolved: RescheduleItem[] } | null; act: Act; today: string }) {
  if (!tray) return <p className={s.muted} role="status">Consultando la bandeja…</p>;
  const zones = [...new Set(tray.pending.map(r => r.zone))].sort((a, b) => a.localeCompare(b, 'es'));
  return <>
    {!tray.pending.length && <div className={s.empty}>No hay sitios por reprogramar. Cuando un sitio planificado no se visita, marcalo «No realizado» con el motivo y aparece acá.</div>}
    {zones.map(z => <article className={s.zoneCard} key={z}>
      <header className={s.zoneHead}><h2>{z}</h2><span className={s.pill + ' ' + s.waiting}>{tray.pending.filter(r => r.zone === z).length} por reprogramar</span></header>
      <div className={s.subZone}>{tray.pending.filter(r => r.zone === z).map(r => <TrayItem key={r.id} item={r} act={act} today={today} />)}</div>
    </article>)}
    {tray.resolved.length > 0 && <details className={s.history}><summary>Historial de los últimos 30 días ({tray.resolved.length})</summary>
      <div className={s.table}><table><thead><tr><th>Sitio</th><th>Zona</th><th>No realizado</th><th>Motivo</th><th>Resultado</th><th>Por</th></tr></thead><tbody>
        {tray.resolved.map(r => <tr key={r.id}><td><strong>{r.siteCode}</strong> {r.siteName}</td><td>{r.zone}{r.subZone && ' · ' + r.subZone}</td><td>{dmy(r.originalDay)}</td><td>{r.reason}</td><td>{r.status === 'REPROGRAMADO' && r.newDay ? 'Reprogramado al ' + dmy(r.newDay) : rescheduleLabels[r.status] + (r.note ? ': ' + r.note : '')}</td><td>{r.resolvedBy}</td></tr>)}
      </tbody></table></div></details>}
  </>;
}
function TrayItem({ item: r, act, today }: { item: RescheduleItem; act: Act; today: string }) {
  const [day, setDay] = useState(() => shiftDay(today, 1)), [discard, setDiscard] = useState(false), [note, setNote] = useState('');
  return <div className={s.trayItem}>
    <div className={s.rowMain}>
      <div className={s.rowTitle}><strong>{r.siteCode}</strong><span>{r.siteName}</span>{r.subZone && <span className={s.muted}>· {r.subZone}</span>}</div>
      <div className={s.rowMeta}>
        <span className={s.type + ' ' + (s[r.taskType] ?? '')}>{visitTypeLabels[r.taskType] ?? r.taskType}</span>
        {r.taskCode && (r.formLink ? <a href={r.formLink} target="_blank" rel="noopener noreferrer">{r.taskCode} ↗</a> : <span>{r.taskCode}</span>)}
        <span>No realizado el {dmy(r.originalDay)}</span>{r.auto && <span className={s.pill + ' ' + s.auto}>Automático (Sytex)</span>}{r.technicians.length > 0 && <span>· {r.technicians.join(' / ')}</span>}
      </div>
      <p className={s.outcome}>Motivo: {r.reason}</p>
    </div>
    <div className={s.trayControls}>
      <input type="date" aria-label={'Nuevo día para ' + r.siteCode} value={day} onChange={e => setDay(e.target.value)} />
      <button className={s.primary} disabled={!day} onClick={() => act({ action: 'reschedule', id: r.id, version: r.version, day, requestKey: crypto.randomUUID() }, `${r.siteCode} reprogramado para ${dayLabel(day)}.`)}>Reprogramar</button>
      <button className={s.ghost} onClick={() => setDiscard(!discard)}>Descartar</button>
    </div>
    {discard && <div className={s.inline}>
      <input autoFocus value={note} onChange={e => setNote(e.target.value)} maxLength={1000} placeholder="Motivo para sacarlo de la bandeja (ej.: lo hizo otra cuadrilla)" />
      <div className={s.inlineActions}><button className={s.danger} disabled={note.trim().length < 3} onClick={() => act({ action: 'discard', id: r.id, version: r.version, note }, `${r.siteCode} salió de la bandeja.`)}>Descartar</button></div>
    </div>}
  </div>;
}

function Reports({ day, zone, zones }: { day: string; zone: string; zones: PlanningZone[] }) {
  const [period, setPeriod] = useState<'day' | 'week'>('week'), [reportZone, setReportZone] = useState(zone), [report, setReport] = useState<PlanningReport | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const range = period === 'week' ? weekOf(day) : { from: day, to: day };
  const show = () => { setBusy(true); setError(''); opCall<PlanningReport>(qs({ kind: 'report', from: range.from, to: range.to, zone: reportZone })).then(setReport).catch(e => setError(e.message)).finally(() => setBusy(false)); };
  const pct = (done: number, total: number) => total ? Math.round(done / total * 100) + '%' : '—';
  return <>
    <div className={s.reportForm}>
      <label>Período<select value={period} onChange={e => { setPeriod(e.target.value as 'day' | 'week'); setReport(null); }}><option value="day">Día ({dmy(day)})</option><option value="week">Semana ({dmy(weekOf(day).from)} al {dmy(weekOf(day).to)})</option></select></label>
      <label>Operación<select value={reportZone} onChange={e => { setReportZone(e.target.value); setReport(null); }}><option value="">General (todas las zonas)</option>{zones.map(z => <option key={z.zone} value={z.zone}>{z.zone}</option>)}</select></label>
      <button disabled={busy} onClick={show}>{busy ? 'Consultando…' : 'Ver resumen'}</button>
      <a className={s.button + ' ' + s.primary} href={`${API}/export?${new URLSearchParams({ period, day, zone: reportZone })}`}>Descargar Excel</a>
    </div>
    <p className={s.muted}>El Excel incluye resumen, {period === 'week' ? 'detalle por día, ' : ''}todas las visitas, los no realizados con su motivo y reprogramación, y los correctivos agregados en el día. Elegí la zona arriba para un reporte por operación.</p>
    {error && <p className={s.error}>{error}</p>}
    {report && <div className={s.table}><table><thead><tr><th>Zona</th><th className={s.num}>Planificados</th><th className={s.num}>Agregados</th><th className={s.num}>Realizados</th><th className={s.num}>No realizados</th><th className={s.num}>Reprogramados</th><th className={s.num}>Por reprogramar</th><th className={s.num}>Sin resultado</th><th className={s.num}>Cumplimiento</th></tr></thead><tbody>
      {report.summary.map(r => <tr key={r.zone} className={r.zone === 'TOTAL' ? s.total : ''}><td>{r.zone === 'TOTAL' ? 'Total' : r.zone}</td><td className={s.num}>{r.planned}</td><td className={s.num}>{r.added}</td><td className={s.num}>{r.done}</td><td className={s.num}>{r.notDone}</td><td className={s.num}>{r.rescheduled}</td><td className={s.num}>{r.waiting}</td><td className={s.num}>{r.open}</td><td className={s.num}>{pct(r.done, r.planned + r.added)}</td></tr>)}
    </tbody></table></div>}
  </>;
}

function ProjectionDialog({ text, onClose }: { text: string; onClose: () => void }) {
  const [value, setValue] = useState(text), [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(value); setCopied(true); } catch { setCopied(false); } };
  return <div className={s.overlay} onClick={onClose}><section className={s.dialog} role="dialog" aria-modal="true" aria-label="Proyección del día" onClick={e => e.stopPropagation()}>
    <div className={s.head}><h2 style={{ margin: 0 }}>Proyección del día</h2><button className={s.ghost} onClick={onClose}>Cerrar ✕</button></div>
    <p className={s.muted}>Revisala y pegala en el mensaje para tu jefe. Podés editar el texto antes de copiar.</p>
    <textarea value={value} onChange={e => { setValue(e.target.value); setCopied(false); }} />
    <div className={s.actions}><button className={s.primary} onClick={copy}>{copied ? '✓ Copiada' : 'Copiar al portapapeles'}</button></div>
  </section></div>;
}
