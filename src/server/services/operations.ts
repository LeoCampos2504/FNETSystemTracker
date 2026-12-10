import { createHash,randomUUID } from 'node:crypto';
import { sytexFormLink } from '@/lib/intra-transactions';
import { Prisma } from '@prisma/client';
import type { User } from '@/contracts';
import type { Favorite, Material, MaterialReview, OperationsCatalog, SiteContext, SiteMaintenance, SourceMaterial, Visit, VisitShift } from '@/contracts/operations';
import { allowedProject, materialAlert, mergeMaterials, projectKey, safeImage, selectProjects, sourceHash, sourceIdentity } from '@/server/operations-domain';
import { getPrismaClient } from '@/server/prisma';
import { getPendingBySites } from './operational-data';
import { SupplyError } from './supply-control';

/** ctic: an account that only sees the guard technicians and the off-hours tasks, never the coordination panels. */
export type OperationsActor={user:User;allowed:string[]|null;ctic?:boolean};
type Db=Prisma.TransactionClient;
export function fail(code:string,status=409):never{throw new SupplyError(code,status);}
export async function operationsActor(user:User):Promise<OperationsActor> {
  if(user.role==='ADMIN')return {user,allowed:null};
  if(user.role!=='COORDINATOR')fail('FORBIDDEN',403);
  const rows=await getPrismaClient().$queryRaw<{projects:string[]}[]>`SELECT projects FROM ops_user_access WHERE user_id=${user.id}::uuid`;
  // Coordination is shared: an account is limited only when the Admin assigned it specific projects.
  const ctic=await getPrismaClient().$queryRaw<{user_id:string}[]>`SELECT user_id FROM ops_ctic_users WHERE user_id=${user.id}::uuid`;
  return {user,allowed:rows[0]?.projects.length?rows[0].projects:null,ctic:ctic.length>0};
}
type OfficialTask={enlace:string|null;estado:string|null;fecha_plan:Date|null;codigo:string;proyecto:string|null;codigos_sitios_afectados:string|null;nombres_sitios_afectados:string|null;nombre:string|null;asignado_a:string|null;usuario_colaborador:string|null};
export async function catalog(actor:OperationsActor):Promise<OperationsCatalog> {
  const db=getPrismaClient();
  const [preventivos,correctivos,cotizaciones,prefs,contexts,states]=await Promise.all([
    db.preventivos.findMany({select:{enlace:true,estado:true,fecha_plan:true,codigo:true,proyecto:true,codigos_sitios_afectados:true,nombres_sitios_afectados:true,nombre:true,asignado_a:true,usuario_colaborador:true}}),
    db.correctivos.findMany({select:{enlace:true,estado:true,fecha_plan:true,codigo:true,proyecto:true,codigos_sitios_afectados:true,nombres_sitios_afectados:true,nombre:true,asignado_a:true,usuario_colaborador:true}}),
    db.cotizaciones.findMany({select:{proyecto:true},distinct:['proyecto']}),
    db.$queryRaw<{favorites:Favorite[]}[]>`SELECT favorites FROM ops_preferences WHERE user_id=${actor.user.id}::uuid`,
    db.sytex_supply_form_contexts.findMany({select:{code:true,type:true,project:true,siteCode:true,siteName:true,description:true,technicians:true},orderBy:[{import:{importedAt:'asc'}},{id:'asc'}]}),
    db.sytex_form_states.findMany({select:{code:true,status:true,planDate:true},orderBy:[{import:{importedAt:'asc'}},{id:'asc'}]}),
  ]);
  const map=(rows:OfficialTask[],type:string)=>rows.map(r=>({code:r.codigo,type,formLink:sytexFormLink(r.enlace??"")?.url,project:projectKey(r.proyecto),siteCode:r.codigos_sitios_afectados??'',siteName:r.nombres_sitios_afectados??'',description:r.nombre??'',status:r.estado??'',planDate:r.fecha_plan?.toISOString().slice(0,10)??null,technicians:[r.asignado_a,r.usuario_colaborador].filter((t):t is string=>!!t)}));
  const official=[...map(preventivos,'PREVENTIVO'),...map(correctivos,'CORRECTIVO')];
  const officialLinks=new Map(official.map(task=>[task.code,task.formLink]));
  const latest=new Map<string,(typeof contexts)[number]>();for(const row of contexts)latest.set(row.code,row);
  const stateByCode=new Map(states.map(r=>[r.code,r]));
  const fresh=[...latest.values()].map(r=>({code:r.code,type:r.type,formLink:officialLinks.get(r.code),project:projectKey(r.project),siteCode:r.siteCode,siteName:r.siteName,description:r.description,status:stateByCode.get(r.code)?.status??'',planDate:stateByCode.get(r.code)?.planDate?.toISOString().slice(0,10)??null,technicians:Array.isArray(r.technicians)?r.technicians.filter((t):t is string=>typeof t==='string'):[]}));
  const all=official.filter(t=>!latest.has(t.code)).concat(fresh);
  const allProjects=[...new Set([...all.map(r=>r.project),...cotizaciones.map(r=>projectKey(r.proyecto))].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
  const projects=allProjects.filter(p=>allowedProject(p,actor.allowed));
  const tasks=all.filter(t=>allowedProject(t.project,actor.allowed));
  return {projects,allProjects,favorites:(prefs[0]?.favorites??[]).filter(f=>!f.projects.length||f.projects.some(p=>projects.includes(p))).map(f=>({...f,projects:f.projects.filter(p=>projects.includes(p))})),admin:actor.user.role==='ADMIN',tasks,technicians:[...new Set(tasks.flatMap(t=>t.technicians))].sort()};
}
export async function saveFavorite(actor:OperationsActor,favorite:Favorite) {
  const c=await catalog(actor); selectProjects(favorite.projects,c.projects);
  const db=getPrismaClient();
  await db.$transaction(async tx=>{
    await tx.$executeRaw`INSERT INTO ops_preferences(user_id) VALUES (${actor.user.id}::uuid) ON CONFLICT DO NOTHING`;
    const [current]=await tx.$queryRaw<{favorites:Favorite[]}[]>`SELECT favorites FROM ops_preferences WHERE user_id=${actor.user.id}::uuid FOR UPDATE`;
    const favorites=[...current.favorites.filter(f=>f.name!==favorite.name),favorite].slice(-12);
    await tx.$executeRaw`UPDATE ops_preferences SET favorites=${JSON.stringify(favorites)}::jsonb,updated_at=CURRENT_TIMESTAMP WHERE user_id=${actor.user.id}::uuid`;
  });
  return {saved:true};
}
export async function audit(tx:Db,actor:OperationsActor,key:string,action:string,detail:unknown){await tx.$executeRaw`INSERT INTO ops_events(id,resource_key,action,actor_id,detail) VALUES (${randomUUID()}::uuid,${key},${action},${actor.user.id}::uuid,${JSON.stringify(detail)}::jsonb)`;}
const assertProject=(actor:OperationsActor,project:string)=>{if(!allowedProject(project,actor.allowed))fail('FORBIDDEN_PROJECT',403);};
export type VisitInput={requestKey:string;day:string;project:string;siteCode:string;siteName:string;taskType:string;taskCode:string;technicians:string[];status:Visit['status'];outcome:string;shift?:VisitShift};
type VisitRow={id:string;day:Date;project:string;site_code:string;site_name:string;task_type:string;task_code:string;technicians:string[];status:Visit['status'];outcome:string;version:number;updated_at:Date;shift?:VisitShift|null};
function mapVisit(r:VisitRow):Visit{return {id:r.id,day:r.day.toISOString().slice(0,10),project:r.project,siteCode:r.site_code,siteName:r.site_name,taskType:r.task_type,taskCode:r.task_code,technicians:r.technicians,status:r.status,outcome:r.outcome,version:r.version,updatedAt:r.updated_at.toISOString(),pending:[],closed:false,shift:r.shift??'LABORAL'};}
async function lockDay(tx:Db,day:string,project:string){await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${day+'|'+project}))) AS lock`;
  const closed=await tx.$queryRaw<unknown[]>`SELECT day FROM ops_days WHERE day=${day}::date AND project=${project}`; if(closed.length)fail('DAY_CLOSED');}
export async function addVisit(actor:OperationsActor,input:VisitInput){
  const c=await catalog(actor); if(!c.projects.includes(input.project))fail('FORBIDDEN_PROJECT',403);
  const matched=input.taskCode?c.tasks.find(t=>t.code===input.taskCode&&t.type===input.taskType&&t.project===input.project):null;
  if(input.taskCode&&!matched)fail('TASK_NOT_IN_PROJECT',422);
  if(matched?.siteCode&&matched.siteCode!==input.siteCode)fail('TASK_SITE_MISMATCH',422);
  if(new Set(input.technicians.map(t=>t.toLowerCase())).size!==input.technicians.length)fail('DUPLICATE_TECHNICIANS',422);
  return getPrismaClient().$transaction(async tx=>{
    await lockDay(tx,input.day,input.project);
    const requestHash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const [previous]=await tx.$queryRaw<{id:string;created_by:string;request_hash:string}[]>`SELECT id,created_by,request_hash FROM ops_visits WHERE request_key=${input.requestKey}::uuid`;
    if(previous){if(previous.created_by!==actor.user.id||previous.request_hash!==requestHash)fail('REQUEST_KEY_REUSED');return {id:previous.id,alreadySaved:true};}
    const id=randomUUID();
    await tx.$executeRaw`INSERT INTO ops_visits(id,request_key,request_hash,day,project,site_code,site_name,task_type,task_code,technicians,status,outcome,created_by,updated_by) VALUES (${id}::uuid,${input.requestKey}::uuid,${requestHash},${input.day}::date,${input.project},${input.siteCode},${input.siteName},${input.taskType},${input.taskCode},${JSON.stringify(input.technicians)}::jsonb,${input.status},${input.outcome},${actor.user.id}::uuid,${actor.user.id}::uuid)`;
    await tx.$executeRaw`INSERT INTO ops_visit_shifts(visit_id,shift) VALUES (${id}::uuid,${input.shift??'LABORAL'})`;
    await audit(tx,actor,id,'VISIT_CREATED',input);return {id};
  });
}
export async function updateVisit(actor:OperationsActor,input:{id:string;version:number;technicians:string[];status:Visit['status'];outcome:string}){
  if(new Set(input.technicians.map(t=>t.toLowerCase())).size!==input.technicians.length)fail('DUPLICATE_TECHNICIANS',422);
  return getPrismaClient().$transaction(async tx=>{
    const [row]=await tx.$queryRaw<VisitRow[]>`SELECT * FROM ops_visits WHERE id=${input.id}::uuid`;if(!row)fail('NOT_FOUND',404);assertProject(actor,row.project);
    await lockDay(tx,row.day.toISOString().slice(0,10),row.project);
    const updated=await tx.$executeRaw`UPDATE ops_visits SET technicians=${JSON.stringify(input.technicians)}::jsonb,status=${input.status},outcome=${input.outcome},updated_by=${actor.user.id}::uuid,updated_at=CURRENT_TIMESTAMP,version=version+1 WHERE id=${input.id}::uuid AND version=${input.version}`;
    if(!updated)fail('STALE_VERSION');await audit(tx,actor,input.id,'VISIT_UPDATED',input);return {saved:true};
  });
}
export async function visits(actor:OperationsActor,day:string,requested:string[]){
  const c=await catalog(actor),projects=selectProjects(requested,c.projects),db=getPrismaClient();
  const [rows,days]=await Promise.all([
    db.$queryRaw<VisitRow[]>`SELECT v.*,s.shift FROM ops_visits v LEFT JOIN ops_visit_shifts s ON s.visit_id=v.id WHERE v.day=${day}::date AND v.project IN (SELECT jsonb_array_elements_text(${JSON.stringify(projects)}::jsonb)) ORDER BY v.project,v.site_code,v.updated_at`,
    db.$queryRaw<{project:string;closed_at:Date;snapshot:Visit[]}[]>`SELECT project,closed_at,snapshot FROM ops_days WHERE day=${day}::date AND project IN (SELECT jsonb_array_elements_text(${JSON.stringify(projects)}::jsonb))`,
  ]);
  const closed=new Map(days.map(d=>[d.project,d]));
  const live=rows.filter(r=>!closed.has(r.project)).map(mapVisit);
  const pending=await getPendingBySites(live.map(r=>r.siteCode));
  // Site-only links are exposed only when their source form belongs to the same project.
  const taskProjects=new Map(c.tasks.map(t=>[t.code,t.project]));
  for(const v of live)v.pending=(pending[v.siteCode]??[]).filter(p=>taskProjects.get(p.formulario)===v.project).map(p=>[p.formulario,p.question,p.answer,p.comments].filter(Boolean).join(' · '));
  return {items:[...live,...days.flatMap(d=>d.snapshot.map(v=>({...v,closed:true})))],projects,closed:days.map(d=>({project:d.project,closedAt:d.closed_at.toISOString()}))};
}
/** The most recent report of each job decides when it is due again: a year for the generator service, six months for air conditioner filters. */
export function yearlyMaintenance(facts:{kind:string;lastDate:Date;formCode:string;reportedAt:string}[],today=new Date()):SiteMaintenance[]{
  const latest=new Map<string,(typeof facts)[number]>();
  for(const fact of facts){const prior=latest.get(fact.kind);if(!prior||fact.reportedAt>prior.reportedAt||(fact.reportedAt===prior.reportedAt&&fact.lastDate>prior.lastDate))latest.set(fact.kind,fact);}
  // The generator service (with its oil, coolant and filters) is yearly; the air conditioner filters are changed every six months.
  return [...latest.values()].filter(fact=>fact.kind==='SERVICE_GE'||fact.kind==='FILTROS_AA').map(fact=>{const due=new Date(fact.lastDate);if(fact.kind==='FILTROS_AA')due.setUTCMonth(due.getUTCMonth()+6);else due.setUTCFullYear(due.getUTCFullYear()+1);
    return {kind:fact.kind as SiteMaintenance['kind'],lastDate:fact.lastDate.toISOString().slice(0,10),dueDate:due.toISOString().slice(0,10),due:due.toISOString().slice(0,10)<=today.toISOString().slice(0,10),formCode:fact.formCode};});
}
const FINISHED_FORM=/^(approved|aprobad|submitted|enviad|to review|para revisar|cancel|closed|cerrad|complet|finaliz)/i;
const argentinaMonth=(date:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit'}).format(date);
/** What is still worth scheduling at a site: preventives planned this month and correctives not yet done. */
export function openForm(task:{code?:string;type:string;status?:string;planDate?:string|null},now=new Date()):boolean{
  // A corrective is offered by its task (TA-…); its forms would only repeat it.
  if(task.type==='CORRECTIVO'&&task.code?.startsWith('FO-'))return false;
  if(FINISHED_FORM.test((task.status??'').trim()))return false;
  if(task.type==='PREVENTIVO')return !task.planDate||task.planDate.slice(0,7)===argentinaMonth(now);
  return task.type==='CORRECTIVO';
}
/** Everything a coordinator needs after typing only the site: its forms, what Sytex still lists as pending and what earlier visits left open. */
export async function siteContext(actor:OperationsActor,site:string):Promise<SiteContext>{
  const code=site.trim().toUpperCase();if(!code)return {maintenance:[],forms:[],pending:[],previous:[]};
  const c=await catalog(actor),db=getPrismaClient();
  const [pending,facts,rows]=await Promise.all([getPendingBySites([code]),db.sytex_site_maintenance.findMany({where:{siteCode:code},select:{kind:true,lastDate:true,formCode:true,reportedAt:true}}),db.$queryRaw<{day:Date;project:string;task_type:string;status:Visit['status'];outcome:string}[]>`SELECT day,project,task_type,status,outcome FROM ops_visits WHERE upper(site_code)=${code} AND status IN ('CON_PENDIENTES','CANCELADO') ORDER BY day DESC LIMIT 10`]);
  return {maintenance:yearlyMaintenance(facts),forms:c.tasks.filter(t=>t.siteCode.trim().toUpperCase()===code&&openForm(t)),pending:(pending[code]??[]).map(p=>[p.formulario,p.question,p.answer,p.comments].filter(Boolean).join(' · ')),previous:rows.filter(r=>allowedProject(r.project,actor.allowed)).map(r=>({day:r.day.toISOString().slice(0,10),project:r.project,taskType:r.task_type,status:r.status,outcome:r.outcome}))};
}
export async function closeDay(actor:OperationsActor,day:string,requested:string[]){
  const result=await visits(actor,day,requested);
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  if(day>today)fail('FUTURE_DAY_CANNOT_CLOSE',422);
  const projects=result.projects.filter(p=>result.items.some(v=>v.project===p)&&!result.closed.some(d=>d.project===p)).sort();
  if(!projects.length)fail('NO_OPEN_DAY_WITH_VISITS',422);
  if(result.items.some(v=>projects.includes(v.project)&&['PLANIFICADO','EN_CURSO'].includes(v.status)))fail('UNFINISHED_VISITS',422);
  return getPrismaClient().$transaction(async tx=>{
    for(const project of projects){await lockDay(tx,day,project);
      const current=await tx.$queryRaw<VisitRow[]>`SELECT v.*,s.shift FROM ops_visits v LEFT JOIN ops_visit_shifts s ON s.visit_id=v.id WHERE v.day=${day}::date AND v.project=${project} ORDER BY v.site_code,v.updated_at`;
      const snapshot=current.map(r=>{const previous=result.items.find(v=>v.id===r.id);if(!previous||previous.version!==r.version)fail('STALE_VERSION');return {...mapVisit(r),pending:previous.pending,closed:true};});
      if(snapshot.some(v=>['PLANIFICADO','EN_CURSO'].includes(v.status)))fail('UNFINISHED_VISITS',422);
      await tx.$executeRaw`INSERT INTO ops_days(day,project,closed_by,snapshot) VALUES (${day}::date,${project},${actor.user.id}::uuid,${JSON.stringify(snapshot)}::jsonb)`;
      await audit(tx,actor,day+'|'+project,'DAY_CLOSED',{visits:snapshot.length});
    }return {saved:true,projects};
  });
}

export async function history(actor:OperationsActor,requested:string[]){
 const c=await catalog(actor),projects=selectProjects(requested,c.projects);
 const rows=await getPrismaClient().$queryRaw<{day:Date;project:string;closed_at:Date}[]>`SELECT day,project,closed_at FROM ops_days WHERE project IN (SELECT jsonb_array_elements_text(${JSON.stringify(projects)}::jsonb)) ORDER BY day DESC,project LIMIT 90`;
 return rows.map(r=>({day:r.day.toISOString().slice(0,10),project:r.project,closedAt:r.closed_at.toISOString()}));
}
type ReviewRow={source_key:string;project:string;classification:string;intra_status:string;invoice_number:string;counted_quantity:Prisma.Decimal|null;intra_quantity:Prisma.Decimal|null;notes:string;source_hash:string;version:number;updated_at:Date;updated_by:string};
const reviewContract=(r:ReviewRow):MaterialReview=>({project:r.project,classification:r.classification,intraStatus:r.intra_status,invoiceNumber:r.invoice_number,countedQuantity:r.counted_quantity?.toString()??null,intraQuantity:r.intra_quantity?.toString()??null,notes:r.notes,sourceHash:r.source_hash,version:r.version,updatedAt:r.updated_at.toISOString(),updatedBy:r.updated_by});
async function taskSubZones(){try{return await getPrismaClient().sytex_task_dates.findMany({select:{code:true,subZone:true},orderBy:[{import:{importedAt:'asc'}},{id:'asc'}]});}catch{return [] as {code:string;subZone:string}[];}}
export async function materials(actor:OperationsActor,requested:string[]=[]):Promise<Material[]>{
  const db=getPrismaClient(),c=await catalog(actor),projects=selectProjects(requested,c.projects),global=actor.allowed===null?c:await catalog({...actor,allowed:null});
  const [official,exported,reviews,files,links]=await Promise.all([
    // Only the columns shown: raw_data (n8n) and the source answers of each insumo are large and never read here.
    db.insumos.findMany({select:{formulario:true,grupo:true,indice:true,descripcion:true,cantidad:true,codigo_sitio:true,nombre_sitio:true,imagen:true,sincronizado_el:true,estado:true,ultima_edicion_el:true,provisto_por:true},orderBy:{sincronizado_el:'desc'}}),
    db.sytex_supply_import_items.findMany({select:{formulario:true,grupo:true,indice:true,description:true,quantity:true,siteCode:true,siteName:true,image:true,imageDeclared:true,status:true,sourceEditedAt:true,provider:true,import:{select:{importedAt:true}}}}),
    db.$queryRaw<ReviewRow[]>`SELECT * FROM ops_supply_reviews`,
    db.$queryRaw<{id:string;source_key:string;file_name:string;mime_type:string}[]>`SELECT id,source_key,file_name,mime_type FROM ops_review_files`,
    db.sytex_form_links.findMany({select:{code:true,link:true}}),
  ]);
  const linkByForm=new Map(links.map(l=>[l.code,l.link]));
  // Own table created by db:prepare-app; without it the insumos just come without sub-zone.
  const subZoneByForm=new Map((await taskSubZones()).map(d=>[d.code,d.subZone]));
  const projectByForm=new Map<string,Set<string>>();for(const t of global.tasks){const set=projectByForm.get(t.code)??new Set<string>();set.add(t.project);projectByForm.set(t.code,set);}
  const make=(r:{formulario:string;group:string|null;index:string|null;description:string|null;quantity:string|null;siteCode:string|null;siteName:string|null;image:string|null;imageDeclared:boolean;technician:string;source:string;syncedAt:string;formStatus:string|null;editedAt:string|null;provider:string|null}):SourceMaterial=>{const value={formStatus:r.formStatus??'',editedAt:r.editedAt,provider:r.provider??'',link:safeImage(linkByForm.get(r.formulario)),key:sourceIdentity(r.formulario,r.group,r.index),formulario:r.formulario,group:r.group??'',index:r.index??'',description:r.description??'',quantity:r.quantity,siteCode:r.siteCode??'',siteName:r.siteName??'',technician:r.technician,image:safeImage(r.image),imageDeclared:r.imageDeclared,projects:[...(projectByForm.get(r.formulario)??[])],source:r.source,syncedAt:r.syncedAt};return {...value,hash:sourceHash(value),...(subZoneByForm.get(r.formulario)?{subZone:subZoneByForm.get(r.formulario)}:{})};};
  const taskByCode=new Map(c.tasks.map(t=>[t.code,t]));
  const all=mergeMaterials([
    ...official.map(r=>make({formulario:r.formulario,group:r.grupo,index:r.indice,description:r.descripcion,quantity:r.cantidad?.toString()??null,siteCode:r.codigo_sitio,siteName:r.nombre_sitio,image:r.imagen,imageDeclared:!!r.imagen,technician:taskByCode.get(r.formulario)?.technicians.join(' / ')??'',source:'Sytex · n8n',syncedAt:r.sincronizado_el.toISOString(),formStatus:r.estado,editedAt:r.ultima_edicion_el?.toISOString()??null,provider:r.provisto_por})),
    ...exported.map(r=>make({formulario:r.formulario,group:r.grupo,index:r.indice,description:r.description,quantity:r.quantity?.toString()??null,siteCode:r.siteCode,siteName:r.siteName,image:r.image,imageDeclared:r.imageDeclared,technician:taskByCode.get(r.formulario)?.technicians.join(' / ')??'',source:'Export Sytex',syncedAt:r.import.importedAt.toISOString(),formStatus:r.status,editedAt:r.sourceEditedAt,provider:r.provider})),
  ]);
  const byKey=new Map(reviews.map(r=>[r.source_key,reviewContract(r)]));
  const filesByKey=new Map<string,{id:string;fileName:string;mimeType:string}[]>();
  for(const f of files){const list=filesByKey.get(f.source_key)??[];list.push({id:f.id,fileName:f.file_name,mimeType:f.mime_type});filesByKey.set(f.source_key,list);}
  return all.map(r=>{const review=byKey.get(r.key)??null,changed=!!review&&review.sourceHash!==r.hash;return {...r,review,changed,files:[...(filesByKey.get(r.key)??[])],...materialAlert({...r,review,changed})};}).filter(r=>{
    const assigned=r.review?.project || (r.projects.length===1?r.projects[0]:'');
    if(actor.allowed!==null)return !!assigned&&projects.includes(assigned)&&allowedProject(assigned,actor.allowed);
    return !requested.length || (!!assigned&&projects.includes(assigned));
  }).sort((a,b)=>(b.editedAt??'').slice(0,19).localeCompare((a.editedAt??'').slice(0,19))||b.formulario.localeCompare(a.formulario));
}
export type ReviewInput={key:string;project:string;classification:string;intraStatus:string;invoiceNumber:string;countedQuantity:string|null;intraQuantity:string|null;notes:string;version:number;sourceHash:string};
/** Removes the control saved for an insumo (invoice, Intra state, receipts); the insumo itself stays, as Sytex reports it, and goes back to pending. */
export async function deleteReview(actor:OperationsActor,input:{key:string;version:number}){
  const row=(await materials(actor)).find(r=>r.key===input.key);if(!row?.review)fail('NOT_FOUND',404);
  assertProject(actor,row.review.project);
  return getPrismaClient().$transaction(async tx=>{
    await tx.$executeRaw`DELETE FROM ops_review_files WHERE source_key=${input.key}`;
    const removed=await tx.$executeRaw`DELETE FROM ops_supply_reviews WHERE source_key=${input.key} AND version=${input.version}`;
    if(!removed)fail('STALE_VERSION');
    await audit(tx,actor,input.key,'INTRA_REVIEW_DELETED',{project:row.review!.project,invoiceNumber:row.review!.invoiceNumber,intraStatus:row.review!.intraStatus,files:row.files.length});return {deleted:true};
  });
}
export async function saveReview(actor:OperationsActor,input:ReviewInput){
  const rows=await materials(actor),c=await catalog(actor);
  validateReview(actor,input,rows,c);
  return getPrismaClient().$transaction(tx=>writeReview(tx,actor,input));
}
/** One atomic batch: every row keeps its own quantity, source snapshot and version. */
export async function saveReviews(actor:OperationsActor,reviews:ReviewInput[]){
  if(!reviews.length||reviews.length>50||new Set(reviews.map(r=>r.key)).size!==reviews.length)fail('INPUT_INVALID',422);
  if(reviews.some(r=>r.invoiceNumber!==reviews[0].invoiceNumber||r.classification!==reviews[0].classification||r.intraStatus!==reviews[0].intraStatus))fail('INPUT_INVALID',422);
  const rows=await materials(actor),c=await catalog(actor);
  for(const input of reviews)validateReview(actor,input,rows,c);
  return getPrismaClient().$transaction(async tx=>{
    for(const input of [...reviews].sort((a,b)=>a.key.localeCompare(b.key)))await writeReview(tx,actor,input);
    return {saved:reviews.length};
  });
}
function validateReview(actor:OperationsActor,input:ReviewInput,rows:Material[],c:OperationsCatalog){
  const row=rows.find(r=>r.key===input.key);if(!row)fail('NOT_FOUND',404);
  if(!c.projects.includes(input.project))fail('FORBIDDEN_PROJECT',403);
  if(actor.allowed!==null&&row.projects.length&& !row.projects.includes(input.project))fail('FORBIDDEN_PROJECT',403);
  if(row.hash!==input.sourceHash)fail('SOURCE_CHANGED');
  if(input.intraStatus==='DESCARGADO'&&row.quantity===null)fail('QUANTITIES_DO_NOT_MATCH',422);
  if(input.intraStatus==='DESCARGADO'&&(input.countedQuantity===null||input.intraQuantity===null||Number(input.countedQuantity)!==Number(input.intraQuantity)||(row.quantity!==null&&Number(input.countedQuantity)!==Number(row.quantity))))fail('QUANTITIES_DO_NOT_MATCH',422);
  if(['DESCARGADO','NO_CORRESPONDE'].includes(input.intraStatus)&&input.classification==='PENDIENTE')fail('CLASSIFICATION_REQUIRED',422);
  if (input.classification === 'INCLUIDO' && input.intraStatus !== 'NO_CORRESPONDE') fail('INTRA_CONTRACT_RULE', 422);
  if (input.classification !== 'INCLUIDO' && input.intraStatus === 'NO_CORRESPONDE') fail('INTRA_CONTRACT_RULE', 422);
  if (input.classification === 'PENDIENTE' && input.intraStatus !== 'PENDIENTE') fail('CLASSIFICATION_REQUIRED', 422);
  if (['DESCARGADO', 'PARCIAL'].includes(input.intraStatus) && !input.invoiceNumber.trim()) fail('INVOICE_NUMBER_REQUIRED', 422);
}
async function writeReview(tx:Db,actor:OperationsActor,input:ReviewInput){
    await tx.$executeRaw`INSERT INTO ops_supply_reviews(source_key,project,source_hash,updated_by) VALUES (${input.key},${input.project},${input.sourceHash},${actor.user.id}::uuid) ON CONFLICT DO NOTHING`;
    const updated=await tx.$executeRaw`UPDATE ops_supply_reviews SET project=${input.project},classification=${input.classification},intra_status=${input.intraStatus},invoice_number=${input.invoiceNumber},counted_quantity=${input.countedQuantity}::numeric,intra_quantity=${input.intraQuantity}::numeric,notes=${input.notes},source_hash=${input.sourceHash},version=version+1,updated_by=${actor.user.id}::uuid,updated_at=CURRENT_TIMESTAMP WHERE source_key=${input.key} AND version=${input.version}`;
    if(!updated)fail('STALE_VERSION');await audit(tx,actor,input.key,'INTRA_REVIEW_SAVED',input);return {saved:true};
}
