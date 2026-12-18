'use client';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { MendelPurchaseRow, type PurchaseRow } from './mendel-purchase-row';
import { MendelDateRange } from './mendel-date-range';
import s from './mendel-purchase-control.module.css';

type Data = { items: PurchaseRow[]; page: number; options: { zones: string[]; budgets: string[]; categories: string[]; transactionStatuses: string[] }; summary: { total: number; loaded: number; pendingLoad: number; downloaded: number; pendingDownload: number; unconfirmedLoad: number; unconfirmedDownload: number; mismatch: number } };
type Filters = { q: string; view: string; zone: string; budget: string; category: string; from: string; to: string; merchant: string; status: string; transactionStatus: string; invoice: string; id: string };
const empty: Filters = { q: '', view: '', zone: '', budget: '', category: '', from: '', to: '', merchant: '', status: '', transactionStatus: '', invoice: '', id: '' };

const fieldCls = 'grid min-w-0 gap-1 text-xs font-semibold text-muted';
const inputCls = 'w-full min-w-0 !min-h-9 h-9 rounded-lg border border-control bg-surface px-2.5 !text-[13px] font-medium text-ink placeholder:text-muted/70';

function Field({ label, span = '', children }: { label: string; span?: string; children: React.ReactNode }) {
  return <label className={`${fieldCls} ${span}`}><span className="truncate">{label}</span>{children}</label>;
}

function PurchaseFilters({ filters, options, onChange }: { filters: Filters; options: Data['options'] | undefined; onChange: (key: keyof Filters, value: string) => void }) {
  const select = (key: keyof Filters, all: string, extra?: React.ReactNode, values?: string[]) =>
    <select className={inputCls} value={filters[key]} onChange={e => onChange(key, e.target.value)}><option value="">{all}</option>{extra}{values?.map(v => <option key={v}>{v}</option>)}</select>;
  return <div className="mx-5 mb-3 mt-2 grid grid-cols-2 items-end gap-x-3 gap-y-3 rounded-xl border border-line bg-soft p-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" aria-label="Filtros de compras">
    <Field label="Buscar" span="col-span-2 sm:col-span-3 lg:col-span-2"><input className={inputCls} placeholder="Proveedor, factura o ID" value={filters.q} onChange={e => onChange('q', e.target.value)} /></Field>
    <Field label="Vista">{select('view', 'Todas', <><option value="civil">Civil</option><option value="viaticos">Viáticos</option><option value="other">Otros</option></>)}</Field>
    <Field label="Zona">{select('zone', 'Todas', <option value="__sin_zona__">Sin zona</option>, options?.zones)}</Field>
    <Field label="Presupuesto">{select('budget', 'Todos', undefined, options?.budgets)}</Field>
    <Field label="Categoría">{select('category', 'Todas', undefined, options?.categories)}</Field>
    <MendelDateRange from={filters.from} to={filters.to} onChange={range => { onChange('from', range.from); onChange('to', range.to); }} />
    <Field label="Proveedor"><input className={inputCls} value={filters.merchant} onChange={e => onChange('merchant', e.target.value)} /></Field>
    <Field label="Factura"><input className={inputCls} value={filters.invoice} onChange={e => onChange('invoice', e.target.value)} /></Field>
    <Field label="ID transacción"><input className={inputCls} value={filters.id} onChange={e => onChange('id', e.target.value)} /></Field>
    <Field label="Estado de pago">{select('transactionStatus', 'Todos', undefined, options?.transactionStatuses)}</Field>
    <Field label="Estado" span="col-span-2 lg:col-span-1">{select('status', 'Todos', <><option value="pending-load">Pendientes de carga o sin confirmar</option><option value="loaded">Cargadas</option><option value="pending-download">Pendientes de descarga o sin confirmar</option><option value="downloaded">Descargadas</option><option value="mismatch">Diferencias</option></>)}</Field>
    <button type="button" className="h-9 self-end rounded-lg border border-control bg-surface px-3 text-[13px] font-semibold text-muted hover:border-brand hover:text-brand" onClick={() => (Object.keys(empty) as (keyof Filters)[]).forEach(k => onChange(k, ''))}>Limpiar filtros</button>
  </div>;
}

function PurchaseSummary({ summary }: { summary: Data['summary'] }) {
  const stats = [
    { label: 'Transacciones', value: summary.total },
    { label: 'Cargadas', value: summary.loaded },
    { label: 'Pend. de carga', value: summary.pendingLoad },
    { label: 'Descargadas', value: summary.downloaded },
    { label: 'Pend. de descarga', value: summary.pendingDownload },
    { label: 'Diferencias', value: summary.mismatch },
  ];
  const chip = 'inline-flex items-baseline gap-1.5 whitespace-nowrap rounded-full border border-line bg-soft px-3 py-1 text-xs text-muted';
  return <div className="mx-5 mb-3 flex flex-wrap gap-2" aria-label="Resumen del control">
    {stats.map(stat => <span key={stat.label} className={chip}><strong className="text-sm font-bold tabular-nums text-ink">{stat.value.toLocaleString('es-AR')}</strong>{stat.label}</span>)}
    <span className={`${chip} border-dashed`}>Sin confirmar: carga <strong className="tabular-nums text-ink">{summary.unconfirmedLoad.toLocaleString('es-AR')}</strong> · descarga <strong className="tabular-nums text-ink">{summary.unconfirmedDownload.toLocaleString('es-AR')}</strong></span>
  </div>;
}

export function MendelPurchaseControl({ importRevision }: { importRevision: number }) {
  const [filters, setFilters] = useState(empty), [page, setPage] = useState(1), [data, setData] = useState<Data | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const requestVersion = useRef(0);
  const tableRef = useRef<HTMLDivElement>(null), railRef = useRef<HTMLDivElement>(null), railContentRef = useRef<HTMLDivElement>(null);
  const tableId = useId();
  const params = useCallback((exporting = false) => { const p = new URLSearchParams(); for (const [key,value] of Object.entries(filters)) if (value) p.set(key, value); p.set('page', String(page)); if (exporting) p.set('export', 'xlsx'); return p.toString(); }, [filters, page]);
  const load = useCallback(async () => { const version = ++requestVersion.current; setLoading(true); setError(''); try { const response = await fetch('/api/mendel/purchase-control?' + params(), { cache: 'no-store' }); if (!response.ok) throw new Error(); const result = await response.json() as Data; if (version === requestVersion.current) setData(result); } catch { if (version === requestVersion.current) setError('No se pudo cargar el control de compras.'); } finally { if (version === requestVersion.current) setLoading(false); } }, [params]);
  useEffect(() => { const timer = setTimeout(() => void load(), 250); return () => clearTimeout(timer); }, [load, importRevision]);
  useEffect(() => {
    const wrapper = tableRef.current, table = wrapper?.querySelector('table'), content = railContentRef.current;
    if (!wrapper || !table || !content) return;
    const updateWidth = () => { content.style.width = `${table.scrollWidth}px`; };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(table);
    return () => observer.disconnect();
  }, [data?.items.length]);
  const syncFromRail = () => { if (tableRef.current && railRef.current) tableRef.current.scrollLeft = railRef.current.scrollLeft; };
  const syncFromTable = () => { if (tableRef.current && railRef.current) railRef.current.scrollLeft = tableRef.current.scrollLeft; };
  const change = (key: keyof Filters, value: string) => { setFilters(previous => ({ ...previous, [key]: value })); setPage(1); };
  return <section className="mendel-table-card" aria-label="Control de compras Mendel">
    <div className="flex flex-col gap-3 px-5 pb-1 pt-5 sm:flex-row sm:items-center sm:justify-between">
      <div><span className="text-[11px] font-bold uppercase tracking-wider text-brand">Mendel · Intra</span><h2 className="mb-0.5 mt-0.5 text-xl font-bold leading-tight text-ink">Control de compras</h2><p className="m-0 text-[13px] text-muted">Filtrá y seguí cada transacción sin salir de esta pantalla.</p></div>
      <a className="button primary justify-center" href={'/api/mendel/purchase-control?' + params(true)}>Descargar Excel filtrado</a>
    </div>
    <PurchaseFilters filters={filters} options={data?.options} onChange={change} />
    {data && <PurchaseSummary summary={data.summary} />}
    {error && <p className="mx-5 mb-2 text-xs text-danger" role="alert">{error}</p>}{loading && <p className="mx-5 mb-2 text-xs text-muted" role="status">Actualizando control…</p>}
    <div className={s.tableNav}>
      <span className={s.tableNavLabel}><ArrowLeftRight size={14} /> Columnas</span>
      <div className={s.horizontalRail} ref={railRef} onScroll={syncFromRail} role="region" aria-label="Barra para desplazar la tabla hacia las columnas de la derecha" aria-controls={tableId} tabIndex={0} onKeyDown={event => { const rail = railRef.current; if (!rail) return; if (event.key === 'ArrowRight') rail.scrollBy({ left: 160 }); if (event.key === 'ArrowLeft') rail.scrollBy({ left: -160 }); if (event.key === 'Home') rail.scrollLeft = 0; if (event.key === 'End') rail.scrollLeft = rail.scrollWidth; }}>
        <div ref={railContentRef} className={s.horizontalRailContent} />
      </div>
      <span className={s.scrollHint}>Deslizá para ver las columnas de la derecha</span>
    </div>
    <div className={`mendel-table-wrap ${s.tableWrap}`} ref={tableRef} onScroll={syncFromTable} role="region" aria-label="Tabla de compras, desplazable horizontalmente" tabIndex={0}>
      <table id={tableId} className={s.table}><thead><tr><th>Fecha / zona</th><th>Número de factura</th><th>Compra</th><th>Comentario de Mendel</th><th>Observación de FNET</th><th>ID Mendel</th><th>Web Claro<br/>(debe cargar)</th><th>Cargada en Intra</th><th>Descargada en Intra</th><th>Estado</th></tr></thead><tbody>{data?.items.map(item => <MendelPurchaseRow key={`${item.transactionId}:${item.details.version}:${item.intra.eventId}:${item.intra.sourceHash}:${item.details.sourceInvoice}`} item={item} onSaved={updated => {setData(previous=>previous?{...previous,items:previous.items.map(p=>p.transactionId===updated.transactionId?updated:p)}:previous); void load();}} />)}</tbody></table>{data && data.items.length === 0 && <p className={s.empty}>No hay compras para estos filtros.</p>}
    </div>
    {data && data.summary.total > 50 && <div className="mendel-pagination"><button className="button secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</button><span>Página {page} de {Math.ceil(data.summary.total / 50)}</span><button className="button secondary" disabled={page * 50 >= data.summary.total} onClick={() => setPage(p => p + 1)}>Siguiente</button></div>}
  </section>;
}
