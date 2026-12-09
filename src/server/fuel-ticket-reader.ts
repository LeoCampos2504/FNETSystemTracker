import { z } from 'zod';
import { FUEL_TYPES } from '@/lib/fuel-reports';
import { FuelReportError, inspectFuelPhoto } from '@/server/fuel-reports';

/** Reads a fuel ticket photo with Claude vision so the technician does not retype it. Nothing is stored. */
export const TICKET_MODEL = 'claude-haiku-5-5';
const ENDPOINT = 'https://api.anthropic.com/v1/messages';

export const ticketReadingSchema = z.object({
  station: z.string().trim().max(120).nullable(),
  loadedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).nullable(),
  liters: z.number().positive().max(5000).nullable(),
  fuel: z.enum(FUEL_TYPES).nullable(),
  ticketNumber: z.string().trim().max(40).nullable(),
});
export type TicketReading = z.infer<typeof ticketReadingSchema>;

const tool = {
  name: 'registrar_ticket',
  description: 'Registra los datos del ticket de una carga de combustible. Usá null en lo que no se lea con claridad; nunca inventes.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['station', 'loadedAt', 'liters', 'fuel', 'ticketNumber'],
    properties: {
      station: { type: ['string', 'null'], description: 'Nombre de la estación de servicio, por ejemplo "YPF Machaca Güemes"' },
      loadedAt: { type: ['string', 'null'], description: 'Fecha y hora de la carga como AAAA-MM-DDTHH:mm (hora local). Si no hay hora, usá T00:00' },
      liters: { type: ['number', 'null'], description: 'Litros cargados, con punto decimal' },
      fuel: { type: ['string', 'null'], enum: [...FUEL_TYPES, null], description: 'DIESEL_500 (gasoil común/Diesel 500), INFINIA_DIESEL, NAFTA_SUPER, NAFTA_INFINIA u OTRO' },
      ticketNumber: { type: ['string', 'null'], description: 'Número del comprobante o ticket, tal cual figura (con guiones si los tiene)' },
    },
  },
} as const;

type Fetch = typeof fetch;
export async function readFuelTicket(bytes: Uint8Array, opts: { apiKey?: string | undefined; fetchImpl?: Fetch; now?: Date } = {}): Promise<TicketReading> {
  const apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new FuelReportError('TICKET_READER_DISABLED', 503);
  const { mime } = inspectFuelPhoto(bytes);
  const year = (opts.now ?? new Date()).getUTCFullYear();
  const res = await (opts.fetchImpl ?? fetch)(ENDPOINT, {
    method: 'POST', signal: AbortSignal.timeout(25000),
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: TICKET_MODEL, max_tokens: 400, tools: [tool], tool_choice: { type: 'tool', name: tool.name },
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mime, data: Buffer.from(bytes).toString('base64') } },
        { type: 'text', text: `Ticket de una estación de servicio argentina (el año actual es ${year}). Extraé estación, fecha y hora, litros, tipo de combustible y número de ticket.` },
      ] }],
    }),
  }).catch(() => { throw new FuelReportError('TICKET_READER_FAILED', 502); });
  if (!res.ok) throw new FuelReportError('TICKET_READER_FAILED', 502);
  const body = await res.json().catch(() => null) as { content?: { type: string; input?: unknown }[] } | null;
  const parsed = ticketReadingSchema.safeParse(body?.content?.find(part => part.type === 'tool_use')?.input);
  if (!parsed.success) throw new FuelReportError('TICKET_READER_FAILED', 502);
  const r = parsed.data;
  return { ...r, station: r.station || null, ticketNumber: r.ticketNumber || null };
}

// A technician reads a handful of tickets a day: this only stops a runaway client from spending the API budget.
const recent = new Map<string, number[]>();
export function allowTicketReading(userId: string, now = Date.now(), perHour = 40) {
  const stamps = (recent.get(userId) ?? []).filter(t => now - t < 3_600_000);
  if (stamps.length >= perHour) { recent.set(userId, stamps); return false; }
  recent.set(userId, [...stamps, now]); return true;
}
