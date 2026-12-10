import { NextResponse } from 'next/server';
import { z } from 'zod';
import { addDays, mondayOf } from '@/lib/guard-domain';
import { requireOperationsSession } from '@/server/operations-http';
import { daySchema } from '@/server/operations-input';
import { addGuardPeriod, addHoliday, guardOverview, removeGuardPeriod, removeHoliday, setVisitHours, updateGuardPeriod } from '@/server/services/guard-duty';
import { privateHeaders, readInput, supplyFailure } from '@/server/supply-http';
import { addGuardCrew, replaceGuardCrew } from '@/server/services/guard-crews';
import { clearGuardDays, guardDayHistory, programGuardDays, setGuardDay } from '@/server/services/guard-days';
export const dynamic = 'force-dynamic';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const text = z.string().trim().min(1).max(200);
const subZone = z.string().trim().max(100).optional(), names = z.array(text).min(1).max(4);
const crewChoice = z.object({ crew: z.string().trim().max(100).default(''), technicians: names }).strict();
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('addCrew'), requestKey: z.string().uuid(), zone: text, subZone: z.string().trim().max(100).optional(), technicians: z.array(text).length(2), startAt: localTime, endAt: localTime, legacyIds: z.array(z.string().uuid()).max(2).default([]) }).strict(),
  z.object({ action: z.literal('replaceCrew'), requestKey: z.string().uuid(), id: z.string().uuid(), version: z.number().int().positive(), outgoing: text, incoming: text, effectiveAt: localTime, reason: z.string().trim().min(1).max(500) }).strict(),
  z.object({ action: z.literal('addPeriod'), technician: text, from: daySchema, to: daySchema }).strict(),
  z.object({ action: z.literal('updatePeriod'), id: z.string().uuid(), technician: text, from: daySchema, to: daySchema }).strict(),
  z.object({ action: z.literal('removePeriod'), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('addHoliday'), day: daySchema, to: daySchema.optional(), name: z.string().trim().max(200).optional() }).strict(),
  z.object({ action: z.literal('removeHoliday'), day: daySchema }).strict(),
  z.object({ action: z.literal('program'), zone: text, subZone, from: daySchema, to: daySchema, crews: z.array(crewChoice).min(1).max(8), weekday: z.number().int().min(0).max(6) }).strict(),
  z.object({ action: z.literal('setDay'), zone: text, subZone, day: daySchema, crew: z.string().trim().max(100).default(''), technicians: names, relief: z.boolean().default(false), replaced: z.array(text).max(4).optional(), note: z.string().trim().max(500).default(''), version: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('clearDays'), zone: text, subZone, from: daySchema, to: daySchema }).strict(),
  z.object({ action: z.literal('setHours'), visitId: z.string().uuid(), hours: z.number().min(0).max(48).multipleOf(0.25).nullable() }).strict(),
]);
/** Reading is open to CTIC accounts; loading guards, holidays and hours is for coordination. */
export async function GET(request: Request) {
  const a = await requireOperationsSession(true); if (!a.ok) return a.response;
  try {
    const p = new URL(request.url).searchParams, monday = mondayOf(today());
    // History of one day of the calendar: who changed it and how.
    if (p.get('history') === '1') return NextResponse.json(await guardDayHistory({ zone: text.parse(p.get('zone')), subZone: z.string().trim().max(100).parse(p.get('subZone') ?? ''), day: daySchema.parse(p.get('day')) }), { headers: privateHeaders });
    const from = p.get('from') ? daySchema.parse(p.get('from')) : monday, to = p.get('to') ? daySchema.parse(p.get('to')) : addDays(monday, 13);
    if (from > to || addDays(from, 93) < to) throw new z.ZodError([]);
    return NextResponse.json(await guardOverview(a.actor, from, to), { headers: privateHeaders });
  } catch (e) { return supplyFailure(e); }
}
export async function POST(request: Request) {
  const a = await requireOperationsSession(); if (!a.ok) return a.response;
  try {
    const input = await readInput(request, schema);
    const result = input.action === 'addCrew' ? await addGuardCrew(a.actor, input) : input.action === 'replaceCrew' ? await replaceGuardCrew(a.actor, input) : input.action === 'addPeriod' ? await addGuardPeriod(a.actor, input) : input.action === 'updatePeriod' ? await updateGuardPeriod(a.actor, input) : input.action === 'removePeriod' ? await removeGuardPeriod(a.actor, input.id)
      : input.action === 'program' ? await programGuardDays(a.actor, input) : input.action === 'setDay' ? await setGuardDay(a.actor, input) : input.action === 'clearDays' ? await clearGuardDays(a.actor, input)
      : input.action === 'addHoliday' ? await addHoliday(a.actor, input) : input.action === 'removeHoliday' ? await removeHoliday(a.actor, input.day) : await setVisitHours(a.actor, input);
    return NextResponse.json(result, { headers: privateHeaders });
  } catch (e) { return supplyFailure(e); }
}
