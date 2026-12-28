import { z } from 'zod';

/** Fuel loads reported by technicians from the field (replaces the WhatsApp photo group). */
export const FUEL_TYPES = ['DIESEL_500', 'INFINIA_DIESEL', 'NAFTA_SUPER', 'NAFTA_INFINIA', 'OTRO'] as const;
export const FUEL_OPERATIONS = ['GENERADOR', 'VEHICULO', 'BIDON'] as const;
export const FUEL_PAYMENTS = ['YPF_RUTA', 'MENDEL', 'EFECTIVO', 'TARJETA', 'OTRO'] as const;
export const FUEL_STATUSES = ['PENDIENTE', 'OK', 'OBSERVADA', 'ANULADA'] as const;
export type FuelStatus = typeof FUEL_STATUSES[number];

export const fuelTypeLabels: Record<typeof FUEL_TYPES[number], string> = { DIESEL_500: 'Diésel 500', INFINIA_DIESEL: 'Infinia Diésel', NAFTA_SUPER: 'Nafta Súper', NAFTA_INFINIA: 'Nafta Infinia', OTRO: 'Otro' };
export const fuelOperationLabels: Record<typeof FUEL_OPERATIONS[number], string> = { GENERADOR: 'Generador', VEHICULO: 'Vehículo (camioneta)', BIDON: 'BIM (tanque de la camioneta)' };
export const fuelPaymentLabels: Record<typeof FUEL_PAYMENTS[number], string> = { YPF_RUTA: 'YPF Ruta', MENDEL: 'Mendel', EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', OTRO: 'Otro' };
export const fuelStatusLabels: Record<FuelStatus, string> = { PENDIENTE: 'Pendiente de revisión', OK: 'Revisada OK', OBSERVADA: 'Observada', ANULADA: 'Anulada' };

const clean = (max: number) => z.string().trim().max(max).refine(v => !/[\u0000-\u001f]/.test(v), 'Texto inválido');
const optional = (max: number) => clean(max).transform(v => v || null).nullable().optional().transform(v => v ?? null);

/** Argentine plates: AB123CD (Mercosur) or ABC123 (previous format). */
export function normalizePlate(value: string) { return value.toUpperCase().replace(/[^A-Z0-9]/g, ''); }
export const isValidPlate = (plate: string) => /^(?:[A-Z]{2}\d{3}[A-Z]{2}|[A-Z]{3}\d{3})$/.test(plate);
/** Ticket numbers are compared without separators, leading zeros or all-zero blocks ("0000-00000427" = "0427"). */
export function ticketKey(value: string | null) {
  if (!value) return null;
  const parts = value.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).map(p => /^\d+$/.test(p) ? p.replace(/^0+(?=\d)/, '') : p).filter(p => p !== '0');
  return parts.length ? parts.join('-').slice(0, 40) : null;
}
/** Site codes are compared without leading zeros: ST00078 = ST078. */
export function normalizeSiteCode(value: string) {
  const v = value.toUpperCase().replace(/\s+/g, '');
  const m = /^([A-Z]+)0*(\d+)$/.exec(v);
  return m ? `${m[1]}${m[2].padStart(3, '0')}` : v;
}

export const fuelReportInputSchema = z.object({
  requestId: z.string().uuid(),
  zone: clean(80).min(1),
  subZone: clean(80).default(''),
  loadedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Fecha y hora inválidas'),
  station: clean(160).min(1),
  fuel: z.enum(FUEL_TYPES),
  liters: z.number().positive().max(5000).transform(v => Math.round(v * 100) / 100),
  operation: z.enum(FUEL_OPERATIONS),
  siteCode: optional(40),
  siteName: optional(160),
  vehiclePlate: optional(10).transform(v => v ? normalizePlate(v) : null),
  odometerKm: z.number().int().min(0).max(3_000_000).nullable().optional().transform(v => v ?? null),
  payment: z.enum(FUEL_PAYMENTS),
  /** Why the load was paid with Mendel (normally only when YPF Ruta fails). */
  paymentNote: clean(500).default(''),
  ticketNumber: optional(40),
  sytexForm: optional(16).transform(v => v ? v.toUpperCase() : null),
  notes: clean(1000).default(''),
}).strict().superRefine((v, ctx) => {
  // The generator load is identified by its Sytex form; the site comes from Sytex when it is synced.
  if (v.operation === 'GENERADOR' && !v.sytexForm) ctx.addIssue({ code: 'custom', path: ['sytexForm'], message: 'Indicá el formulario de Sytex del sitio donde cargás' });
  if (v.payment === 'MENDEL' && !v.paymentNote) ctx.addIssue({ code: 'custom', path: ['paymentNote'], message: 'Contá por qué se cargó con Mendel' });
  if (v.operation === 'VEHICULO') {
    if (!v.vehiclePlate || !isValidPlate(v.vehiclePlate)) ctx.addIssue({ code: 'custom', path: ['vehiclePlate'], message: 'Indicá la patente (AB123CD o ABC123)' });
    if (v.odometerKm === null) ctx.addIssue({ code: 'custom', path: ['odometerKm'], message: 'Indicá el kilometraje de la unidad' });
  }
  if (v.sytexForm && !/^FO-\d{2}-\d{5,6}$/.test(v.sytexForm)) ctx.addIssue({ code: 'custom', path: ['sytexForm'], message: 'Formato FO-26-123456' });
});
export type FuelReportInput = z.infer<typeof fuelReportInputSchema>;

export const fuelReviewSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  status: z.enum(['OK', 'OBSERVADA', 'ANULADA', 'PENDIENTE']),
  comment: clean(1000).default(''),
}).strict().superRefine((v, ctx) => {
  if (v.status === 'OBSERVADA' && !v.comment) ctx.addIssue({ code: 'custom', path: ['comment'], message: 'Contale al técnico qué hay que corregir' });
});

export const fuelTechnicianSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), email: z.string().trim().email().max(320).transform(s => s.toLowerCase()), name: clean(200).min(1), zone: clean(80).min(1), subZone: clean(80).default(''), password: z.string().min(12).max(72).refine(s => new TextEncoder().encode(s).length <= 72) }).strict(),
  z.object({ action: z.literal('update'), userId: z.string().uuid(), zone: clean(80).min(1), subZone: clean(80).default(''), active: z.boolean() }).strict(),
]);

export type FuelReportFile = { id: string; kind: 'TICKET' | 'EXTRA'; fileName: string };
/** Litres tolerated between Sytex and the ticket (the ticket rounds, Sytex is typed by hand). */
export const SYTEX_LITERS_TOLERANCE = 1;
export type SytexFuelCheck = { state: 'COINCIDE' | 'DIFIERE' | 'SIN_DATOS'; declared: number | null; reported: number };
export function sytexFuelState(declared: number | null, reported: number): SytexFuelCheck['state'] {
  if (declared === null) return 'SIN_DATOS';
  return Math.abs(declared - reported) <= SYTEX_LITERS_TOLERANCE ? 'COINCIDE' : 'DIFIERE';
}

/** Remainder of a generator load after the gas oil Sytex declares used; overdue when it is older than FUEL_REMAINDER_DAYS. */
export type FuelRemainder = { liters: number; overdue: boolean };
/** Litres left over per site (sum of the remainders of its loads). */
export type SiteFuelBalance = { elsewhere?: number; siteCode: string; siteName: string | null; loads: number; loaded: number; declared: number; balance: number; since: string; leftover: boolean };
/** Fuel of a load used at another site. `liters` is what Sytex declares in that form, limited to what was left of the load. */
export type FuelDischarge = { id: string; siteCode: string; siteName: string | null; sytexForm: string; liters: number; declared: number | null; by: string; createdById: string };
export const fuelDischargeSchema = z.object({
  id: z.string().uuid(),
  sytexForm: z.string().trim().transform(v => v.toUpperCase()).pipe(z.string().regex(/^FO-\d{2}-\d{5,6}$/, 'Formato FO-26-123456')),
  siteCode: optional(40),
}).strict();
/** Litres tolerated before a remainder counts, and days a load may wait for its form to be filled. */
export const FUEL_REMAINDER_TOLERANCE = 5;
export const FUEL_REMAINDER_DAYS = 7;

/** Weekly report by zone and sub-zone: loaded that week, where Sytex declares it was used and what is still undeclared today. */
export type WeeklyFuelGroup = { zone: string; subZone: string; loads: number; liters: number; byOperation: Record<'GENERADOR' | 'VEHICULO' | 'BIDON', number>;
  used: { siteCode: string; siteName: string | null; liters: number; forms: { code: string; date: string | null; liters: number }[] }[]; usedLiters: number; stock: number };
export type WeeklyFuelReport = { from: string; to: string; groups: WeeklyFuelGroup[] };

export type FuelReportRow = {
  id: string; version: number; status: FuelStatus; zone: string; subZone: string; loadedAt: string; station: string;
  fuel: typeof FUEL_TYPES[number]; liters: number; operation: typeof FUEL_OPERATIONS[number];
  siteCode: string | null; siteName: string | null; vehiclePlate: string | null; odometerKm: number | null;
  payment: typeof FUEL_PAYMENTS[number]; paymentNote: string; ticketNumber: string | null; sytexForm: string | null; notes: string;
  reviewComment: string; reviewedBy: string | null; reviewedAt: string | null;
  reporter: string; reporterId: string; createdAt: string; files: FuelReportFile[];
  /** Odometer lower than (or equal to) the previous load of the same plate. */
  previousKm: number | null; kmWarning: boolean;
  /** Generator loads: what the Sytex form declares as gas oil vs the litres reported for that form. */
  sytexCheck: SytexFuelCheck | null;
  /** Generator loads, reviewers only: what is left of this load after the declared use. */
  remaining: FuelRemainder | null;
  discharges?: FuelDischarge[];
};

const MONTHS = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
/** Folder of the month inside FNET-CONTROL-INSUMOS ("FACTURAS NOVIEMBRE"). */
export function monthFolder(loadedAt: string) { return `FACTURAS ${MONTHS[Number(loadedAt.slice(5, 7)) - 1]}`; }
const safe = (v: string) => v.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
/** Self-describing file name: 2026-12-06_GENERADOR_ST078_Ticket-427_100L_1.jpg */
export function fuelPhotoName(r: Pick<FuelReportRow, 'loadedAt' | 'operation' | 'siteCode' | 'vehiclePlate' | 'ticketNumber' | 'liters'>, position: number, ext: string) {
  const target = r.operation === 'VEHICULO' ? r.vehiclePlate : r.operation === 'GENERADOR' ? r.siteCode : '';
  const parts = [r.loadedAt.slice(0, 10), r.operation === 'BIDON' ? 'BIM' : r.operation, safe(target ?? ''), r.ticketNumber ? `Ticket-${safe(r.ticketNumber)}` : 'SinTicket', `${String(r.liters).replace('.', ',')}L`];
  return `${parts.filter(Boolean).join('_')}${position ? `_${position + 1}` : ''}${ext}`;
}
