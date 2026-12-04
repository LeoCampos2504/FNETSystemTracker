import type { IntraTransaction } from '@/contracts/intra-transactions';
import type { SiteFuelLoad } from '@/contracts/operations';
import { milli } from './intra-stock';

export function fuelDischarge(load: SiteFuelLoad, moves: IntraTransaction[], report: boolean, ambiguous: boolean) {
  const excel = moves.filter(row => row.downloaded && !row.duplicate).reduce((sum, row) => sum + milli(row.used), 0);
  const physical = load.liters === null ? null : milli(load.liters);
  const uncertain = ambiguous || load.possibleDuplicate ||
    (excel > 0 && (physical === null || excel > physical)) || moves.some(row => row.adjustment !== 0);
  const review = uncertain || !!load.downloadReview?.changed;
  const listing = !report || uncertain ? 'unknown'
    : excel > 0 ? excel === physical ? 'downloaded' : 'partial'
    : moves.length ? 'listed' : load.link ? 'unlisted' : 'unknown';
  const pending = report && !review && physical !== null && !load.downloadReview?.ok ? (physical - excel) / 1000 : null;
  return {
    listing,
    excel: excel / 1000,
    pending,
    status: review ? 'review' : report && physical !== null && excel > 0 && excel === physical ? 'downloaded'
      : load.downloadReview?.ok ? 'manual' : !report ? 'unknown'
      : excel > 0 ? 'partial' : 'pending',
  } as const;
}
