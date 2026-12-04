'use client';

import { useMemo, useState } from 'react';
import type { IntraTransaction } from '@/contracts/intra-transactions';
import { fold } from '@/lib/filters';
import { transactionInvoiceKey } from '@/lib/intra-transactions';
import { milli } from '@/lib/intra-stock';
import { fuelDischarge } from '@/lib/fuel-discharge';
import type { SiteFuelLoad } from '@/contracts/operations';
import type { useIntraTransactions } from './intra-transaction-control';
import s from './operations.module.css';
import c from './site-control.module.css';

export type FuelIntra = ReturnType<typeof useIntraTransactions>;
export const fuelDischargeLabels = {
  downloaded: 'Descargado según Intra',
  manual: 'Descargado · OK manual',
  partial: 'Descarga parcial',
  pending: 'Pendiente · sin descarga en listado',
  review: 'Revisar cruce o cantidad',
  unknown: 'Sin listado disponible',
};
const number = (value: number) => value.toLocaleString('es-AR', { maximumFractionDigits: 3 });
const liters = (value: number) => number(value) + ' L';
const date = (value: string) => value.split('-').reverse().join('/');
const tone = { downloaded: c.dischargeOk, manual: c.dischargeOk, pending: c.dischargePending, partial: c.dischargePending, review: c.dischargeReview, unknown: c.dischargeUnknown };

export function FuelDischargeDetail({ load, intra }: { load: SiteFuelLoad; intra?: FuelIntra }) {
  const moves = intra?.bySource.get(load.id) ?? [];
  const state = fuelDischarge(load, moves, !!intra?.data?.report, !!intra?.reviewSources.has(load.id));
  const groups = new Map<string, IntraTransaction[]>();
  for (const move of moves) {
    const key = transactionInvoiceKey(move), group = groups.get(key) ?? [];
    group.push(move);
    groups.set(key, group);
  }
  const formMoves = new Map<string, IntraTransaction[]>();
  for (const move of intra?.byFormEvidence.get(load.id) ?? []) {
    const key = transactionInvoiceKey(move), group = formMoves.get(key) ?? [];
    group.push(move);
    formMoves.set(key, group);
  }
  const status = state.status === 'review' && formMoves.size ? 'Factura en el FO · revisar asignación'
    : state.status === 'unknown' && !intra ? 'Cruce disponible en Administración'
    : state.status === 'unknown' && intra?.error ? 'Cruce no disponible'
    : fuelDischargeLabels[state.status];
  return <div className={c.discharge}>
    <span className={c.dischargeBadge + ' ' + tone[state.status]}>{status}</span>
    {moves.length > 0 && <small><b>{liters(state.excel)}</b> descargados para esta carga</small>}
    {state.pending !== null && state.pending > 0 && <small><b>{liters(state.pending)}</b> pendientes según el cruce</small>}
    {[...groups].map(([key, group]) => {
      const balance = intra?.balances.get(key), stock = intra?.data?.stock?.[key];
      const total = group.filter(move => move.downloaded && !move.duplicate).reduce((sum, move) => sum + milli(move.used), 0) / 1000;
      return <details key={key} className={c.invoiceLine}>
        <summary><b>{group[0].invoice}</b> · {liters(total)} en este sitio</summary>
        <small>{group[0].product} · {group[0].scope}</small>
        {group.map(move => <small key={move.row}>{date(move.date)} · {liters(move.used)} · {move.status}</small>)}
        <small>Saldo estimado de la factura: {balance?.remaining == null ? 'Revisar' : liters(balance.remaining)}</small>
        {stock !== undefined && <small>Stock informado por Intra: {liters(stock)}</small>}
      </details>;
    })}
    {[...formMoves].map(([key, group]) => {
      const confirmed = group.filter(move => move.downloaded && !move.duplicate);
      const total = confirmed.reduce((sum, move) => sum + milli(move.used), 0) / 1000;
      const balance = intra?.balances.get(key)?.remaining;
      return <details key={key} className={c.invoiceLine}>
        <summary><b>{group[0].invoice}</b> · {confirmed.length ? liters(total) + ' en el FO' : 'Descarga a revisar'}</summary>
        <small>Movimiento del mismo formulario y sitio, pendiente de asignar a una carga.</small>
        {group.map(move => <small key={move.row}>{date(move.date)} · {liters(move.used)} · {move.status}{move.duplicate ? ' · repetido en el listado' : ''}</small>)}
        <small>Saldo estimado de la factura: {balance == null ? 'Revisar' : liters(balance)}</small>
      </details>;
    })}
    {load.downloadReview?.ok && state.status !== 'downloaded' && <small>Descarga confirmada manualmente. La factura y los litros de Intra se actualizan al importar el próximo listado.</small>}
  </div>;
}

export function FuelInvoiceStock({ intra, zones }: { intra: FuelIntra; zones: Set<string> }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState('available');
  const invoices = useMemo(() => {
    const entries = new Map<string, IntraTransaction>();
    for (const row of intra.data?.report?.rows ?? []) {
      const key = transactionInvoiceKey(row), current = entries.get(key);
      if (!current || row.date > current.date) entries.set(key, row);
    }
    return [...entries].map(([key, row]) => ({
      key, row, balance: intra.balances.get(key), stock: intra.data?.stock?.[key],
    })).sort((a, b) => a.row.date.localeCompare(b.row.date) || a.row.invoice.localeCompare(b.row.invoice));
  }, [intra.data, intra.balances]);
  if (!intra.data?.report) return null;
  const found = invoices.filter(({ row, balance, stock }) => (!zones.size || zones.has(row.operation))
    && fold([row.invoice, row.product, row.scope].join(' ')).includes(fold(query))
    && (mode === 'all' || (mode === 'available' ? (stock ?? balance?.remaining ?? 0) > 0 : stock === undefined && balance?.remaining == null)));
  const pages = Math.max(1, Math.ceil(found.length / 15)), current = Math.min(page, pages);
  return <details className={s.card}>
    <summary><b>Facturas de combustible y saldo</b></summary>
    <p className={s.note}>Consultá el producto y la región antes de elegir factura. El saldo estimado sale del listado y el stock informado corresponde al Excel de stock. El OK manual no modifica esos archivos.</p>
    <div className={s.toolbar}>
      <label>Factura, región o producto<input value={query} onChange={event => { setQuery(event.target.value); setPage(1); }}/></label>
      <label>Saldo<select value={mode} onChange={event => { setMode(event.target.value); setPage(1); }}><option value="available">Con saldo</option><option value="review">Para revisar</option><option value="all">Todas</option></select></label>
    </div>
    <div className={s.tableWrap}><table className={s.compact}>
      <thead><tr><th>Factura y región</th><th>Último movimiento</th><th>Facturados</th><th>Descargados en el listado</th><th>Saldo estimado</th><th>Stock informado</th></tr></thead>
      <tbody>{found.slice((current - 1) * 15, current * 15).map(({ key, row, balance, stock }) => <tr key={key}>
        <td><b>{row.invoice}</b><small>{row.product} · {row.scope}</small></td><td>{date(row.date)}</td>
        <td>{balance?.billed == null ? 'Revisar' : liters(balance.billed)}</td>
        <td>{balance?.remaining == null ? 'Revisar' : liters(balance.downloaded)}</td>
        <td>{balance?.remaining == null ? 'Revisar' : liters(balance.remaining)}</td><td>{stock === undefined ? 'Sin dato' : liters(stock)}</td>
      </tr>)}</tbody>
    </table></div>
    {!found.length && <p className={s.note}>No hay facturas para estos filtros.</p>}
    {pages > 1 && <div className={s.pager}><button type="button" disabled={current <= 1} onClick={() => setPage(current - 1)}>Anterior</button><span>{found.length} registros · {current} de {pages}</span><button type="button" disabled={current >= pages} onClick={() => setPage(current + 1)}>Siguiente</button></div>}
  </details>;
}
