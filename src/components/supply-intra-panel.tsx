'use client';

import { useMemo, useState } from 'react';
import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { Material } from '@/contracts/operations';
import { fold } from '@/lib/filters';
import { transactionInvoiceKey } from '@/lib/intra-transactions';
import { milli } from '@/lib/intra-stock';
import { stockCandidates, supplyDischargeLabels, type SupplyDischargeStatus } from '@/lib/supply-discharge';
import { materialProject, supplyReviewInput } from '@/lib/supply-review';
import { Feedback, notifySessionExpired, opCall, useOperation } from './operations-common';
import type { useIntraTransactions } from './intra-transaction-control';
import s from './operations.module.css';

type Intra = ReturnType<typeof useIntraTransactions>;
const number = (value: number) => value.toLocaleString('es-AR', { maximumFractionDigits: 3 });
const date = (value: string) => value.slice(0, 10).split('-').reverse().join('/');
const tones: Record<SupplyDischargeStatus, string> = {
  downloaded: s.badgeOk, manual: s.badgeOk, included: s.badgeOff, undefined: s.badgeWait, partial: s.badgeWait,
  suggested: s.badgeWait, review: s.badgeWait, pending: s.badgeWait, unknown: s.badgeWait,
};

/** Badge plus the listing movements behind it: linked by the Sytex link, or proposed by site and material. */
export function SupplyDischargeCell({ status, moves, suggested, intra }: { status: SupplyDischargeStatus; moves: IntraTransaction[]; suggested: IntraTransaction[]; intra: Intra }) {
  const groups = (rows: IntraTransaction[]) => {
    const found = new Map<string, IntraTransaction[]>();
    for (const row of rows) found.set(transactionInvoiceKey(row), [...found.get(transactionInvoiceKey(row)) ?? [], row]);
    return [...found];
  };
  const list = (rows: IntraTransaction[], hint: string) => groups(rows).map(([key, group]) => {
    const used = group.filter(row => row.downloaded && !row.duplicate).reduce((sum, row) => sum + milli(row.used), 0) / 1000;
    const remaining = intra.data?.stock?.[key] ?? intra.balances.get(key)?.remaining;
    return <details key={key}>
      <summary><b>{group[0].invoice}</b> · {number(used)} {hint}</summary>
      {group.map(row => <small key={row.row}>{date(row.date)} · {row.site} · {number(row.used)} · {row.status}{row.duplicate ? ' · repetido en el listado' : ''}</small>)}
      <small>Saldo de la factura: {remaining == null ? 'Revisar' : number(remaining)}</small>
    </details>;
  });
  return <div>
    <span className={s.badge + ' ' + tones[status]}>{supplyDischargeLabels[status]}</span>
    {list(moves, 'descargados para este formulario')}
    {list(suggested, 'en el mismo sitio · sin link al formulario')}
  </div>;
}

/** Invoice and manual OK on the row itself, as in Compras Mendel and Combustible. */
export function SupplyOkCell({ item, status, invoice, onSaved }: { item: Material; status: SupplyDischargeStatus; invoice: string; onSaved: () => void }) {
  const op = useOperation();
  const [value, setValue] = useState(invoice);
  if (status === 'included') return <small>No va a Intra</small>;
  if (status === 'downloaded') return <><strong>✓ Intra</strong>{invoice && <small>{invoice}</small>}</>;
  if (!materialProject(item)) return <small>Asigná el proyecto en Revisar</small>;
  if (item.quantity === null) return <small>Falta la cantidad de Sytex · usar Revisar</small>;
  const save = (downloaded: boolean) => op.run(async () => {
    await opCall('/api/operations', { action: 'review', ...supplyReviewInput(item, 'NO_INCLUIDO', downloaded, downloaded ? value : item.review?.invoiceNumber ?? '') });
    onSaved();
  });
  if (status === 'manual') return <div>
    <button type="button" className={s.primary} aria-pressed="true" disabled={op.busy} onClick={() => void save(false)} title="Quitar el OK manual">✓ OK manual</button>
    <small>{item.review?.invoiceNumber}</small>
    {op.error && <small role="alert">{op.error}</small>}
  </div>;
  return <form onSubmit={e => { e.preventDefault(); if (!value.trim()) return; void save(true); }}>
    <input aria-label={`Factura de ${item.description} en ${item.formulario}`} placeholder="Factura" size={14} maxLength={200} value={value} onChange={e => setValue(e.target.value)} required />
    <button type="submit" disabled={op.busy || !value.trim()} aria-pressed="false">{op.busy ? 'Guardando…' : 'OK descarga'}</button>
    {op.error && <small role="alert">{op.error}</small>}
  </form>;
}

/** Invoices with stock left in Intra and the insumos still to download that could use it. */
export function SupplyStockSearch({ intra, items, statusOf, zones, onOpen }: { intra: Intra; items: Material[]; statusOf: (item: Material) => SupplyDischargeStatus; zones: Set<string>; onOpen: (formulario: string) => void }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const invoices = useMemo(() => {
    const latest = new Map<string, IntraTransaction>();
    for (const row of intra.data?.report?.rows ?? []) {
      const key = transactionInvoiceKey(row), current = latest.get(key);
      if (!current || row.date > current.date) latest.set(key, row);
    }
    return [...latest].map(([key, row]) => ({ key, row, bought: intra.data?.purchaseDates?.[key] ?? null, remaining: intra.data?.stock?.[key] ?? intra.balances.get(key)?.remaining ?? null }))
      .filter(entry => entry.remaining !== null && entry.remaining > 0)
      .sort((a, b) => a.row.date.localeCompare(b.row.date) || a.row.invoice.localeCompare(b.row.invoice));
  }, [intra.data, intra.balances]);
  if (!intra.data?.report) return null;
  const found = invoices.filter(({ row }) => (!zones.size || zones.has(row.operation)) && fold([row.invoice, row.product, row.scope].join(' ')).includes(fold(query)));
  const pages = Math.max(1, Math.ceil(found.length / 10)), current = Math.min(page, pages);
  return <details className={s.card}>
    <summary><b>Buscar dónde descargar stock de Intra</b> · {found.length} facturas con saldo</summary>
    <p className={s.note}>Para cada factura con saldo se proponen los insumos todavía sin descargar de la misma zona y el mismo material, con fecha igual o posterior a la compra (factura del Excel de stock de Intra o compra en Mendel), del más antiguo al más nuevo. Verificá el formulario antes de cargarlo en Intra.</p>
    <div className={s.toolbar}><input aria-label="Buscar factura o material con saldo" placeholder="Factura o material…" size={36} value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} /></div>
    <div className={s.tableWrap}><table className={s.compact}>
      <thead><tr><th>Factura · material</th><th>Saldo en Intra</th><th>Insumos sugeridos</th></tr></thead>
      <tbody>{found.slice((current - 1) * 10, current * 10).map(({ key, row, bought, remaining }) => {
        const candidates = stockCandidates(row, items, statusOf, bought?.date);
        return <tr key={key}>
          <td><strong>{row.invoice}</strong><small>{row.product} · {row.operation}</small><small>{bought ? 'Compra ' + date(bought.date) + (bought.source === 'MENDEL' ? ' · según Mendel' : ' · según Intra') : 'Fecha de compra desconocida: se muestran todos'}</small><small>Último movimiento {date(row.date)}</small></td>
          <td className={s.nowrap}><strong>{number(remaining ?? 0)}</strong></td>
          <td>{candidates.length ? candidates.slice(0, 5).map(({ item, status }) =>
            <small key={item.key}><button type="button" onClick={() => onOpen(item.formulario)}>{item.formulario}</button> · {item.siteCode} · {item.quantity ?? '—'} · {date(item.editedAt || item.syncedAt)} · {supplyDischargeLabels[status]}</small>)
            : <small>Sin insumos pendientes con este material en la zona. Puede ser stock en manos de un técnico.</small>}
            {candidates.length > 5 && <small>y {candidates.length - 5} más: buscá el material en la tabla.</small>}</td>
        </tr>;
      })}</tbody>
    </table></div>
    {!found.length && <p>No hay facturas con saldo para este filtro.</p>}
    {pages > 1 && <div className={s.pager}><button disabled={current <= 1} onClick={() => setPage(current - 1)}>Anterior</button><span>Página {current} de {pages}</span><button disabled={current >= pages} onClick={() => setPage(current + 1)}>Siguiente</button></div>}
  </details>;
}

type UsagePreview = { count: number; fuel: number; downloaded: number; duplicates: number; from: string; to: string; previous: string };
const usageErrors: Record<string, string> = {
  INTRA_USAGE_HEADERS: 'Elegí el Excel "Insumos" de Intra: necesita las columnas F. Factura, Factura, F. Carga, F. Uso, Producto, Region, CellID, Cant.Fact., Cant.Usada y Estado.',
  INTRA_TRANSACTION_ROW: 'El Excel está vacío o tiene un renglón incompleto. Revisá los datos del archivo.',
  INTRA_NUMBER_INVALID: 'Hay una cantidad inválida en el Excel.',
  INTRA_DATE_INVALID: 'Hay una fecha inválida en el Excel.',
  INTRA_TRANSACTION_LIMIT: 'El Excel supera el límite de 20.000 renglones.',
  INTRA_FILE_TOO_LARGE: 'El archivo supera el límite de 10 MB.',
  INTRA_FILE_INVALID: 'Usá el XLSX tal como lo baja Intra: una sola hoja, sin fórmulas.',
  STALE_VERSION: 'Se importó otro Excel mientras revisabas este. Volvé a revisarlo.',
  UNAUTHENTICATED: 'Tu sesión venció.',
  FORBIDDEN: 'Solo Administración puede importar este Excel.',
};

/** Import of the Intra "Insumos" export: purchase date of each invoice and every use since January. */
export function IntraUsageImport({ control }: { control: Intra }) {
  const op = useOperation();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<UsagePreview | null>(null);
  const usage = control.data?.usage;
  function upload(action: 'preview' | 'import') {
    if (!file) return;
    void op.run(async () => {
      const response = await fetch('/api/operations/intra-usage?action=' + action, {
        method: 'POST', body: file,
        headers: { 'x-file-name': encodeURIComponent(file.name), 'x-intra-previous': preview?.previous ?? '' },
      });
      if (response.status === 401) notifySessionExpired();
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (result.code === 'STALE_VERSION') setPreview(null);
        throw new Error(usageErrors[result.code] ?? 'No se pudo procesar el Excel de Insumos.');
      }
      if (action === 'preview') setPreview(result as UsagePreview);
      else {
        setPreview(null);
        control.refresh();
        op.setSuccess(result.saved ? 'Excel guardado. Actualizando el cruce.' : 'Este Excel ya estaba guardado.');
      }
    });
  }
  return <details className={s.card}>
    <summary><strong>Excel &quot;Insumos&quot; de Intra</strong>{usage ? ` · ${usage.fileName} · usos del ${date(usage.from)} al ${date(usage.to)}` : ' · sin importar'}</summary>
    <p className={s.note}>Trae la fecha de compra de cada factura y todos los usos desde enero, también los anteriores al listado de transacciones. No trae el link al formulario: sus usos se proponen por sitio, material y fecha como &quot;Posible descarga · confirmar&quot;.</p>
    <div className={s.toolbar}>
      <label>Archivo XLSX<input type="file" accept=".xlsx" disabled={op.busy} onChange={event => { setFile(event.target.files?.[0] ?? null); setPreview(null); }}/></label>
      <button type="button" disabled={!file || op.busy} onClick={() => upload('preview')}>{op.busy && !preview ? 'Revisando…' : 'Revisar Excel'}</button>
    </div>
    {preview && <p>{number(preview.count)} usos del {date(preview.from)} al {date(preview.to)} · {number(preview.fuel)} de combustible · {number(preview.downloaded)} descargados o aprobados · {number(preview.duplicates)} renglones repetidos. <button className={s.primary} type="button" disabled={op.busy} onClick={() => upload('import')}>Guardar Excel</button></p>}
    <Feedback error={op.error} success={op.success}/>
  </details>;
}
