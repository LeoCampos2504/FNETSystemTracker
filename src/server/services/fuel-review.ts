import { createHash } from "node:crypto";
import { z } from "zod";
import type { FuelReview, SiteFuelLoad } from "@/contracts/operations";
import { getPrismaClient } from "@/server/prisma";
import { allowedProject } from "@/server/operations-domain";
import { audit, fail, type OperationsActor } from "./operations";

export const fuelReviewInput = z.object({ id: z.string().min(1).max(2500), ok: z.boolean(), control: z.enum(["download"]).optional(), version: z.number().int().nonnegative(), sourceHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
type Saved = { resource_key:string; action:string; detail:FuelReview; created_at:Date; name:string };
const key = (id:string) => "fuel:" + id;
/** Changed quantity, site or event date requires a new review. A review never modifies the source load. */
export const fuelReviewHash = (r:SiteFuelLoad) => createHash("sha256").update(JSON.stringify([r.id,r.formCode,r.siteCode,r.project,...(r.dateBasis==="ANSWER"?[null,"UNVERIFIED"]:[r.date,r.dateBasis??"LOAD"]),r.liters,r.levelBefore,r.levelAfter,r.hourmeter,r.fuel])).digest("hex");
export async function attachFuelReviews(rows:SiteFuelLoad[]):Promise<SiteFuelLoad[]> {
  if (!rows.length) return rows;
  const events = await getPrismaClient().$queryRaw<Saved[]>`SELECT DISTINCT ON (e.resource_key,e.action) e.resource_key,e.action,e.detail,e.created_at,u.name
    FROM ops_events e JOIN app_users u ON u.id=e.actor_id
    WHERE e.action IN ('FUEL_REVIEW','FUEL_DOWNLOAD_CONFIRMATION') AND e.resource_key=ANY(${rows.map(r=>key(r.id))}::text[])
    ORDER BY e.resource_key,e.action,(e.detail->>'version')::integer DESC,e.created_at DESC,e.id DESC`;
  const saved = new Map(events.map(e=>[e.resource_key + ":" + e.action,e]));
  return rows.map(row=>{
    const sourceHash = fuelReviewHash(row);
    const reviewFor = (action: string): FuelReview => {
      const event = saved.get(key(row.id) + ":" + action);
      return {
        ok: event?.detail.sourceHash === sourceHash && event.detail.ok === true,
        changed: !!event && event.detail.sourceHash !== sourceHash,
        version: event?.detail.version ?? 0, sourceHash,
        updatedAt: event?.created_at.toISOString() ?? null, updatedBy: event?.name ?? null,
      };
    };
    return { ...row, review: reviewFor("FUEL_REVIEW"), downloadReview: reviewFor("FUEL_DOWNLOAD_CONFIRMATION") };
  });
}
export async function saveFuelReview(actor:OperationsActor,input:z.infer<typeof fuelReviewInput>,load:()=>Promise<SiteFuelLoad[]>) {
  if (actor.ctic || !['ADMIN','COORDINATOR'].includes(actor.user.role)) fail('FORBIDDEN',403);
  const row=(await load()).find(r=>r.id===input.id);
  if (!row) fail('FUEL_NOT_FOUND',404);
  if (actor.allowed!==null&&!allowedProject(row.project,actor.allowed)) fail('FORBIDDEN_PROJECT',403);
  if (input.control === "download" && input.ok && (row.liters === null || row.liters <= 0 || row.possibleDuplicate)) fail('FUEL_DOWNLOAD_NEEDS_REVIEW',422);
  const action = input.control === "download" ? "FUEL_DOWNLOAD_CONFIRMATION" : "FUEL_REVIEW";
  if (fuelReviewHash(row)!==input.sourceHash) fail('FUEL_CHANGED',409);
  return getPrismaClient().$transaction(async tx=>{
    await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${key(row.id)}))) AS lock`;
    const [previous]=await tx.$queryRaw<{detail:FuelReview}[]>`SELECT detail FROM ops_events WHERE resource_key=${key(row.id)} AND action=${action} ORDER BY (detail->>'version')::integer DESC,created_at DESC,id DESC LIMIT 1`;
    if ((previous?.detail.version??0)!==input.version) fail('STALE_VERSION',409);
    const version=input.version+1;
    await audit(tx,actor,key(row.id),action,{ok:input.ok,sourceHash:input.sourceHash,version,project:row.project,formCode:row.formCode,siteCode:row.siteCode,liters:row.liters});
    return {saved:true,version};
  });
}
