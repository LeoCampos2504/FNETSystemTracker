import type { IntraUsageReport } from '@/contracts/intra-transactions';
import type { getPrismaClient } from '../prisma';

export const intraUsageResource = 'intra:usage-report:v1';
export const intraUsageEvent = 'INTRA_USAGE_REPORT';
type Reader = Pick<ReturnType<typeof getPrismaClient>, '$queryRaw'>;

/** Last imported Intra "Insumos" export, kept in the audit log like the transaction listing. */
export async function latestIntraUsage(db: Reader) {
  const [row] = await db.$queryRaw<{ detail: IntraUsageReport }[]>`SELECT detail FROM ops_events WHERE resource_key=${intraUsageResource} AND action=${intraUsageEvent} ORDER BY created_at DESC,id DESC LIMIT 1`;
  return row?.detail ?? null;
}
