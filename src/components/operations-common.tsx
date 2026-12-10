"use client";
import { useEffect,useMemo,useRef,useState } from 'react';
import { placeMatches,selectedZones,type ZoneSelection } from '@/lib/filters';
import { DateRangeFilter,setZoneSelection,useZoneSelection,ZonePlacesPicker } from './screen-filters';
import type { OperationsCatalog } from '@/contracts/operations';
import s from './operations.module.css';
const errors:Record<string,string>={
 FUEL_FORM_DATE_NOT_FOUND:'No se encontró esta carga con un formulario y sitio válidos.',
 FUEL_FORM_DATE_SCOPE_MISSING:'No se encontró un proyecto y mes de plan únicos para consultar el formulario.',
 FUEL_FORM_DATE_SYTEX_UNAVAILABLE:'Sytex no pudo entregar el export histórico. Reintentá en unos minutos.',
 FUEL_FORM_DATE_ANSWER_MISSING:'El export histórico no tiene una fecha verificable para este formulario y sitio.',
 FUEL_FORM_DATE_BUSY:'Ya se está recuperando una fecha. Reintentá en un momento.',
 FUEL_DOWNLOAD_NEEDS_REVIEW:'Revisá la cantidad y los posibles duplicados antes de confirmar la descarga.',FUEL_CHANGED:'Cambió la carga en Sytex. Actualizá los datos antes de confirmar.',
 GUARD_SUBZONE_INVALID:'Ingresá una subzona válida de hasta 100 caracteres.',GUARD_STORAGE_PENDING:'Falta habilitar el almacenamiento de cuadrillas. No se guardó ningún cambio.',GUARD_TECHNICIAN_UNKNOWN:'Seleccioná un técnico real del catálogo habilitado. Si no aparece, pedí que revisen el catálogo.',GUARD_OVERLAP:'Uno de los integrantes ya tiene una guardia en ese horario.',GUARD_LEGACY_OVERLAP:'Ese técnico tiene una carga histórica en el período. Seleccioná ambas cargas anteriores para vincularlas a la cuadrilla.',GUARD_LEGACY_INVALID:'Seleccioná dos cargas de técnicos distintos con las mismas fechas y conservá su período.',GUARD_LEGACY_LINKED:'Esa carga ya forma parte de una cuadrilla. Usá Registrar reemplazo.',GUARD_CHANGE_ORDER:'El reemplazo debe ser posterior al inicio del último tramo y anterior al relevo final. No se puede reescribir un tramo anterior.',GUARD_HISTORY_PRESERVED:'El historial no se borra ni se cambia de técnico. Registrá un reemplazo efectivo en la cuadrilla.',
 UNAUTHENTICATED:'Tu sesión venció. Ingresá de nuevo para continuar.',FORBIDDEN:'Tu cuenta no tiene permiso para esta acción.',FORBIDDEN_PROJECT:'La zona seleccionada no está habilitada para tu cuenta.',
 INPUT_INVALID:'Revisá los campos. Las cantidades admiten hasta tres decimales separados con punto.',SUPPLY_DATABASE_UNAVAILABLE:'No se pudo consultar la base. Reintentá; no se confirmó ningún cambio.',STALE_VERSION:'Otra persona modificó el registro. Actualizá y volvé a abrirlo.',SOURCE_CHANGED:'Sytex cambió desde que abriste el registro. Actualizá para revisar la cantidad nueva.',
 DAY_CLOSED:'La jornada ya está cerrada y se conserva como historial.',UNFINISHED_VISITS:'Antes de cerrar, indicá el resultado de las visitas planificadas o en curso.',NO_OPEN_DAY_WITH_VISITS:'No hay visitas abiertas para cerrar con este filtro.',FUTURE_DAY_CANNOT_CLOSE:'Una jornada futura todavía no se puede cerrar.',
 QUANTITIES_DO_NOT_MATCH:'Para confirmar la descarga deben coincidir la cantidad de Sytex, el conteo y la cantidad en Intra.',INTRA_CONTRACT_RULE:'Los incluidos por contrato no van a Intra. Los no incluidos sí.',CLASSIFICATION_REQUIRED:'Definí primero si el insumo está incluido o no.',INVOICE_NUMBER_REQUIRED:'Indicá el número de factura para confirmar la descarga.',REASON_REQUIRED:'Explicá en observaciones por qué no corresponde descargarlo.',
 TASK_NOT_IN_PROJECT:'La tarea no pertenece al proyecto y tipo seleccionados.',TASK_SITE_MISMATCH:'El sitio debe coincidir con el informado en la tarea.',DUPLICATE_TECHNICIANS:'El mismo técnico aparece más de una vez.',CONCURRENT_OR_DUPLICATE_RECORD:'Ya existe ese registro. Actualizá el listado.',REQUEST_KEY_REUSED:'La solicitud anterior ya se guardó con otros datos. Volvé a abrir el formulario.',
 GUARD_PERIOD_INVALID:'El relevo debe ser posterior al inicio, ambos a las 08:00 de Argentina. Máximo 92 días.',HOLIDAY_RANGE_INVALID:'Revisá las fechas del feriado: "Hasta" no puede ser anterior a "Desde" ni pasar de 31 días.',VISIT_NOT_OUT_OF_HOURS:'Las horas se cargan solo en tareas fuera de horario.',
 VISIT_ALREADY_PLANNED:'Ese sitio ya está en la planilla de ese día con el mismo formulario.',TASK_NOT_FOUND:'No se encontró ese formulario de Sytex. Agregalo sin formulario o actualizá la búsqueda.',NOT_DONE_REASON_REQUIRED:'Para marcarlo como no realizado indicá el motivo.',RESCHEDULE_NOT_PENDING:'Ese sitio ya no está en «Por reprogramar». Actualizá la bandeja.',ALREADY_RESCHEDULED:'Ese sitio ya fue reprogramado o descartado; el cambio se hace en la visita nueva.',VISIT_ALREADY_DONE:'Una visita realizada no puede marcarse como no realizada. Deshacé primero el resultado.',ONLY_PLANNED_CAN_BE_REMOVED:'Solo se pueden quitar sitios que siguen planificados.',NOT_FOUND:'El registro ya no existe. Actualizá la pantalla.',
 SAVE_REVIEW_FIRST:'Guardá el control antes de adjuntar un comprobante.',FILE_TYPE_INVALID:'Adjuntá un PDF, JPG, PNG o WebP válido.',FILE_TOO_LARGE:'El límite es 8 MB por archivo.',INVOICE_FILE_LIMIT:'Se permiten hasta 6 archivos y 24 MB por registro.'
};
/** The session lasts a limited time; when the server says there is none, the whole app goes back to the login screen. */
export const SESSION_EXPIRED_EVENT='fnet-session-expired';
export const notifySessionExpired=()=>{if(typeof window!=='undefined')window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));};
export async function opCall<T>(url:string,body?:unknown):Promise<T>{
 const r=await fetch(url,{cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 if(r.status===401)notifySessionExpired();
 const data=await r.json();if(!r.ok)throw new Error(errors[data.code]??'No se pudo completar la operación. Actualizá e intentá nuevamente.');return data;
}
export const operationsUrl=(kind:string,projects:string[],day?:string,exported=false)=>{const p=new URLSearchParams({kind});projects.forEach(v=>p.append('project',v));if(day)p.set('day',day);return '/api/operations'+(exported?'/export':'')+'?'+p.toString();};
export const operationToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const splitTechnicians=(v:string)=>v.split(/[,;\n]/).map(t=>t.trim()).filter(Boolean);
export type { ZoneSelection } from '@/lib/filters';
export { setZoneSelection,useZoneSelection } from './screen-filters';
/** `subZone` undefined: the screen does not know sub-zones, so the zone alone decides. */
export const matchesZone=(project:string|null|undefined,chosen:ZoneSelection,subZone?:string|null)=>{if(!chosen.places.length&&!chosen.type)return true;if(!project)return false;const z=projectZone(project);return placeMatches(z.zone,subZone,chosen.places)&&(!chosen.type||z.type===chosen.type);};
export function useCatalog(){
 const [data,setData]=useState<OperationsCatalog|null>(null),[error,setError]=useState(''),chosen=useZoneSelection();
 useEffect(()=>{let active=true;opCall<OperationsCatalog>('/api/operations').then(c=>{if(active)setData(c);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
 // An empty list means "every project this account can see".
 const projects=useMemo(()=>chosen.places.length||chosen.type?(data?.projects??[]).filter(p=>matchesZone(p,chosen)):[],[data,chosen]);
 return {data,setData,projects,error};
}
export function useOperation(){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[success,setSuccess]=useState(''),locked=useRef(false);
 const run=async(f:()=>Promise<void>)=>{if(locked.current)return;locked.current=true;setBusy(true);setError('');setSuccess('');try{await f();}catch(e){setError(e instanceof Error?e.message:'No se pudo guardar.');}finally{locked.current=false;setBusy(false);}};
 return {error,busy,success,setSuccess,run};
}
export function Feedback({error,success}:{error?:string;success?:string}){return <>{error&&<p className={s.error} role="alert">{error}</p>}{success&&<p className={s.success} role="status">{success}</p>}</>;}
export function ProjectPicker({options,selected,onChange,label='Agregar proyecto al filtro'}:{options:string[];selected:string[];onChange:(projects:string[])=>void;label?:string}){
 const [query,setQuery]=useState('');
 const available=options.filter(p=>!selected.includes(p)&&p.toLocaleLowerCase('es').includes(query.toLocaleLowerCase('es')));
 return <div className={s.projectPicker}><label>Buscar proyecto de Sytex<input aria-label="Buscar proyecto de Sytex" placeholder="Escribí parte del nombre completo…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 <label>{label}<select aria-label={label} value="" onChange={e=>{if(e.target.value)onChange([...selected,e.target.value]);setQuery('');}}><option value="">Seleccionar un proyecto de Sytex…</option>{available.map(p=><option key={p} value={p}>{p}</option>)}</select></label>
 {query&&!available.length&&<p className={s.note}>No hay más proyectos disponibles con esa búsqueda.</p>}
 <div className={s.projectChips}>{selected.map(p=><button key={p} type="button" aria-label={'Quitar '+p} onClick={()=>onChange(selected.filter(v=>v!==p))}>{p} ×</button>)}</div></div>;
}
const typeLabels:Record<string,string>={PREVENTIVO:'Preventivo',CORRECTIVO:'Correctivo',OTRO:'Otros'};
/** "NON - MPC Mantenimiento Preventivo Civil O&M" → zona NON, tipo PREVENTIVO. */
export function projectZone(project:string){
 const cut=project.indexOf(' - '),zone=(cut>0?project.slice(0,cut):project).trim().toUpperCase(),rest=cut>0?project.slice(cut+3):'';
 const type=/\bMPC\b|preventiv/i.test(rest)?'PREVENTIVO':/\bMCC|correctiv/i.test(rest)?'CORRECTIVO':'OTRO';
 return {zone,type};
}
/** The Sytex project of a zone and kind of visit; when none matches the kind, any project of the zone. */
export const pickProject=(projects:string[],zone:string,type:string)=>projects.find(p=>{const z=projectZone(p);return z.zone===zone&&z.type===type;})??projects.find(p=>projectZone(p).zone===zone)??projects[0]??'';
export const projectLabel=(project:string)=>{const z=projectZone(project);return z.zone+' · '+typeLabels[z.type];};
export function ZoneFilter({state,extraProjects=[],dates}:{state:ReturnType<typeof useCatalog>;extraProjects?:string[];dates?:{label?:string;hint?:string}}){
 const chosen=useZoneSelection();
 if(!state.data)return <Feedback error={state.error}/>;
 const all=[...new Set([...state.data.projects,...extraProjects])].map(p=>projectZone(p));
 const zones=[...new Set(all.map(p=>p.zone))].sort((a,b)=>a.localeCompare(b,'es')),picked=selectedZones(chosen.places);
 const types=['PREVENTIVO','CORRECTIVO','OTRO'].filter(t=>all.some(p=>(!picked.size||picked.has(p.zone))&&p.type===t));
 return <div className={s.zoneFilter}><ZonePlacesPicker zones={zones}/>
 <label>Tipo<select aria-label="Tipo de mantenimiento" value={types.includes(chosen.type)?chosen.type:''} onChange={e=>setZoneSelection({...chosen,type:e.target.value})}><option value="">Preventivos y correctivos</option>{types.map(t=><option key={t} value={t}>{typeLabels[t]}</option>)}</select></label>
 {dates&&<DateRangeFilter label={dates.label} hint={dates.hint}/>}</div>;
}
/** The same filter for the panels that read the synchronized tables (dashboard, tasks, quotations). */
export function GlobalZoneFilter({extraProjects,dates}:{extraProjects:string[];dates?:{label?:string;hint?:string}}){const state=useCatalog();return <ZoneFilter state={state} extraProjects={extraProjects} dates={dates}/>;}
