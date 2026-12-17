'use client';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, RotateCcw, Send, Trash2 } from 'lucide-react';
import { sitePendingStatusLabels, type SitePendingAlert, type SitePendingList, type SitePendingRow } from '@/lib/site-pendings';
import s from './fuel-reports.module.css';

const day = (v: string) => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;

async function send(method: 'POST' | 'PATCH', body: unknown) {
  const response = await fetch('/api/cargas/pendientes', { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (response.status === 401) { window.location.href = '/'; return; }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.code === 'INPUT_INVALID' ? 'Revisá el sitio y que el pendiente tenga al menos unas palabras.' : data.code === 'TECHNICIAN_NOT_ENABLED' ? 'Tu cuenta todavía no tiene una zona asignada.' : 'No se pudo guardar. Probá de nuevo.');
  }
}

/** Warning for sites that have a new form while something was left pending there. */
export function PendingAlerts({ alerts, compact }: { alerts: SitePendingAlert[]; compact?: boolean }) {
  if (!alerts.length) return null;
  return <section className={s.notice} role="alert" style={{ display: 'block' }}>
    <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><AlertTriangle size={15} /> {alerts.length === 1 ? 'Un sitio con formulario nuevo tiene pendientes' : `${alerts.length} formularios nuevos son de sitios con pendientes`}</strong>
    <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
      {alerts.slice(0, compact ? 3 : 50).map(a => <li key={a.formCode + a.siteCode}>
        <b>{a.siteCode}{a.siteName ? ' · ' + a.siteName : ''}</b>: formulario {a.formCode}{a.planDate ? ` (plan ${day(a.planDate)})` : ''}{a.technicians ? ` — ${a.technicians}` : ''}. Quedó pendiente: {a.pendings.map(p => p.description + (p.source === 'SYTEX' ? ' (anotado en Sytex' + (p.formCode ? ' en ' + p.formCode : '') + ')' : '')).join(' · ')}
      </li>)}
    </ul>
    {compact && alerts.length > 3 && <p style={{ margin: '6px 0 0' }}>Hay {alerts.length - 3} más en la pestaña Pendientes.</p>}
  </section>;
}

function PendingCard({ row, onChange }: { row: SitePendingRow; onChange: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function set(status: 'RESUELTO' | 'DESCARTADO' | 'ABIERTO') {
    const note = status === 'ABIERTO' ? '' : window.prompt(status === 'RESUELTO' ? 'Cómo se resolvió (opcional):' : 'Por qué se descarta (opcional):') ?? null;
    if (note === null) return;
    setBusy(true); setError('');
    try { await send('PATCH', { id: row.id, status, note }); onChange(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <article className={s.card}>
    <div className={s.cardHead}>
      <div><strong>{row.siteCode}{row.siteName ? ' · ' + row.siteName : ''}</strong><br /><small>{row.zone || 'Sin zona'} · {row.reporterName} · {day(row.createdAt)}{row.formCode ? ` · ${row.formCode}` : ''}</small></div>
      <span className={s.badge}>{sitePendingStatusLabels[row.status]}</span>
    </div>
    <p className={s.comment} style={{ whiteSpace: 'pre-wrap' }}>{row.description}</p>
    {row.status !== 'ABIERTO' && <p className={s.hint}>{sitePendingStatusLabels[row.status]} el {row.resolvedAt ? day(row.resolvedAt) : ''}{row.resolvedByName ? ` por ${row.resolvedByName}` : ''}{row.resolutionNote ? `: ${row.resolutionNote}` : ''}</p>}
    {error && <p className={s.error}>{error}</p>}
    {row.canManage && <div className={s.actions}>
      {row.status === 'ABIERTO' ? <>
        <button className={s.ok} disabled={busy} onClick={() => set('RESUELTO')}><CheckCircle2 size={14} /> Quedó resuelto</button>
        <button className={s.danger} disabled={busy} onClick={() => set('DESCARTADO')}><Trash2 size={14} /> Descartar</button>
      </> : <button disabled={busy} onClick={() => set('ABIERTO')}><RotateCcw size={14} /> Volver a abrir</button>}
    </div>}
  </article>;
}

export function SitePendings({ data, zones, ownZone, technician, loading, filter, setFilter, zoneFilter, setZoneFilter, onChange }: {
  data: SitePendingList; zones: string[]; ownZone: string; technician: boolean; loading: boolean;
  filter: string; setFilter: (v: string) => void; zoneFilter: string; setZoneFilter: (v: string) => void; onChange: () => void;
}) {
  const [form, setForm] = useState({ siteCode: '', siteName: '', formCode: '', description: '', zone: ownZone });
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false);
  const autoName = useRef('');
  // While the code is typed, look the site name up (it is filled only if the person did not write a name).
  useEffect(() => {
    const code = form.siteCode.trim();
    if (code.length < 3) return;
    const timer = setTimeout(() => {
      fetch(`/api/cargas/pendientes?sitio=${encodeURIComponent(code)}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(r => {
        const name: string = r?.siteName ?? '';
        setForm(f => (f.siteCode.trim() === code && (f.siteName === '' || f.siteName === autoName.current) ? (autoName.current = name, { ...f, siteName: name }) : f));
      }).catch(() => undefined);
    }, 400);
    return () => clearTimeout(timer);
  }, [form.siteCode]);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm(f => ({ ...f, [key]: e.target.value }));
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setSaved(false);
    try { await send('POST', form); setForm(f => ({ ...f, siteCode: '', siteName: '', formCode: '', description: '' })); setSaved(true); onChange(); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  const allZones = [...new Set([...zones, ...data.zones])].sort();
  return <>
    <PendingAlerts alerts={data.alerts} />
    <form className={s.panel} onSubmit={submit}>
      <h2><ClipboardList size={16} style={{ verticalAlign: -3 }} /> Anotar un pendiente</h2>
      <p className={s.hint}>Lo que quedó sin hacer en un sitio (material que falta, trabajo para otra visita). Cuando salga un formulario nuevo de ese sitio, la app avisa.</p>
      <div className={s.grid}>
        <label>Código del sitio<input value={form.siteCode} onChange={set('siteCode')} required maxLength={40} placeholder="Ej.: JU053" /></label>
        <label>Nombre del sitio <small>Se completa solo al escribir el código, si la app conoce el sitio</small><input value={form.siteName} onChange={set('siteName')} maxLength={160} /></label>
        <label>Formulario donde quedó <small>Opcional, ej. FO-26-123456</small><input value={form.formCode} onChange={set('formCode')} maxLength={16} /></label>
        {!technician && <label>Zona<select value={form.zone} onChange={set('zone')}><option value="">Sin zona</option>{allZones.map(z => <option key={z} value={z}>{z}</option>)}</select></label>}
        <label className={s.full}>Qué quedó pendiente<textarea value={form.description} onChange={set('description')} required minLength={3} maxLength={1000} rows={3} placeholder="Ej.: Pintura gris plomo para TCA; espuma para entry port" /></label>
      </div>
      {error && <p className={s.error}>{error}</p>}
      {saved && <p className={s.hint}>Guardado. Ya figura en la lista.</p>}
      <div className={s.submitRow}><button className={s.primary} disabled={busy}><Send size={15} /> {busy ? 'Guardando…' : 'Guardar pendiente'}</button></div>
    </form>
    <div className={s.filters}>
      <label>Ver<select value={filter} onChange={e => setFilter(e.target.value)}><option value="ABIERTOS">Pendientes</option><option value="CERRADOS">Resueltos y descartados</option><option value="TODOS">Todos</option></select></label>
      {!technician && <label>Zona<select value={zoneFilter} onChange={e => setZoneFilter(e.target.value)}><option value="">Todas</option>{allZones.map(z => <option key={z} value={z}>{z}</option>)}</select></label>}
    </div>
    <section className={s.cards}>
      {loading ? <p className={s.empty}>Cargando…</p> : data.rows.length ? data.rows.map(r => <PendingCard key={r.id} row={r} onChange={onChange} />) : <p className={s.empty}>No hay pendientes anotados con este filtro.</p>}
    </section>
  </>;
}
