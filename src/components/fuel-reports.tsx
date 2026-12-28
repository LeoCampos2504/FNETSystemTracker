'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Camera, CheckCircle2, Fuel, ImagePlus, LogOut, RefreshCw, Send, Truck, UserPlus, X, Zap, Package } from 'lucide-react';
import { FUEL_PAYMENTS, FUEL_TYPES, fuelOperationLabels, fuelPaymentLabels, fuelStatusLabels, fuelTypeLabels, type FuelReportRow, type FuelStatus, type SiteFuelBalance, type WeeklyFuelReport, FUEL_REMAINDER_DAYS, FUEL_REMAINDER_TOLERANCE } from '@/lib/fuel-reports';
import { DateRangeFilter, useDateRange } from './screen-filters';
import { PendingAlerts, SitePendings } from './site-pendings';
import type { SitePendingList } from '@/lib/site-pendings';
import s from './fuel-reports.module.css';

const messages: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión venció. Volvé a ingresar.',
  FORBIDDEN: 'Tu cuenta no tiene permiso para esta acción.',
  TECHNICIAN_NOT_ENABLED: 'Tu cuenta todavía no tiene una zona asignada. Pedile a Administración que la habilite.',
  TICKET_PHOTO_REQUIRED: 'Falta la foto del ticket.',
  FILE_TYPE_INVALID: 'La foto debe ser JPG, PNG o WebP.',
  FILE_TOO_LARGE: 'Las fotos son demasiado pesadas. Probá sacarlas de nuevo.',
  TOO_MANY_FILES: 'Podés sumar hasta 4 fotos además del ticket.',
  DUPLICATE_TICKET: 'Ese número de ticket ya está cargado. Revisá en "Mis cargas".',
  DUPLICATE_PHOTO: 'Esa foto ya se usó en otra carga.',
  LOAD_DATE_INVALID: 'Revisá la fecha y hora de la carga (no puede ser futura ni de hace más de 60 días).',
  REQUEST_KEY_REUSED: 'La carga anterior ya se guardó con otros datos. Recargá la página.',
  STALE_VERSION: 'Otra persona cambió esta carga. Actualizá la lista.',
  INPUT_INVALID: 'Revisá los campos marcados.',
  FUEL_STORAGE_PENDING: 'El módulo todavía no tiene sus tablas habilitadas. No se guardó nada.',
  EMAIL_IN_USE: 'Ya existe una cuenta con ese correo.',
  SITE_REQUIRED: 'Ese formulario todavía no está en la app: escribí el código del sitio.',
  DUPLICATE_DISCHARGE: 'Esa descarga ya está registrada en esta carga.',
  DISCHARGE_OWN_FORM: 'Ese es el formulario de la misma carga: se descuenta solo.',
  DISCHARGE_NOT_ALLOWED: 'En esta carga no se pueden registrar descargas.',
  INVALID_ORIGIN: 'La solicitud se bloqueó por seguridad. Recargá la página.',
};
type ApiError = Error & { fields?: { path: string; message: string }[] };
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init });
  let data: { code?: string; fields?: { path: string; message: string }[] } = {};
  try { data = await response.json(); } catch { /* empty body */ }
  if (!response.ok) {
    if (response.status === 401) window.location.href = '/';
    const error: ApiError = Object.assign(new Error(messages[data.code ?? ''] ?? 'No se pudo completar la operación. No se confirmó el guardado.'), { fields: data.fields });
    throw error;
  }
  return data as T;
}
const postJson = <T,>(url: string, body: unknown) => call<T>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Phone photos weigh 3-6 MB: shrink to 1600 px JPEG (~300 KB) keeping the ticket readable. */
async function compressPhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    return blob ?? file;
  } catch { return file; }
}
function nowLocal() { const d = new Date(Date.now() - 3 * 3600 * 1000); return d.toISOString().slice(0, 16); }
const fmtDate = (v: string) => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)} ${v.slice(11, 16)}`;
const photoUrl = (id: string) => `/api/cargas/archivo?id=${id}`;

type Photo = { blob: Blob; url: string };
type FormState = { zone: string; subZone: string; loadedAt: string; station: string; fuel: string; liters: string; operation: 'GENERADOR' | 'VEHICULO' | 'BIDON'; siteCode: string; siteName: string; vehiclePlate: string; odometerKm: string; payment: string; paymentNote: string; ticketNumber: string; sytexForm: string; notes: string };
const emptyForm = (zone: string, subZone = ''): FormState => ({ zone, subZone, loadedAt: nowLocal(), station: '', fuel: 'DIESEL_500', liters: '', operation: 'GENERADOR', siteCode: '', siteName: '', vehiclePlate: '', odometerKm: '', payment: 'YPF_RUTA', paymentNote: '', ticketNumber: '', sytexForm: '', notes: '' });

function PhotoPicker({ label, photos, max, onAdd, onRemove }: { label: string; photos: Photo[]; max: number; onAdd: (files: File[]) => void; onRemove: (i: number) => void }) {
  const camera = useRef<HTMLInputElement>(null), gallery = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { onAdd([...(e.target.files ?? [])]); e.target.value = ''; };
  return <div className={s.photoBox}>
    {photos.map((p, i) => <span className={s.thumb} key={p.url}><img src={p.url} alt={`${label} ${i + 1}`} /><button type="button" onClick={() => onRemove(i)} aria-label="Quitar foto"><X size={12} /></button></span>)}
    {photos.length < max && <>
      <button type="button" onClick={() => camera.current?.click()}><Camera size={16} /> Sacar foto</button>
      <button type="button" onClick={() => gallery.current?.click()}><ImagePlus size={16} /> Elegir de galería</button>
      <input ref={camera} className={s.fileInput} type="file" accept="image/*" capture="environment" onChange={pick} tabIndex={-1} />
      <input ref={gallery} className={s.fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple={max > 1} onChange={pick} tabIndex={-1} />
    </>}
  </div>;
}

/** Zone select: the known zones plus the current value, so an old or custom zone is never lost. */
function ZoneSelect({ zones, value, onChange, name }: { zones: string[]; value?: string; onChange?: (zone: string) => void; name?: string }) {
  const options = value && !zones.includes(value) ? [value, ...zones] : zones;
  const props = value === undefined ? { defaultValue: '' } : { value };
  return <select name={name} {...props} onChange={e => onChange?.(e.target.value)} required><option value="" disabled>Elegí la zona</option>{options.map(z => <option key={z} value={z}>{z}</option>)}</select>;
}

type SubZones = Record<string, string[]>;
/** Sub-zone select for the chosen zone; hidden when Sytex gives that zone no sub-zones. */
function SubZoneSelect({ subZones, zone, value, onChange, label = 'Subzona', emptyLabel = 'Sin subzona' }: { subZones: SubZones; zone: string; value: string; onChange: (subZone: string) => void; label?: string; emptyLabel?: string }) {
  const list = subZones[zone] ?? [], options = value && !list.includes(value) ? [value, ...list] : list;
  if (!options.length) return null;
  return <label>{label}<select value={value} onChange={e => onChange(e.target.value)}><option value="">{emptyLabel}</option>{options.map(z => <option key={z} value={z}>{z}</option>)}</select></label>;
}

const FORM_CODE = /^FO-\d{2}-\d{5,6}$/;
type FormSite = { code: string; site: { siteCode: string; siteName: string } | null };

function LoadForm({ userName, zones, subZones, ownZone, ownSubZone, onSaved }: { userName: string; zones: string[]; subZones: SubZones; ownZone: string; ownSubZone: string; onSaved: () => void }) {
  const [form, setForm] = useState<FormState>(() => emptyForm(ownZone, ownSubZone));
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [ticket, setTicket] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [fields, setFields] = useState<Record<string, string>>({}), [notice, setNotice] = useState('');
  const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm(f => ({ ...f, [key]: e.target.value }));
  const add = (setter: typeof setTicket, max: number) => async (files: File[]) => {
    const compressed = await Promise.all(files.map(async f => { const blob = await compressPhoto(f); return { blob, url: URL.createObjectURL(blob) }; }));
    setter(list => [...list, ...compressed].slice(0, max));
  };
  const remove = (setter: typeof setTicket) => (i: number) => setter(list => { URL.revokeObjectURL(list[i].url); return list.filter((_, j) => j !== i); });
  // Generator loads: look up the site of the Sytex form as soon as the code is complete.
  const formCode = form.sytexForm.trim().toUpperCase(), [formSite, setFormSite] = useState<FormSite | null>(null);
  useEffect(() => {
    if (form.operation !== 'GENERADOR' || !FORM_CODE.test(formCode)) return;
    let active = true;
    call<{ site: FormSite['site'] }>(`/api/cargas/formulario?codigo=${encodeURIComponent(formCode)}`).then(r => { if (active) setFormSite({ code: formCode, site: r.site }); }).catch(() => { if (active) setFormSite({ code: formCode, site: null }); });
    return () => { active = false; };
  }, [form.operation, formCode]);
  const lookup = formSite?.code === formCode ? formSite : null, needsSite = form.operation === 'GENERADOR' && !!lookup && !lookup.site;
  const fieldError = (key: string) => fields[key] ? <small style={{ color: '#b0443d' }}>{fields[key]}</small> : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(''); setNotice(''); setFields({});
    if (!ticket.length) { setError(messages.TICKET_PHOTO_REQUIRED); return; }
    const data = {
      requestId, zone: form.zone, subZone: form.subZone, loadedAt: form.loadedAt, station: form.station, fuel: form.fuel, liters: Number(form.liters.replace(',', '.')),
      operation: form.operation, siteCode: needsSite ? form.siteCode || null : null, siteName: null, vehiclePlate: form.operation === 'VEHICULO' ? form.vehiclePlate || null : null,
      odometerKm: form.operation === 'VEHICULO' && form.odometerKm ? Number(form.odometerKm.replace(/\D/g, '')) : null, payment: form.payment, paymentNote: form.payment === 'MENDEL' ? form.paymentNote : '',
      ticketNumber: form.ticketNumber || null, sytexForm: form.operation === 'GENERADOR' ? formCode || null : null, notes: form.notes,
    };
    const body = new FormData();
    body.append('data', JSON.stringify(data));
    body.append('ticket', ticket[0].blob, 'ticket.jpg');
    setBusy(true);
    try {
      await call('/api/cargas', { method: 'POST', body });
      ticket.forEach(p => URL.revokeObjectURL(p.url));
      setTicket([]); setForm(emptyForm(form.zone, form.subZone)); setRequestId(crypto.randomUUID());
      setNotice('Carga enviada. Coordinación la va a revisar; podés seguirla en "Mis cargas".');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      onSaved();
    } catch (err) {
      const apiError = err as ApiError; setError(apiError.message);
      setFields({ ...Object.fromEntries((apiError.fields ?? []).map(f => [f.path, f.message])), ...(apiError.message === messages.SITE_REQUIRED ? { siteCode: 'Escribí el código del sitio' } : {}) });
      if (apiError.message === messages.SITE_REQUIRED) setFormSite({ code: formCode, site: null });
    } finally { setBusy(false); }
  }

  const ops = [{ key: 'GENERADOR', icon: Zap }, { key: 'VEHICULO', icon: Truck }, { key: 'BIDON', icon: Package }] as const;
  return <form className={s.panel} onSubmit={submit}>
    {notice && <div className={s.notice} role="status"><CheckCircle2 size={14} /> {notice}</div>}
    {error && <div className={s.error} role="alert">{error}</div>}
    <p className={s.hint}>Registra la carga: <b>{userName}</b></p>
    <h2>¿Para qué fue la carga?</h2>
    <div className={s.choice}>{ops.map(({ key, icon: Icon }) => <button type="button" key={key} aria-pressed={form.operation === key} onClick={() => setForm(f => ({ ...f, operation: key }))}><Icon size={20} />{fuelOperationLabels[key]}</button>)}</div>
    <h2 style={{ marginTop: 20 }}>Foto del ticket</h2>
    <PhotoPicker label="Ticket" photos={ticket} max={1} onAdd={add(setTicket, 1)} onRemove={remove(setTicket)} />
    <p className={s.hint}>Que se lea bien la estación, la fecha, los litros y el número de ticket.</p>
    <div className={s.grid} style={{ marginTop: 14 }}>
      {form.operation === 'GENERADOR' && <>
        <label>Formulario Sytex del sitio <small>Donde vas a cargar, por ejemplo FO-26-123456</small><input value={form.sytexForm} onChange={set('sytexForm')} required autoCapitalize="characters" placeholder="FO-26-" />{fieldError('sytexForm')}
          {lookup?.site && <small style={{ color: '#2f7a4a' }}>Sitio {lookup.site.siteCode}{lookup.site.siteName ? ` · ${lookup.site.siteName}` : ''}</small>}</label>
        {needsSite && <label>Sitio <small>El formulario todavía no está en la app: escribí el código, por ejemplo ST078</small><input value={form.siteCode} onChange={set('siteCode')} required autoCapitalize="characters" />{fieldError('siteCode')}</label>}
      </>}
      {form.operation === 'VEHICULO' && <>
        <label>Patente de la unidad <small>AB123CD o ABC123</small><input value={form.vehiclePlate} onChange={set('vehiclePlate')} required autoCapitalize="characters" maxLength={10} />{fieldError('vehiclePlate')}</label>
        <label>Kilometraje de la unidad <small>Lo que marca el tablero al cargar</small><input value={form.odometerKm} onChange={set('odometerKm')} required inputMode="numeric" pattern="[0-9. ]*" />{fieldError('odometerKm')}</label>
      </>}
      <label>Fecha y hora de la carga<input type="datetime-local" value={form.loadedAt} onChange={set('loadedAt')} required />{fieldError('loadedAt')}</label>
      <label>Litros<input value={form.liters} onChange={set('liters')} required inputMode="decimal" placeholder="100" />{fieldError('liters')}</label>
      <label>Combustible<select value={form.fuel} onChange={set('fuel')}>{FUEL_TYPES.map(f => <option key={f} value={f}>{fuelTypeLabels[f]}</option>)}</select></label>
      <label>Medio de pago<select value={form.payment} onChange={set('payment')}>{FUEL_PAYMENTS.map(p => <option key={p} value={p}>{fuelPaymentLabels[p]}</option>)}</select></label>
      {form.payment === 'MENDEL' && <label className={s.full}>¿Por qué se cargó con Mendel? <small>Por ejemplo: no funcionaba YPF Ruta en la estación</small><textarea rows={2} value={form.paymentNote} onChange={set('paymentNote')} required maxLength={500} />{fieldError('paymentNote')}</label>}
      <label className={s.full}>Estación de servicio<input value={form.station} onChange={set('station')} required placeholder="YPF Machaca Güemes" />{fieldError('station')}</label>
      <label>N° de ticket <small>Evita cargas repetidas</small><input value={form.ticketNumber} onChange={set('ticketNumber')} />{fieldError('ticketNumber')}</label>
      <label>Zona<ZoneSelect zones={zones} value={form.zone} onChange={zone => setForm(f => ({ ...f, zone, subZone: '' }))} />{fieldError('zone')}</label>
      <SubZoneSelect subZones={subZones} zone={form.zone} value={form.subZone} onChange={subZone => setForm(f => ({ ...f, subZone }))} />
      <label className={s.full}>Observaciones <small>Opcional</small><textarea rows={2} value={form.notes} onChange={set('notes')} maxLength={1000} /></label>
    </div>
    <div className={s.submitRow}><button className={s.primary} disabled={busy}><Send size={16} /> {busy ? 'Enviando…' : 'Enviar carga'}</button></div>
  </form>;
}

/** Fuel of this load used at other sites, and the button to register one with its Sytex form. */
function Discharges({ row, reviewer, mine, onChange }: { row: FuelReportRow; reviewer: boolean; mine: boolean; onChange: () => void }) {
  const [open, setOpen] = useState(false), [form, setForm] = useState(''), [site, setSite] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const code = form.trim().toUpperCase(), [found, setFound] = useState<FormSite | null>(null);
  useEffect(() => {
    if (!open || !FORM_CODE.test(code)) return;
    let active = true;
    call<{ site: FormSite['site'] }>(`/api/cargas/formulario?codigo=${encodeURIComponent(code)}`).then(r => { if (active) setFound({ code, site: r.site }); }).catch(() => { if (active) setFound({ code, site: null }); });
    return () => { active = false; };
  }, [open, code]);
  const lookup = found?.code === code ? found : null, needsSite = !!lookup && !lookup.site;
  const fmt = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const list = row.discharges ?? [], left = row.remaining?.liters ?? 0;
  const canAdd = (reviewer || mine) && row.operation !== 'VEHICULO' && row.status !== 'ANULADA' && left > FUEL_REMAINDER_TOLERANCE;
  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await action(); setOpen(false); setForm(''); setSite(''); onChange(); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  const save = () => run(() => postJson('/api/cargas/descargas', { id: row.id, sytexForm: code, siteCode: needsSite ? site || null : null }));
  if (!list.length && !canAdd) return null;
  return <div style={{ marginTop: 8 }}>
    {list.map(d => <div className={s.hint} key={d.id}>Descarga en <b>{d.siteCode}{d.siteName ? ` · ${d.siteName}` : ''}</b> ({d.sytexForm}): {d.declared === null ? 'esperando los litros de Sytex' : <b>{fmt(d.liters)} L</b>} · {d.by}
      {(reviewer || mine) && <button type="button" className={s.linkButton} disabled={busy} onClick={() => { if (window.confirm('¿Quitar esta descarga?')) void run(() => call(`/api/cargas/descargas?id=${d.id}`, { method: 'DELETE' })); }}> Quitar</button>}</div>)}
    {canAdd && !open && <div className={s.actions}><button type="button" onClick={() => setOpen(true)}>Registrar descarga ({fmt(left)} L disponibles)</button></div>}
    {open && <form onSubmit={e => { e.preventDefault(); void save(); }}>
      <label>Formulario Sytex donde se descargó<input value={form} onChange={e => setForm(e.target.value)} required autoCapitalize="characters" placeholder="FO-26-" />
        {lookup?.site && <small style={{ color: '#2f7a4a' }}>Sitio {lookup.site.siteCode}{lookup.site.siteName ? ` · ${lookup.site.siteName}` : ''}</small>}</label>
      {needsSite && <label>Sitio <small>El formulario todavía no está en la app: escribí el código</small><input value={site} onChange={e => setSite(e.target.value)} required autoCapitalize="characters" /></label>}
      <p className={s.hint}>Los litros salen solos de lo que se declare en ese formulario.</p>
      <div className={s.actions}><button className={s.ok} disabled={busy || !FORM_CODE.test(code)}>Guardar descarga</button><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button></div>
    </form>}
    {error && <div className={s.error} role="alert">{error}</div>}
  </div>;
}

function LoadCard({ row, reviewer, mine, onChange }: { row: FuelReportRow; reviewer: boolean; mine: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [observing, setObserving] = useState(false), [comment, setComment] = useState('');
  const ticket = row.files.find(f => f.kind === 'TICKET'), extras = row.files.filter(f => f.kind === 'EXTRA');
  async function review(status: FuelStatus, text = '') {
    if (status === 'ANULADA' && !window.confirm(mine && !reviewer ? '¿Anular esta carga? Después podés cargarla de nuevo bien.' : '¿Anular esta carga?')) return;
    setBusy(true); setError('');
    try { await postJson('/api/cargas/revision', { id: row.id, version: row.version, status, comment: text }); setObserving(false); setComment(''); onChange(); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  const target = row.operation === 'VEHICULO' ? `${row.vehiclePlate} · ${row.odometerKm?.toLocaleString('es-AR')} km` : row.operation === 'GENERADOR' ? `${row.siteCode}${row.siteName ? ` · ${row.siteName}` : ''}` : `Bidón${row.siteCode ? ` · ${row.siteCode}` : ''}`;
  return <article className={s.card}>
    {ticket ? <a href={photoUrl(ticket.id)} target="_blank" rel="noreferrer"><img src={photoUrl(ticket.id)} alt="Ticket" loading="lazy" /></a> : <span />}
    <div>
      <div className={s.cardHead}><div><strong>{row.liters.toLocaleString('es-AR')} L · {fuelOperationLabels[row.operation]}</strong><div className={s.hint}>{target}</div></div><span className={s.badge} data-status={row.status}>{fuelStatusLabels[row.status]}</span></div>
      <div className={s.facts}>
        <span><b>{fmtDate(row.loadedAt)}</b></span><span>{row.station}</span><span>{fuelTypeLabels[row.fuel]}</span><span>{fuelPaymentLabels[row.payment]}</span>{row.paymentNote && <span>Motivo Mendel: <b>{row.paymentNote}</b></span>}
        {row.ticketNumber && <span>Ticket <b>{row.ticketNumber}</b></span>}{row.sytexForm && <span><b>{row.sytexForm}</b></span>}<span>Zona <b>{row.zone}{row.subZone ? ` · ${row.subZone}` : ''}</b></span>
        {!mine && <span>Técnico <b>{row.reporter}</b></span>}
      </div>
      {row.sytexCheck && <span className={s.badge} data-tone={row.sytexCheck.state === 'COINCIDE' ? 'ok' : undefined} title="Informativo: puede haber sobrante de una carga anterior, carga al BIM o dos cargas para un mismo formulario">{row.sytexCheck.state === 'COINCIDE' ? `Sytex declara ${row.sytexCheck.declared} L: coincide` : row.sytexCheck.state === 'DIFIERE' ? `Sytex declara ${row.sytexCheck.declared} L en este formulario (cargas registradas: ${row.sytexCheck.reported} L)` : 'Sytex todavía no tiene los insumos de este formulario'}</span>}
      {row.remaining && row.remaining.liters > FUEL_REMAINDER_TOLERANCE && <span className={s.badge} data-tone={row.remaining.overdue ? 'alert' : undefined} title="Sytex no declara que se haya usado todo el combustible de esta carga: quedó en el sitio, en un BIM o se usó en otro lado">{row.operation === 'BIDON' ? 'Quedan ' + row.remaining.liters.toLocaleString('es-AR') + ' L en el BIM' : row.remaining.overdue ? 'Quedan ' + row.remaining.liters.toLocaleString('es-AR') + ' L de esta carga sin declarar en Sytex' : 'Por declarar: ' + row.remaining.liters.toLocaleString('es-AR') + ' L (carga reciente)'}</span>}
      {row.kmWarning && <span className={s.badge} data-tone="alert">Kilometraje menor o igual a la carga anterior ({row.previousKm?.toLocaleString('es-AR')} km)</span>}
      <Discharges row={row} reviewer={reviewer} mine={mine} onChange={onChange} />
      {row.notes && <p className={s.hint}>{row.notes}</p>}
      {row.reviewComment && <div className={s.comment}>{row.reviewedBy ? `${row.reviewedBy}: ` : ''}{row.reviewComment}</div>}
      {extras.length > 0 && <div className={s.extraPhotos}>{extras.map(f => <a key={f.id} href={photoUrl(f.id)} target="_blank" rel="noreferrer"><img src={photoUrl(f.id)} alt="Foto adicional" loading="lazy" /></a>)}</div>}
      {error && <div className={s.error}>{error}</div>}
      {observing && <label style={{ marginTop: 8 }}>¿Qué tiene que corregir el técnico?<textarea rows={2} value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} autoFocus /></label>}
      <div className={s.actions}>
        {reviewer && row.status !== 'OK' && row.status !== 'ANULADA' && <button className={s.ok} disabled={busy} onClick={() => review('OK')}><CheckCircle2 size={14} /> OK</button>}
        {reviewer && row.status !== 'ANULADA' && (observing
          ? <><button className={s.warn} disabled={busy || !comment.trim()} onClick={() => review('OBSERVADA', comment.trim())}>Enviar observación</button><button disabled={busy} onClick={() => setObserving(false)}>Cancelar</button></>
          : <button className={s.warn} disabled={busy} onClick={() => setObserving(true)}>Observar</button>)}
        {reviewer && row.status === 'OK' && <button disabled={busy} onClick={() => review('PENDIENTE')}>Volver a pendiente</button>}
        {row.status !== 'ANULADA' && row.status !== 'OK' && (reviewer || mine) && <button className={s.danger} disabled={busy} onClick={() => review('ANULADA')}>Anular</button>}
        {reviewer && row.status === 'ANULADA' && <button disabled={busy} onClick={() => review('PENDIENTE')}>Restaurar</button>}
      </div>
    </div>
  </article>;
}

type TechRow = { id: string; name: string; email: string; active: boolean; zone: string; subZone: string };
function TechnicianAccounts({ zones, subZones }: { zones: string[]; subZones: SubZones }) {
  const [newZone, setNewZone] = useState(''), [newSubZone, setNewSubZone] = useState('');
  const [rows, setRows] = useState<TechRow[]>([]), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(() => call<{ technicians: TechRow[] }>('/api/cargas/tecnicos').then(r => setRows(r.technicians)).catch(e => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = e.currentTarget, f = new FormData(form); setBusy(true); setError(''); setNotice('');
    try { await postJson('/api/cargas/tecnicos', { action: 'create', name: f.get('name'), email: f.get('email'), zone: newZone, subZone: newSubZone, password: f.get('password') }); form.reset(); setNewZone(''); setNewSubZone(''); setNotice('Cuenta creada. Pasale al técnico el correo y la contraseña por un canal privado.'); void load(); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function update(row: TechRow, patch: Partial<TechRow>) {
    setBusy(true); setError('');
    try { await postJson('/api/cargas/tecnicos', { action: 'update', userId: row.id, zone: patch.zone ?? row.zone, subZone: patch.subZone ?? (patch.zone && patch.zone !== row.zone ? '' : row.subZone), active: patch.active ?? row.active }); void load(); }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  return <>
    <form className={s.panel} onSubmit={create}>
      <h2>Nueva cuenta de técnico</h2>
      {notice && <div className={s.notice}>{notice}</div>}{error && <div className={s.error}>{error}</div>}
      <div className={s.grid}>
        <label>Nombre y apellido<input name="name" required maxLength={200} /></label>
        <label>Correo<input name="email" type="email" required maxLength={320} /></label>
        <label>Zona<ZoneSelect zones={zones} value={newZone} onChange={zone => { setNewZone(zone); setNewSubZone(''); }} /></label>
        <SubZoneSelect subZones={subZones} zone={newZone} value={newSubZone} onChange={setNewSubZone} />
        <label>Contraseña inicial <small>Mínimo 12 caracteres</small><input name="password" type="text" required minLength={12} maxLength={72} autoComplete="new-password" /></label>
      </div>
      <div className={s.submitRow}><button className={s.primary} disabled={busy}><UserPlus size={16} /> Crear cuenta</button></div>
      <p className={s.hint}>El técnico entra desde la misma dirección de la app y va directo a esta pantalla. Su sesión dura 14 días y no ve el resto de la app.</p>
    </form>
    <section className={s.panel}>
      <h2>Técnicos habilitados</h2>
      {!rows.length ? <p className={s.empty}>Todavía no hay cuentas de técnicos.</p> : <div style={{ overflowX: 'auto' }}><table className={s.table}><thead><tr><th>Técnico</th><th>Correo</th><th>Zona</th><th>Subzona</th><th>Estado</th><th /></tr></thead><tbody>
        {rows.map(r => <tr key={r.id}><td>{r.name}</td><td>{r.email}</td><td><ZoneSelect zones={zones} value={r.zone} onChange={zone => { if (zone !== r.zone) void update(r, { zone }); }} /></td><td>{(subZones[r.zone]?.length || r.subZone) ? <SubZoneSelect label="" subZones={subZones} zone={r.zone} value={r.subZone} onChange={subZone => { if (subZone !== r.subZone) void update(r, { subZone }); }} /> : '—'}</td><td>{r.active ? 'Activo' : 'Deshabilitado'}</td>
          <td><button disabled={busy} className={r.active ? s.danger : undefined} onClick={() => update(r, { active: !r.active })}>{r.active ? 'Deshabilitar' : 'Habilitar'}</button></td></tr>)}
      </tbody></table></div>}
    </section>
  </>;
}

const dayIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Monday of the week of the given local day, moved by whole weeks. */
function mondayOf(day: string, weeks = 0) {
  const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7 + weeks * 7); return dayIso(d);
}
const REPORT_SEEN_KEY = 'fnet-fuel-weekly-seen';
const seenListeners = new Set<() => void>();
const seenStore = {
  subscribe: (fn: () => void) => { seenListeners.add(fn); return () => { seenListeners.delete(fn); }; },
  get: () => window.localStorage.getItem(REPORT_SEEN_KEY) ?? '',
  set: (week: string) => { window.localStorage.setItem(REPORT_SEEN_KEY, week); seenListeners.forEach(fn => fn()); },
};

/** Weekly report: what each zone and sub-zone loaded, where Sytex declares it was used and what is still in stock. */
function WeeklyReport({ initialWeek }: { initialWeek: string }) {
  const [week, setWeek] = useState(initialWeek);
  const [report, setReport] = useState<{ week: string; data: WeeklyFuelReport | null; error: string } | null>(null);
  useEffect(() => {
    let active = true;
    call<WeeklyFuelReport>(`/api/cargas/reporte?semana=${week}`)
      .then(data => { if (active) setReport({ week, data, error: '' }); })
      .catch((err: Error) => { if (active) setReport({ week, data: null, error: err.message }); });
    return () => { active = false; };
  }, [week]);
  const current = report?.week === week ? report : null;
  const fmt = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const day = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7);
  const totals = current?.data?.groups.reduce((t, g) => ({ liters: t.liters + g.liters, used: t.used + g.usedLiters, stock: t.stock + g.stock }), { liters: 0, used: 0, stock: 0 });
  return <section className={s.panel}>
    <div className={s.weekNav}>
      <button type="button" onClick={() => setWeek(w => mondayOf(w, -1))}>← Semana anterior</button>
      <h2>{current?.data ? `Semana del ${day(current.data.from)} al ${day(current.data.to)}` : 'Reporte semanal'}</h2>
      <button type="button" onClick={() => setWeek(w => mondayOf(w, 1))}>Semana siguiente →</button>
    </div>
    <p className={s.hint}>Cargado en la semana por zona y subzona; dónde declara Sytex que se usó el gasoil esa semana en los sitios cargados; y cuánto queda hoy sin declarar de las cargas de generador hasta esa semana (en el sitio, en un BIM o usado en otro lado).</p>
    {!current ? <p className={s.empty}>Cargando…</p> : current.error ? <div className={s.error} role="alert">{current.error}</div> : !current.data?.groups.length ? <p className={s.empty}>No hubo cargas esa semana.</p> : <>
      {totals && <div className={s.summary}>
        <div><span>Cargado</span><strong>{fmt(totals.liters)} L</strong></div>
        <div><span>Usado según Sytex</span><strong>{fmt(totals.used)} L</strong></div>
        <div><span>Queda en stock hoy</span><strong>{fmt(totals.stock)} L</strong></div>
        <div><span>Zonas y subzonas</span><strong>{current.data.groups.length}</strong></div>
      </div>}
      <div className={s.balances}><table>
        <thead><tr><th>Zona · subzona</th><th>Cargas</th><th>Generador (L)</th><th>Camioneta (L)</th><th>BIM (L)</th><th>Dónde se usó (Sytex)</th><th>Queda en stock (L)</th></tr></thead>
        <tbody>{current.data.groups.map(g => <tr key={g.zone + '|' + g.subZone}>
          <td><b>{g.zone}</b>{g.subZone ? ' · ' + g.subZone : ''}</td><td>{g.loads}</td><td>{fmt(g.byOperation.GENERADOR)}</td><td>{fmt(g.byOperation.VEHICULO)}</td><td>{fmt(g.byOperation.BIDON)}</td>
          <td style={{ textAlign: 'left' }}>{g.used.length ? g.used.map(u => <div key={u.siteCode} style={{ marginBottom: 4 }}><b>{u.siteCode}{u.siteName ? ' · ' + u.siteName : ''}</b>{u.forms.length ? u.forms.map(f => <div key={f.code}>{f.code}{f.date ? ' (' + day(f.date) + ')' : ''}: {fmt(f.liters)} L</div>) : <div>Sin formulario de Sytex esa semana</div>}</div>) : '—'}</td>
          <td><b style={g.stock > FUEL_REMAINDER_TOLERANCE ? { color: '#b24b42' } : undefined}>{fmt(g.stock)}</b></td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </section>;
}

type ListResponse = { rows: FuelReportRow[]; canReview: boolean; zones: string[]; subZones: SubZones; ownZone: string; ownSubZone: string; balances?: SiteFuelBalance[] };

/** Sites with fuel from a load that Sytex does not declare as used: left over, kept in a BIM or used somewhere else. */
function SiteBalances({ balances }: { balances: SiteFuelBalance[] }) {
  const fmt = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const pending = balances.filter(b => b.balance > FUEL_REMAINDER_TOLERANCE), overdue = balances.filter(b => b.leftover);
  if (!pending.length) return null;
  return <details className={s.balances} open={overdue.length > 0}>
    <summary>{overdue.length ? <span style={{ color: '#b24b42' }}>Combustible de cargas sin declarar en {overdue.length} {overdue.length === 1 ? 'sitio' : 'sitios'}</span> : 'Combustible por declarar (cargas recientes)'}</summary>
    <p className={s.hint}>De cada carga se descuenta el gasoil que Sytex declara usado en el sitio (la carga más vieja primero). Lo que queda se pudo usar en otro lado, quedó en el sitio o en un BIM: conviene preguntarle al técnico. Es rojo si la carga tiene más de {FUEL_REMAINDER_DAYS} días.</p>
    <table><thead><tr><th>Sitio</th><th>Desde</th><th>Cargas</th><th>Cargado (L)</th><th>Sytex declara (L)</th><th>En otros sitios (L)</th><th>Queda (L)</th></tr></thead>
      <tbody>{pending.map(x => <tr key={x.siteCode} style={x.leftover ? { background: '#fff4f2' } : undefined}><td>{x.siteCode}{x.siteName ? ' · ' + x.siteName : ''}</td><td>{x.since}</td><td>{x.loads}</td><td>{fmt(x.loaded)}</td><td>{fmt(x.declared)}</td><td>{fmt(x.elsewhere ?? 0)}</td><td><b style={x.leftover ? { color: '#b24b42' } : undefined}>{fmt(x.balance)}</b></td></tr>)}</tbody></table>
  </details>;
}
export function FuelReports({ userName, role }: { userName: string; role: string }) {
  const technician = role === 'TECHNICIAN';
  const [tab, setTab] = useState<'cargar' | 'mias' | 'pendientes' | 'bandeja' | 'reporte' | 'tecnicos'>(technician ? 'cargar' : 'bandeja');
  // The weekly report of last week is announced once, until it is opened.
  const [lastWeek] = useState(() => mondayOf(dayIso(new Date()), -1));
  const [reportWeek, setReportWeek] = useState(lastWeek);
  const seenWeek = useSyncExternalStore(seenStore.subscribe, seenStore.get, () => lastWeek);
  const openReport = (week: string) => { setReportWeek(week); setTab('reporte'); if (week === lastWeek) seenStore.set(lastWeek); };
  const [data, setData] = useState<ListResponse>({ rows: [], canReview: false, zones: [], subZones: {}, ownZone: '', ownSubZone: '' });
  const [filters, setFilters] = useState({ estado: 'PENDIENTE', zona: '', subzona: '' });
  const range = useDateRange();
  const [revision, setRevision] = useState(0), [loaded, setLoaded] = useState(''), [error, setError] = useState('');
  const query = technician ? '' : `?${new URLSearchParams(Object.entries({ ...filters, desde: range.from, hasta: range.to }).filter(([, v]) => v)).toString()}`;
  const requestKey = `${query}#${revision}`, loading = loaded !== requestKey;
  const load = useCallback(() => setRevision(v => v + 1), []);
  useEffect(() => {
    let active = true;
    call<ListResponse>(`/api/cargas${query}`).then(r => { if (active) { setData(r); setError(''); } }).catch(err => { if (active) setError((err as Error).message); }).finally(() => { if (active) setLoaded(requestKey); });
    return () => { active = false; };
  }, [query, requestKey]);
  // Pendings written down per site, with the warnings for sites that have a new form.
  const [pend, setPend] = useState<SitePendingList>({ rows: [], alerts: [], zones: [] });
  const [pendFilter, setPendFilter] = useState('ABIERTOS'), [pendZone, setPendZone] = useState(''), [pendRevision, setPendRevision] = useState(0), [pendLoaded, setPendLoaded] = useState('');
  const pendQuery = `?${new URLSearchParams({ estado: pendFilter, ...(pendZone ? { zona: pendZone } : {}) }).toString()}`, pendKey = `${pendQuery}#${pendRevision}`;
  const reloadPend = useCallback(() => setPendRevision(v => v + 1), []);
  useEffect(() => {
    let active = true;
    call<SitePendingList>(`/api/cargas/pendientes${pendQuery}`).then(r => { if (active) setPend(r); }).catch(() => undefined).finally(() => { if (active) setPendLoaded(pendKey); });
    return () => { active = false; };
  }, [pendQuery, pendKey]);
  const counts = useMemo(() => ({ total: data.rows.length, liters: data.rows.reduce((n, r) => n + (r.status === 'ANULADA' ? 0 : r.liters), 0), observed: data.rows.filter(r => r.status === 'OBSERVADA').length, km: data.rows.filter(r => r.kmWarning).length }), [data.rows]);
  const observedMine = technician ? data.rows.filter(r => r.status === 'OBSERVADA').length : 0;
  async function logout() { await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined); window.location.href = '/'; }

  return <main className={s.page}>
    <div className={s.top}>
      {technician ? <span className={s.hint}>Hola, {userName}</span> : <Link className={s.backLink} href="/"><ArrowLeft size={15} /> Volver al tracker</Link>}
      <button onClick={logout}><LogOut size={15} /> Salir</button>
    </div>
    <header className={s.heading}><span className={s.heroIcon}><Fuel size={24} /></span><div><p className={s.eyebrow}>Control de combustible</p><h1>Cargas de combustible</h1><p>{technician ? 'Registrá cada carga con la foto del ticket. Coordinación la revisa desde acá.' : 'Cargas informadas por los técnicos: revisá la foto y marcá OK u Observar.'}</p></div></header>
    <nav className={s.tabs}>
      {(technician || data.canReview) && <button aria-pressed={tab === 'cargar'} onClick={() => setTab('cargar')}>Registrar carga</button>}
      <button aria-pressed={tab === 'pendientes'} onClick={() => setTab('pendientes')}>Pendientes de sitios{pend.alerts.length ? ` · ${pend.alerts.length} aviso${pend.alerts.length > 1 ? 's' : ''}` : ''}</button>
      {technician && <button aria-pressed={tab === 'mias'} onClick={() => setTab('mias')}>Mis cargas{observedMine ? ` · ${observedMine} observada${observedMine > 1 ? 's' : ''}` : ''}</button>}
      {!technician && <button aria-pressed={tab === 'bandeja'} onClick={() => setTab('bandeja')}>Bandeja de revisión</button>}
      {!technician && <button aria-pressed={tab === 'reporte'} onClick={() => openReport(reportWeek)}>Reporte semanal</button>}
      {role === 'ADMIN' && <button aria-pressed={tab === 'tecnicos'} onClick={() => setTab('tecnicos')}>Cuentas de técnicos</button>}
    </nav>
    {error && <div className={s.error}>{error}</div>}
    {!technician && seenWeek !== lastWeek && tab !== 'reporte' && <div className={s.notice} role="status"><CheckCircle2 size={14} /> Ya está el reporte semanal de cargas (semana del {lastWeek.slice(8, 10)}/{lastWeek.slice(5, 7)}): cuánto cargó cada zona, dónde se usó y cuánto queda en stock. <button type="button" className={s.linkButton} onClick={() => openReport(lastWeek)}>Ver reporte</button></div>}
    {tab !== 'pendientes' && <PendingAlerts alerts={pend.alerts} compact />}
    {tab === 'pendientes' && <SitePendings data={pend} zones={data.zones} ownZone={data.ownZone} technician={technician} loading={pendLoaded !== pendKey} filter={pendFilter} setFilter={setPendFilter} zoneFilter={pendZone} setZoneFilter={setPendZone} onChange={reloadPend} />}
    {tab === 'cargar' && <LoadForm userName={userName} key={`${data.ownZone}|${data.ownSubZone}`} zones={data.zones} subZones={data.subZones} ownZone={data.ownZone} ownSubZone={data.ownSubZone} onSaved={load} />}
    {tab === 'mias' && <section className={s.cards}>{loading ? <p className={s.empty}>Cargando…</p> : data.rows.length ? data.rows.map(r => <LoadCard key={r.id} row={r} reviewer={false} mine onChange={load} />) : <p className={s.empty}>Todavía no registraste cargas.</p>}</section>}
    {tab === 'bandeja' && <>
      <section className={s.panel}><div className={s.filters}>
        <label>Estado<select value={filters.estado} onChange={e => setFilters(f => ({ ...f, estado: e.target.value }))}><option value="PENDIENTE">Pendientes</option><option value="OBSERVADA">Observadas</option><option value="OK">Revisadas OK</option><option value="ANULADA">Anuladas</option><option value="TODAS">Todas</option></select></label>
        <label>Zona<select value={filters.zona} onChange={e => setFilters(f => ({ ...f, zona: e.target.value, subzona: '' }))}><option value="">Todas</option>{data.zones.map(z => <option key={z} value={z}>{z}</option>)}</select></label>
        {filters.zona && <SubZoneSelect subZones={data.subZones} zone={filters.zona} value={filters.subzona} emptyLabel="Todas" onChange={subzona => setFilters(f => ({ ...f, subzona }))} />}
        <div className={s.dateFilter}><DateRangeFilter label="Fecha de carga" hint="Elegí un día, un rango o un mes" /></div>
        <button onClick={load} disabled={loading}><RefreshCw size={15} /> Actualizar</button>
      </div></section>
      <div className={s.summary}>
        <div><span>Cargas</span><strong>{counts.total}</strong></div><div><span>Litros (sin anuladas)</span><strong>{counts.liters.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</strong></div>
        <div><span>Observadas</span><strong>{counts.observed}</strong></div><div><span>Km para revisar</span><strong>{counts.km}</strong></div>
      </div>
      {data.balances && <SiteBalances balances={data.balances} />}
      <section className={s.cards}>{loading ? <p className={s.empty}>Cargando…</p> : data.rows.length ? data.rows.map(r => <LoadCard key={r.id} row={r} reviewer={data.canReview} mine={false} onChange={load} />) : <p className={s.empty}>No hay cargas con estos filtros.</p>}</section>
    </>}
    {tab === 'reporte' && !technician && <WeeklyReport key={reportWeek} initialWeek={reportWeek} />}
    {tab === 'tecnicos' && role === 'ADMIN' && <TechnicianAccounts zones={data.zones} subZones={data.subZones} />}
  </main>;
}
