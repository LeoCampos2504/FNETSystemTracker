import { randomUUID } from 'node:crypto';
import type { User } from '@/contracts';
import { normalizeSiteCode } from '@/lib/fuel-reports';
import { formIsOpen, siteKeys, sitePendingInputSchema, sitePendingResolveSchema, type SitePendingAlert, type SitePendingList, type SitePendingRow, type SitePendingStatus } from '@/lib/site-pendings';
import { assertReporter, canReview, FuelReportError, siteOfForm, zoneOfProject, type FuelDb } from './fuel-reports';

type Db = {
  id: string; site_code: string; site_name: string; zone: string; form_code: string | null; description: string; status: SitePendingStatus;
  reporter_id: string; reporter_name: string; created_at: string | Date; resolved_at: string | Date | null; resolver_name: string | null; resolution_note: string;
};
const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);

async function technicianZone(db: FuelDb, user: User) {
  const [tech] = await db.query<{ zone: string }>('SELECT zone FROM fnet_fuel_technicians WHERE user_id=$1::uuid', [user.id]);
  return tech?.zone ?? '';
}

/** Name of a site from what Sytex already told the app (ST00078 = ST078 = ST78). */
export async function siteNameOf(db: FuelDb, code: string) {
  const m = /^([A-Z]+)0*(\d+)$/.exec(code.toUpperCase().replace(/\s+/g, ''));
  if (!m) return '';
  const key = m[1] + String(Number(m[2]));
  const [row] = await db.query<{ site_name: string }>(`SELECT site_name FROM (
      SELECT site_code, site_name, 1 AS rank FROM sytex_supply_form_contexts WHERE site_name<>''
      UNION ALL SELECT site_code, site_name, 2 FROM sytex_site_answers WHERE site_name<>''
      UNION ALL SELECT codigo_sitio, nombre_sitio, 3 FROM pendientes_visita WHERE COALESCE(nombre_sitio,'')<>'') s
    WHERE regexp_replace(upper(site_code), '^([A-Z]+)0*([0-9]+)$', '\\1\\2') = $1 ORDER BY rank LIMIT 1`, [key]);
  return row?.site_name ?? '';
}

export async function createSitePending(db: FuelDb, user: User, raw: unknown) {
  await assertReporter(db, user);
  const input = sitePendingInputSchema.parse(raw);
  let siteCode = normalizeSiteCode(input.siteCode), siteName = input.siteName;
  if (!siteName) {
    siteName = await siteNameOf(db, siteCode);
    if (!siteName && input.formCode) siteName = (await siteOfForm(db, input.formCode))?.siteName ?? '';
  }
  const zone = user.role === 'TECHNICIAN' ? await technicianZone(db, user) : input.zone;
  siteCode = siteCode.slice(0, 40);
  const id = randomUUID();
  await db.query(`INSERT INTO fnet_site_pendings (id, reporter_id, zone, site_code, site_name, form_code, description) VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7)`,
    [id, user.id, zone, siteCode, siteName, input.formCode || null, input.description]);
  return { id };
}

export async function updateSitePending(db: FuelDb, user: User, raw: unknown) {
  if (!user.active) throw new FuelReportError('FORBIDDEN', 403);
  const input = sitePendingResolveSchema.parse(raw);
  const [row] = await db.query<{ reporter_id: string }>('SELECT reporter_id FROM fnet_site_pendings WHERE id=$1::uuid', [input.id]);
  if (!row) throw new FuelReportError('NOT_FOUND', 404);
  if (row.reporter_id !== user.id && !(await canReview(db, user))) throw new FuelReportError('FORBIDDEN', 403);
  const open = input.status === 'ABIERTO';
  await db.query(`UPDATE fnet_site_pendings SET status=$2, resolution_note=$3, resolved_by=$4::uuid, resolved_at=${open ? 'NULL' : 'CURRENT_TIMESTAMP'}, updated_at=CURRENT_TIMESTAMP WHERE id=$1::uuid`,
    [input.id, input.status, open ? '' : input.note, open ? null : user.id]);
  return { id: input.id };
}

export async function listSitePendings(db: FuelDb, user: User, filters: { zone?: string; status?: string } = {}): Promise<SitePendingList> {
  if (!user.active) throw new FuelReportError('FORBIDDEN', 403);
  const reviewer = user.role !== 'TECHNICIAN' && await canReview(db, user);
  const ownZone = user.role === 'TECHNICIAN' ? await technicianZone(db, user) : '';
  const values: unknown[] = [];
  const where: string[] = [];
  if (ownZone) { values.push(ownZone); where.push(`p.zone=$${values.length}`); }
  else if (filters.zone) { values.push(filters.zone); where.push(`p.zone=$${values.length}`); }
  // Resolved ones stay visible for a month; open ones always.
  if (filters.status === 'TODOS') where.push(`(p.status='ABIERTO' OR p.updated_at > CURRENT_TIMESTAMP - INTERVAL '60 days')`);
  else if (filters.status === 'CERRADOS') where.push(`p.status<>'ABIERTO' AND p.updated_at > CURRENT_TIMESTAMP - INTERVAL '60 days'`);
  else where.push(`p.status='ABIERTO'`);
  const found = await db.query<Db>(`SELECT p.id, p.site_code, p.site_name, p.zone, p.form_code, p.description, p.status, p.reporter_id, rep.name AS reporter_name, p.created_at, p.resolved_at, res.name AS resolver_name, p.resolution_note
    FROM fnet_site_pendings p JOIN app_users rep ON rep.id=p.reporter_id LEFT JOIN app_users res ON res.id=p.resolved_by
    WHERE ${where.join(' AND ')} ORDER BY (p.status='ABIERTO') DESC, p.created_at DESC LIMIT 400`, values);
  const rows: SitePendingRow[] = found.map(r => ({
    id: r.id, siteCode: r.site_code, siteName: r.site_name, zone: r.zone, formCode: r.form_code, description: r.description, status: r.status,
    reporterName: r.reporter_name, createdAt: iso(r.created_at)!, resolvedAt: iso(r.resolved_at), resolvedByName: r.resolver_name, resolutionNote: r.resolution_note,
    canManage: reviewer || r.reporter_id === user.id,
  }));
  const zones = reviewer ? (await db.query<{ zone: string }>(`SELECT DISTINCT zone FROM fnet_site_pendings WHERE zone<>'' ORDER BY zone`)).map(z => z.zone) : [];
  const alertZone = ownZone || filters.zone || '';
  return { rows, alerts: await alertsFor(db, rows.filter(r => r.status === 'ABIERTO'), alertZone), zones };
}

type FormRow = { codigo: string; nombre: string | null; sitios: string | null; estado: string | null; fecha_plan: string | Date | null; asignado: string | null; proyecto: string | null };
type SytexPending = { id: string | number; formulario: string; codigo_sitio: string; nombre_sitio: string | null; pregunta: string | null; respuesta: string | null; comentarios: string | null; ultima_edicion_el: string | Date | null; ultima_edicion_por: string | null };

/** What the technician answered in Sytex (question, answer, comment) as one readable line. */
export function sytexPendingText(p: Pick<SytexPending, 'pregunta' | 'respuesta' | 'comentarios'>) {
  return [p.pregunta?.trim(), p.respuesta?.trim(), p.comentarios?.trim()].filter(Boolean).join(': ').replace(/: ([^:]*): /, ': $1 — ').slice(0, 400) || 'Pendiente anotado en Sytex';
}

/**
 * For every site with pendings (written in this module or noted in Sytex forms), the Sytex forms (preventive or corrective)
 * planned from the month the pending was written that are not closed yet: that is the moment to remind the technician.
 * `zone` limits the warnings to the forms of that zone (technicians see only their own).
 */
export async function alertsFor(db: FuelDb, open: SitePendingRow[], zone = ''): Promise<SitePendingAlert[]> {
  const sytex = await db.query<SytexPending>(`SELECT id, formulario, codigo_sitio, nombre_sitio, pregunta, respuesta, comentarios, ultima_edicion_el, ultima_edicion_por
      FROM pendientes_visita WHERE estado_pendiente='PENDIENTE' AND COALESCE(posible_pendiente, true) AND codigo_sitio IS NOT NULL AND codigo_sitio<>'' LIMIT 5000`).catch(() => [] as SytexPending[]);
  if (!open.length && !sytex.length) return [];
  type Item = { id: string; siteCode: string; siteName: string; description: string; createdAt: string; reporterName: string; source: 'APP' | 'SYTEX'; formCode: string | null };
  const bySite = new Map<string, Item[]>();
  const add = (item: Item) => { const k = normalizeSiteCode(item.siteCode); bySite.set(k, [...(bySite.get(k) ?? []), item]); };
  for (const p of open) add({ id: p.id, siteCode: p.siteCode, siteName: p.siteName, description: p.description, createdAt: p.createdAt, reporterName: p.reporterName, source: 'APP', formCode: p.formCode });
  const longAgo = new Date(Date.now() - 90 * 86400000).toISOString();
  for (const p of sytex) add({
    id: 'sytex-' + p.id, siteCode: p.codigo_sitio, siteName: p.nombre_sitio ?? '', description: sytexPendingText(p), source: 'SYTEX', formCode: p.formulario,
    createdAt: p.ultima_edicion_el ? new Date(p.ultima_edicion_el).toISOString() : longAgo, reporterName: p.ultima_edicion_por ?? 'Sytex',
  });
  const all = [...bySite.values()].flat();
  const oldest = all.reduce((min, p) => (p.createdAt < min ? p.createdAt : min), all[0].createdAt);
  // Forms of the n8n tables plus those of the direct Sytex synchronization (newest context and state of each code).
  const forms = await db.query<FormRow>(`SELECT codigo, nombre, codigos_sitios_afectados AS sitios, estado, fecha_plan, asignado_a AS asignado, proyecto FROM preventivos
      WHERE fecha_plan >= date_trunc('month', $1::timestamptz) AND codigos_sitios_afectados IS NOT NULL
    UNION ALL SELECT codigo, nombre, codigos_sitios_afectados, estado, fecha_plan, asignado_a, proyecto FROM correctivos
      WHERE fecha_plan >= date_trunc('month', $1::timestamptz) AND codigos_sitios_afectados IS NOT NULL
    UNION ALL SELECT c.code, c.description, c.site_code, st.status, st.plan_date::timestamptz,
        (SELECT string_agg(t, ', ') FROM jsonb_array_elements_text(c.technicians::jsonb) t), c.project
      FROM (SELECT DISTINCT ON (x.code) x.* FROM sytex_supply_form_contexts x JOIN sytex_supply_imports i ON i.id=x.import_id ORDER BY x.code, i.imported_at DESC, x.id DESC) c
      LEFT JOIN (SELECT DISTINCT ON (y.code) y.* FROM sytex_form_states y JOIN sytex_supply_imports j ON j.id=y.import_id ORDER BY y.code, j.imported_at DESC, y.id DESC) st ON st.code=c.code
      WHERE c.code ~ '^FO-[0-9]{2}-[0-9]{5,6}$' AND c.site_code<>'' AND st.plan_date >= date_trunc('month', $1::timestamptz)
    ORDER BY fecha_plan LIMIT 4000`, [oldest]);
  // The same form can be in both sources: keep the first (n8n) row of each code.
  const unique = [...new Map([...forms].reverse().map(f => [f.codigo, f])).values()].reverse();
  const alerts: SitePendingAlert[] = [];
  const seen = new Set<string>();
  for (const f of unique) {
    if (!formIsOpen(f.estado)) continue;
    if (zone && zoneOfProject(f.proyecto ?? '') !== zone.toUpperCase()) continue;
    for (const key of siteKeys(f.sitios)) {
      const pendings = (bySite.get(key) ?? []).filter(p => p.formCode !== f.codigo && (!f.fecha_plan || new Date(f.fecha_plan) >= monthStart(p.createdAt)));
      if (!pendings.length || seen.has(f.codigo + key)) continue;
      seen.add(f.codigo + key);
      alerts.push({
        siteCode: pendings[0].siteCode, siteName: pendings.find(p => p.siteName)?.siteName ?? '', formCode: f.codigo, formName: f.nombre ?? '', planDate: f.fecha_plan ? new Date(f.fecha_plan).toISOString() : null,
        technicians: f.asignado ?? '', pendings: pendings.map(p => ({ id: p.id, description: p.description, createdAt: p.createdAt, reporterName: p.reporterName, source: p.source, formCode: p.formCode })),
      });
    }
  }
  return alerts.slice(0, 200);
}
const monthStart = (value: string) => { const d = new Date(value); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); };
