'use client';

import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { Material } from '@/contracts/operations';
import type { invoiceBalances } from '@/lib/intra-transactions';
import { supplyDischarge, supplyDischargeLabels } from '@/lib/supply-discharge';
import { IntraEvidenceCell } from './intra-transaction-control';
import s from './operations.module.css';

const format = (quantity: number) => quantity.toLocaleString('es-AR', { maximumFractionDigits: 3 });

export function SupplyDischargeCell({ item, matched, candidates, hasReport, balances, stock }: {
  item: Material; matched: IntraTransaction[]; candidates: IntraTransaction[]; hasReport: boolean;
  balances: ReturnType<typeof invoiceBalances>; stock?: Record<string, number>;
}) {
  const { status, downloaded, remaining } = supplyDischarge(item, matched, candidates, hasReport);
  const evidenceOnly = item.review?.classification === 'INCLUIDO';
  const tone = status === 'complete' ? s.badgeOk : ['included', 'unavailable'].includes(status) ? s.badgeOff : s.badgeWait;
  return <div>
    <span className={s.badge + ' ' + tone}>{supplyDischargeLabels[status]}</span>
    {evidenceOnly && candidates.length + matched.length > 0 && <small>Incluido por contrato. Revisá el movimiento informado.</small>}
    {!evidenceOnly && matched.length > 0 && <small>
      {format(downloaded)} descargado{remaining !== null ? ' · ' + format(remaining) + ' pendiente' : ''}
    </small>}
    {matched.length > 0 && <>
      <small>{[...new Set(matched.map(row => row.invoice))].join(' · ')}</small>
      <IntraEvidenceCell rows={matched} expected={null} available={hasReport} balances={balances} stock={stock} detailsOnly/>
    </>}
    {candidates.length > 0 && <details>
      <summary>Ver {candidates.length} {candidates.length === 1 ? 'movimiento sin asignar' : 'movimientos sin asignar'}</summary>
      {candidates.map(row => <small key={row.row}>{row.invoice} · {row.site} · {row.product} · {format(row.used)} · {row.status}{row.duplicate ? ' · renglón repetido' : ''}</small>)}
    </details>}
  </div>;
}
