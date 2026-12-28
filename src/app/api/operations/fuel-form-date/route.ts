import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { siteCodeKey } from '@/lib/filters';
import { requireOperationsSession } from '@/server/operations-http';
import { getPrismaClient } from '@/server/prisma';
import { fail } from '@/server/services/operations';
import { formExecutionDates, siteControl } from '@/server/services/site-control';
import { saveSytexSupplyExport } from '@/server/services/sytex-supply-imports';
import { historicalFormDateAnswers } from '@/server/services/sytex-sync';
import { privateHeaders, readInput, supplyFailure } from '@/server/supply-http';

const input = z.object({ id: z.string().min(1).max(2500) }).strict();
const active = new Set<string>();
const sourceName = 'Fecha histórica de Sytex';

export async function POST(request: Request) {
  const session = await requireOperationsSession();
  if (!session.ok) return session.response;
  const actor = session.actor;
  try {
    if (actor.user.role !== 'ADMIN' || actor.allowed !== null || actor.ctic) fail('FORBIDDEN', 403);
    const { id } = await readInput(request, input);
    const load = (await siteControl(actor)).fuel.find(row => row.id === id);
    if (!load || !/^FO-\d{2}-\d{5,6}$/.test(load.formCode) || !load.siteCode) fail('FUEL_FORM_DATE_NOT_FOUND', 404);
    if (load.date && load.dateBasis !== 'ANSWER') return NextResponse.json({ date: load.date }, { headers: privateHeaders });
    if (active.has(load.formCode) || active.size >= 2) fail('FUEL_FORM_DATE_BUSY', 429);
    active.add(load.formCode);
    try {
      const db = getPrismaClient();
      const lookup = { where: { codigo: load.formCode }, select: { sytex_proyecto_id: true, fecha_plan: true } } as const;
      const [preventive, corrective] = await Promise.all([db.preventivos.findUnique(lookup), db.correctivos.findUnique(lookup)]);
      const scopes = new Map<string, { project: number; month: string }>();
      for (const row of [preventive, corrective]) {
        if (!row?.fecha_plan || !row.sytex_proyecto_id || row.sytex_proyecto_id <= 0) continue;
        const scope = { project: row.sytex_proyecto_id, month: row.fecha_plan.toISOString().slice(0, 7) };
        scopes.set(JSON.stringify(scope), scope);
      }
      if (scopes.size !== 1) fail('FUEL_FORM_DATE_SCOPE_MISSING', 422);
      const [{ project, month }] = [...scopes.values()];
      const siteAnswers = await historicalFormDateAnswers(load.formCode, project, month).catch(() => fail('FUEL_FORM_DATE_SYTEX_UNAVAILABLE', 502));
      const matching = siteAnswers.filter(answer => !answer.siteCode ||
        answer.siteCode.split(/[,;]/).some(site => siteCodeKey(site) === siteCodeKey(load.siteCode)));
      const result = formExecutionDates(matching.map(answer => ({ ...answer, groupName: answer.group, position: answer.index })))(load.formCode, load.siteCode);
      if (!result.date) fail('FUEL_FORM_DATE_ANSWER_MISSING', 422);
      // Keep every date response returned for this FO. Separate sites may have their own date.
      const hash = createHash('sha256').update(JSON.stringify([sourceName, siteAnswers])).digest('hex');
      await saveSytexSupplyExport({
        answerCount: siteAnswers.length, formCount: 1, items: [], errors: [], warnings: [],
        sourceEditedFrom: null, sourceEditedThrough: null, siteAnswers,
      }, hash, sourceName, actor.user.id);
      return NextResponse.json({ date: result.date }, { headers: privateHeaders });
    } finally {
      active.delete(load.formCode);
    }
  } catch (error) { return supplyFailure(error); }
}
