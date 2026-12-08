'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { IntraTransaction, IntraTransactionResult } from '@/contracts/intra-transactions';
import { fold } from '@/lib/filters';
import { milli } from '@/lib/intra-stock';
import { invoiceBalances, transactionInvoiceKey } from '@/lib/intra-transactions';
import { Feedback, notifySessionExpired, opCall, useOperation } from './operations-common';
import s from './operations.module.css';

type Kind = 'fuel' | 'material';
type Preview = { count: number; fuel: number; downloaded: number; duplicates: number; previous: string };
const endpoint = '/api/operations/intra-transactions';
const errors: Record<string, string> = {
  INTRA_TRANSACTION_HEADERS: 'Elegí el Listado de transacciones de Intra. Este archivo necesita las columnas Factura, Tarea, Cant. Fact., Cant. Usada y Estado.',
  INTRA_TRANSACTION_ROW: 'El listado está vacío o tiene un renglón incompleto. Revisá los datos del archivo.',
  INTRA_NUMBER_INVALID: 'Hay una cantidad inválida. Revisá las columnas de cantidad del archivo.',
  INTRA_DATE_INVALID: 'Hay una fecha inválida en el listado.',
  INTRA_TRANSACTION_LIMIT: 'El listado supera el límite de 5.000 movimientos.',
  INTRA_FILE_TOO_LARGE: 'El archivo supera el límite de 2 MB.',
  INTRA_FILE_INVALID: 'Usá un XLSX de una sola hoja, sin fórmulas.',
  STALE_VERSION: 'Se importó otro listado mientras revisabas este. Volvé a generar la vista previa.',
  UNAUTHENTICATED: 'Tu sesión venció.',
  FORBIDDEN: 'Solo Administración puede importar el listado.',
};
const format = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 3 });
const quantity = (n: number, row: IntraTransaction) => format(n) + (row.fuel || /\blitros?\b/.test(fold(row.product)) ? ' L' : ' u.');

export function useIntraTransactions(kind: Kind, enabled: boolean, sourceVersion: unknown) {
  const [data, setData] = useState<IntraTransactionResult | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [settled, setSettled] = useState<{ revision: number; sourceVersion: unknown; kind: Kind } | null>(null);
  const updating = enabled && (settled?.revision !== revision || settled?.kind !== kind || settled?.sourceVersion !== sourceVersion);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    opCall<IntraTransactionResult>(endpoint + '?kind=' + kind)
      .then(next => { if (active) { setData(next); setError(''); } })
      .catch(cause => { if (active) { setData(null); setError(cause.message); } })
      .finally(() => { if (active) setSettled({ revision, sourceVersion, kind }); });
    return () => { active = false; };
  }, [kind, enabled, revision, sourceVersion]);
  const { bySource, byFormEvidence } = useMemo(() => {
    const bySource = new Map<string, IntraTransaction[]>();
    const byFormEvidence = new Map<string, IntraTransaction[]>();
    for (const row of data?.report?.rows ?? []) {
      const link = data?.links[row.row];
      if (link) {
        const group = bySource.get(link.id) ?? [];
        group.push(row);
        bySource.set(link.id, group);
      }
      for (const id of data?.formEvidence?.[row.row] ?? []) {
        const group = byFormEvidence.get(id) ?? [];
        group.push(row);
        byFormEvidence.set(id, group);
      }
    }
    return { bySource, byFormEvidence };
  }, [data]);
  const balances = useMemo(() => invoiceBalances(data?.report?.rows ?? []), [data]);
  const reviewSources = useMemo(() => new Set(data?.reviewSources ?? []), [data]);
  return { data, error, updating, bySource, byFormEvidence, balances, reviewSources, refresh: () => setRevision(n => n + 1) };
}

type Transactions = ReturnType<typeof useIntraTransactions>;

export function IntraEvidenceCell({ rows, expected, available, balances, stock, ambiguous = false, reportOnly = false, detailsOnly = false }: {
  rows?: IntraTransaction[]; expected: number | null; available: boolean; balances: Transactions['balances']; stock?: Record<string, number>; ambiguous?: boolean; reportOnly?: boolean; detailsOnly?: boolean;
}) {
  if (!rows?.length) return <small>{ambiguous ? 'Cruce dudoso · revisar listado' : available ? 'Sin coincidencia en el listado' : 'Sin listado de Intra'}</small>;
  const downloaded = rows.filter(row => row.downloaded && !row.duplicate).reduce((sum, row) => sum + milli(row.used), 0);
  const wanted = expected === null ? null : milli(expected);
  let status = 'Sin descarga confirmada';
  if (downloaded > 0) status = wanted === null ? 'Descarga informada' : downloaded === wanted ? 'Descargado en Intra' : downloaded < wanted ? 'Descarga parcial' : 'Revisar diferencia';
  const byInvoice = new Map<string, IntraTransaction[]>();
  for (const row of rows) {
    const key = transactionInvoiceKey(row), group = byInvoice.get(key) ?? [];
    group.push(row);
    byInvoice.set(key, group);
  }
  return <div>
    {!detailsOnly && <><strong>{reportOnly ? "Evidencia del Excel" : ambiguous ? "Cruce incompleto · revisar" : status}</strong>
    {downloaded > 0 && <small>{quantity(downloaded / 1000, rows[0])} descargados según Excel</small>}</>}
    <details><summary>{rows.length === 1 ? rows[0].invoice : `Ver ${rows.length} movimientos`}</summary>
      {[...byInvoice].map(([key, moves]) => {
        const first = moves[0];
        const covered = moves.filter(row => row.downloaded && !row.duplicate).reduce((sum, row) => sum + milli(row.used), 0);
        const balance = balances.get(key)?.remaining, availableStock = stock?.[key];
        return <div key={key}>
          <small><b>{first.invoice}</b> · {quantity(covered / 1000, first)} descargados para este registro</small>
          {moves.map(row => <small key={row.row}>{row.date.split('-').reverse().join('/')} · {row.site} · {quantity(row.used, row)} · {row.status}</small>)}
          <small>Saldo estimado por factura: {balance == null ? 'Revisar' : quantity(balance, first)}</small>
          {availableStock != null && <small>Disponible según Excel de stock: {quantity(availableStock, first)}</small>}
        </div>;
      })}
    </details>
  </div>;
}

export function IntraTransactionControl({ control, inline = false }: { control: Transactions; inline?: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const op = useOperation();
  const { data, balances } = control;
  const panel = useRef<HTMLDetailsElement>(null);
  const [opened, setOpened] = useState(false);
  const rows = data?.report?.rows ?? [];
  const [showMovements, setShowMovements] = useState(false);
  const ambiguous = new Set(data?.ambiguous ?? []);
  const filtered = opened && (!inline || showMovements) ? rows.filter(row => {
    const found = data?.links[row.row];
    return (!filter || (filter === 'review' ? !found : filter === 'downloaded' ? row.downloaded : !row.downloaded))
      && fold([row.invoice, row.product, row.site, row.cell, row.scope, found?.formCode, row.status].join(' ')).includes(fold(query));
  }) : [];
  const pages = Math.max(1, Math.ceil(filtered.length / 30));
  const current = Math.min(page, pages);

  function upload(action: 'preview' | 'import') {
    if (!file) return;
    void op.run(async () => {
      const response = await fetch(endpoint + '?action=' + action, {
        method: 'POST', body: file,
        headers: { 'x-file-name': encodeURIComponent(file.name), 'x-intra-previous': preview?.previous ?? '' },
      });
      if (response.status === 401) notifySessionExpired();
      const result = await response.json();
      if (!response.ok) {
        if (result.code === 'STALE_VERSION') setPreview(null);
        throw new Error(errors[result.code] ?? 'No se pudo procesar el listado de transacciones.');
      }
      if (action === 'preview') setPreview(result as Preview);
      else {
        setPreview(null);
        control.refresh();
        if (inline && panel.current) panel.current.open = false;
        op.setSuccess(result.saved ? 'Listado guardado. Actualizando el cruce con Sytex.' : 'Este listado ya estaba guardado.');
      }
    });
  }

  return <details className={s.card} ref={panel} onToggle={event => setOpened(event.currentTarget.open)}>
    <summary><strong>{inline ? 'Importar listado de Intra' : 'Listado de transacciones de Intra'}</strong>{data?.report && ` · ${data.report.fileName}`}</summary>
    <p className={s.note}>Importá el Excel para ver facturas, cantidades y estados. Se muestra el último listado guardado. Una fila ausente solo indica que no está en ese archivo.</p>
    <div className={s.toolbar}>
      <label>Archivo XLSX<input type="file" accept=".xlsx" disabled={op.busy} onChange={event => { setFile(event.target.files?.[0] ?? null); setPreview(null); }}/></label>
      <button type="button" disabled={!file || op.busy} onClick={() => upload('preview')}>Revisar Excel</button>
      <button type="button" disabled={op.busy} onClick={control.refresh}>Actualizar cruce</button>
    </div>
    {preview && <p>{preview.count} movimientos · {preview.fuel} de combustible · {preview.downloaded} figuran descargados · {preview.duplicates} renglones repetidos para revisar. <button className={s.primary} type="button" disabled={op.busy} onClick={() => upload('import')}>Guardar listado</button></p>}
    <Feedback error={op.error || control.error} success={op.success}/>
    {inline && data?.report && <button type="button" aria-expanded={showMovements} onClick={() => setShowMovements(value => !value)}>{showMovements ? 'Ocultar' : 'Ver'} movimientos del Excel</button>}
    {opened && data?.report && (!inline || showMovements) && <>
      <div className={s.toolbar}>
        <label>Buscar<input value={query} placeholder="Factura, sitio, producto o FO" onChange={event => { setQuery(event.target.value); setPage(1); }}/></label>
        <label>Estado<select value={filter} onChange={event => { setFilter(event.target.value); setPage(1); }}>
          <option value="">Todos</option><option value="review">Cruce pendiente</option><option value="downloaded">Figura descargado</option><option value="other">Rechazos y otros estados</option>
        </select></label>
      </div>
      <p className={s.note}>Saldo del listado = cantidad facturada menos descargada por factura, producto y región. Si hay datos incompatibles, duplicados o ajustes, el saldo queda para revisión.</p>
      <div className={s.tableWrap}><table className={s.compact}>
        <thead><tr><th>Factura</th><th>Sitio y Sytex</th><th>Movimiento</th><th>Estado en el Excel</th><th>Saldo estimado / stock</th></tr></thead>
        <tbody>{filtered.slice((current - 1) * 30, current * 30).map(row => {
          const link = data.links[row.row], balance = balances.get(transactionInvoiceKey(row));
          return <tr key={row.row}>
            <td><strong>{row.invoice}</strong><small>{row.product}</small></td>
            <td><strong>{row.site}</strong><small>{row.scope}</small>
              {row.link && <a href={row.link} target="_blank" rel="noopener noreferrer">{link?.formCode ?? 'Abrir Sytex'} ↗</a>}
              {!link && <small>{ambiguous.has(row.row) ? 'Coincidencia dudosa' : 'Sin cruce confirmado'}</small>}
            </td>
            <td>{quantity(row.used, row)}<small>{row.date.split('-').reverse().join('/')}</small></td>
            <td>{row.status}{row.duplicate && <small>Fila repetida · fuera del total</small>}</td>
            <td>{balance?.remaining == null ? 'Revisar' : quantity(balance.remaining, row)}<small>{balance?.billed == null ? 'Cantidad facturada variable' : quantity(balance.billed, row) + ' facturados'}</small>
              {balance?.remaining != null && <small>{quantity(balance.downloaded, row)} descargados en la factura</small>}
              {data.stock?.[transactionInvoiceKey(row)] != null && <small>Disponible según Excel de stock: {quantity(data.stock[transactionInvoiceKey(row)], row)}</small>}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {!filtered.length && <p className={s.note}>No hay movimientos para estos filtros.</p>}
      {pages > 1 && <div className={s.pager}><button type="button" disabled={current <= 1} onClick={() => setPage(current - 1)}>Anterior</button><span>{filtered.length} movimientos · {current} de {pages}</span><button type="button" disabled={current >= pages} onClick={() => setPage(current + 1)}>Siguiente</button></div>}
    </>}
  </details>;
}
