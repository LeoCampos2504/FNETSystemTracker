import { z } from 'zod';
import { normalizeSiteCode } from './fuel-reports';

export const sitePendingStatuses = ['ABIERTO', 'RESUELTO', 'DESCARTADO'] as const;
export type SitePendingStatus = (typeof sitePendingStatuses)[number];
export const sitePendingStatusLabels: Record<SitePendingStatus, string> = { ABIERTO: 'Pendiente', RESUELTO: 'Resuelto', DESCARTADO: 'Descartado' };

const clean = (max: number) => z.string().trim().max(max);

/** What a technician (or a coordinator) writes down: where, and what was left undone. */
export const sitePendingInputSchema = z.object({
  siteCode: clean(40).min(1),
  siteName: clean(160).optional().default(''),
  formCode: clean(16).optional().default('').transform(v => v.toUpperCase()).refine(v => v === '' || /^[A-Z]{2}-\d{2}-\d{5,6}$/.test(v)),
  description: clean(1000).min(3),
  zone: clean(80).optional().default(''),
});
export type SitePendingInput = z.infer<typeof sitePendingInputSchema>;

export const sitePendingResolveSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['RESUELTO', 'DESCARTADO', 'ABIERTO']),
  note: clean(500).optional().default(''),
});

export type SitePendingRow = {
  id: string; siteCode: string; siteName: string; zone: string; formCode: string | null; description: string; status: SitePendingStatus;
  reporterName: string; createdAt: string; resolvedAt: string | null; resolvedByName: string | null; resolutionNote: string; canManage: boolean;
};

/** A new Sytex form for a site that still has open pendings: the warning shown to technicians and coordinators. */
export type SitePendingAlert = {
  siteCode: string; siteName: string; formCode: string; formName: string; planDate: string | null; technicians: string;
  pendings: { id: string; description: string; createdAt: string; reporterName: string; source: 'APP' | 'SYTEX'; formCode: string | null }[];
};

export type SitePendingList = { rows: SitePendingRow[]; alerts: SitePendingAlert[]; zones: string[] };

/** Sites are matched without leading zeros (ST00078 = ST078); one form can list several sites. */
export function siteKeys(codes: string | null | undefined): string[] {
  return (codes ?? '').split(/[,;/\n]+/).map(c => c.trim()).filter(Boolean).map(normalizeSiteCode);
}

/** A form that is already approved, sent, in review or cancelled no longer needs the warning. */
export function formIsOpen(status: string | null | undefined): boolean {
  return !/aprobad|approved|complet|cancel|enviad|sent|revisi|review|rechaz|reject/i.test(status ?? '');
}
