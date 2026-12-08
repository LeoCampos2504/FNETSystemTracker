"use client";
import { useEffect,useMemo,useRef,useState,type FormEvent } from 'react';
import type { Material,OperationsCatalog } from '@/contracts/operations';
import { Feedback,matchesZone,notifySessionExpired,opCall,operationsUrl,projectLabel,projectZone,useCatalog,useOperation,useZoneSelection,ZoneFilter } from './operations-common';
import { getDateRange,setDateRange,useDateRange,useRegisterSubZones } from './screen-filters';
import { fold,inDateRange,isoDay,monthRange } from '@/lib/filters';
import { SytexSupplyImport } from './sytex-supply-import';
import { formStatusLabel } from '@/lib/form-status';
import { supplyCounts,supplyViews,type SupplyView } from '@/lib/supply-stock';
import { materialProject, selectedSupplies, SUPPLY_BATCH_LIMIT, type SupplyChoice } from '@/lib/supply-review';
import { SupplyBatchReview, SupplyReviewChoices } from './supply-review-controls';
import s from './operations.module.css';
import { IntraTransactionControl, useIntraTransactions } from './intra-transaction-control';
import { SupplyDischargeCell } from './supply-discharge-cell';
import { inlineSupplyReview, supplyDischarge, supplyDischargeLabels, type SupplyDischargeStatus } from '@/lib/supply-discharge';
import { OPERATIONAL_TIMEZONE } from '@/lib/operational-timezone';
type SyncStatus={progress?:{done:number;total:number}|null;errorDetail?:string|null;configured:boolean;running:boolean;finishedAt:string|null;result:{projects:number;forms:number;items:number;changed:boolean;since:string;skipped?:string[];incomplete?:number}|null;error:string|null};
const SYNC_EVERY_MS=5*60*1000;
// The first time Insumos opens it shows this month, as it did with the month list; afterwards the calendar keeps what was chosen.
let monthShown=false;
const projectOf=(r:Material)=>r.review?.project??(r.projects.length===1?r.projects[0]:'');
const cards:{view:SupplyView;label:string;hint:string}[]=[{view:'all',label:'Insumos',hint:'del período'},{view:'undefined',label:'Sin definir',hint:'si son incluidos o no'},{view:'toDownload',label:'No incluidos por descargar',hint:'pendientes en el control manual'},{view:'downloaded',label:'No incluidos descargados',hint:'confirmados en el control manual'},{view:'included',label:'Incluidos por contrato',hint:'no se cargan en Intra'},{view:'changed',label:'Cambiaron en Sytex',hint:'revisar de nuevo'}];
const syncErrors:Record<string,string>={SYTEX_CREDENTIAL_REJECTED:'Sytex rechazó el usuario o la clave configurados. Revisá las variables SYTEX_USER y SYTEX_API_KEY.',SYTEX_UNREACHABLE:'No se pudo conectar con Sytex. Se reintenta en unos minutos.',SYTEX_EXPORT_HAS_CONFLICTS:'Sytex devolvió respuestas contradictorias para un mismo insumo; no se guardó esa consulta.'};
function syncText(sync:SyncStatus){
 if(!sync.configured)return 'Sytex en directo sin configurar: se muestran los datos de la última carga manual.';
 if(sync.running)return sync.progress?'Consultando Sytex… descarga '+sync.progress.done+' de '+sync.progress.total+'. Mientras tanto se muestran los datos de la última consulta.':'Consultando Sytex… revisando qué proyectos tienen formularios.';
 if(sync.error)return (syncErrors[sync.error]??(sync.error.startsWith('SYTEX_RESPONSE_')?'Sytex respondió con error '+sync.error.slice(15)+'. Se reintenta en unos minutos.':'La última consulta a Sytex falló. Se reintenta en unos minutos.'))+(sync.errorDetail?' Detalle: '+sync.errorDetail:'');
 if(!sync.finishedAt||!sync.result)return 'Sytex en directo configurado: primera consulta en curso.';
 return 'Sytex en directo · última consulta '+new Date(sync.finishedAt).toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'})+' · '+sync.result.items+' insumos en '+sync.result.projects+' proyectos desde el '+sync.result.since.split('-').reverse().join('/')+'.'+(sync.result.incomplete?' Quedaron '+sync.result.incomplete+' descargas de meses anteriores sin completar porque Sytex tardó demasiado; se reintentan en unos minutos.':'')+(sync.result.skipped?.length?' Sin actualizar por respuestas contradictorias en Sytex: '+sync.result.skipped.slice(0,6).join(', ')+(sync.result.skipped.length>6?' y '+(sync.result.skipped.length-6)+' más':'')+'.':'');
}
export function SytexSupplyControl(){
 const zones=useCatalog(),[items,setItems]=useState<Material[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false),[revision,setRevision]=useState(0),[search,setSearch]=useState(''),[view,setView]=useState<SupplyView>('all'),range=useDateRange(),chosen=useZoneSelection(),[page,setPage]=useState(1),[selected,setSelected]=useState<Material|null>(null),[syncRequest,setSyncRequest]=useState(0);
 const filter=zones.projects.join('|');
 const [selection,setSelection]=useState<string[]>([]),[bulk,setBulk]=useState<Material[]|null>(null);
 useEffect(()=>{if(monthShown)return;monthShown=true;const r=getDateRange();if(!r.from&&!r.to)setDateRange(monthRange(isoDay(new Date()).slice(0,7)));},[]);
 const subZonePairs=useMemo(()=>items.flatMap(r=>{const p=projectOf(r);return p&&r.subZone!==undefined?[{zone:projectZone(p).zone,subZone:r.subZone}]:[];}),[items]);
 useRegisterSubZones(subZonePairs);
 const [sync,setSync]=useState<SyncStatus|null>(null),wasRunning=useRef(false);
 // Live data: ask Sytex again when the screen opens and every five minutes while it stays open.
 useEffect(()=>{let active=true,timer:ReturnType<typeof setTimeout>;
  const call=(start:boolean)=>fetch('/api/sytex/sync',{method:start?'POST':'GET',cache:'no-store'}).then(r=>{if(r.status===401)notifySessionExpired();return r.ok?r.json() as Promise<SyncStatus>:null;}).catch(()=>null);
  const tick=async(start:boolean)=>{const before=await call(false);if(!active||!before)return;
   const due=before.configured&&!before.running&&(start||!before.finishedAt||Date.now()-Date.parse(before.finishedAt)>SYNC_EVERY_MS);
   const current=due?await call(true)??before:before;if(!active)return;
   if(wasRunning.current&&!current.running&&current.result?.changed)setRevision(v=>v+1);wasRunning.current=current.running;setSync(current);
   timer=setTimeout(()=>void tick(false),current.running?5000:60000);};
  void tick(syncRequest>0);return()=>{active=false;clearTimeout(timer);};},[syncRequest]);
 useEffect(()=>{if(!zones.data)return;let active=true;const timer=setTimeout(()=>{setLoading(true);opCall<{items:Material[]}>(operationsUrl('materials',zones.projects)).then(d=>{if(active){setItems(d.items);setError('');setPage(1);}}).catch(e=>{if(active){setError(e.message);setItems([]);}}).finally(()=>{if(active)setLoading(false);});},0);return()=>{active=false;clearTimeout(timer);};},[filter,revision,zones.data]); // eslint-disable-line react-hooks/exhaustive-deps
 const transactionControl=useIntraTransactions('material',!!zones.data?.admin,items);
 const report=transactionControl.data?.report;
 const [dischargeView,setDischargeView]=useState<SupplyDischargeStatus|''>('');
 const [saving,setSaving]=useState(''),[saveError,setSaveError]=useState('');
 const reviewLock=useRef(false);
 const evidence=(r:Material)=>({
   matched:transactionControl.bySource.get(r.key)??[],
   candidates:transactionControl.byFormEvidence.get(r.key)??[],
 });
 const term=fold(search);
 const inMonth=items.filter(r=>inDateRange(r.editedAt||r.syncedAt,range)&&(!chosen.places.length||matchesZone(projectOf(r),chosen,r.subZone??null)));
 const counts=supplyCounts(inMonth);
 const scoped=inMonth.filter(r=>{
   if (!supplyViews[view](r)) return false;
   const {matched,candidates}=evidence(r);
   return fold([r.formulario,r.description,r.siteCode,r.siteName,r.technician,r.formStatus,r.review?.invoiceNumber,...matched.map(row=>row.invoice),...candidates.map(row=>row.invoice)].join(' ')).includes(term);
 });
 const dischargeCounts=new Map<SupplyDischargeStatus,number>();
 const filtered=scoped.filter(r=>{
   const {matched,candidates}=evidence(r);
   const {status}=supplyDischarge(r,matched,candidates,!!report);
   dischargeCounts.set(status,(dischargeCounts.get(status)??0)+1);
   return !dischargeView||dischargeView===status;
 });
 // Changing the dates or the zones can leave fewer pages than the one open.
 const pages=Math.max(1,Math.ceil(filtered.length/50)),current=Math.min(page,pages);
 const pageRows=filtered.slice((current-1)*50,current*50),selectedRows=selectedSupplies(filtered,selection);
 const toggleRow=(key:string)=>setSelection(keys=>keys.includes(key)?keys.filter(k=>k!==key):keys.length<SUPPLY_BATCH_LIMIT?[...keys,key]:keys);
 const savedBatch=()=>{setBulk(null);setSelection([]);setRevision(v=>v+1);};
 const invoiceSuggestion=(item:Material)=>{
   if (transactionControl.updating) return null;
   const {matched,candidates}=evidence(item);
   return supplyDischarge(item,matched,candidates,!!report).invoiceToConfirm;
 };
 async function toggleDownload(item:Material) {
   if (reviewLock.current||transactionControl.updating) return;
   const input=inlineSupplyReview(item,invoiceSuggestion(item));
   setSaveError('');
   if (!input) { setSelected(item); return; }
   reviewLock.current=true;
   setSaving(item.key);
   try {
     await opCall('/api/operations',{action:'review',...input});
     setItems(current=>current.map(row=>row.key===item.key&&row.review?.version===input.version
       ? {...row,missing:input.intraStatus!=='DESCARGADO',difference:input.intraStatus==='DESCARGADO'?0:null,review:{...row.review,...input,version:input.version+1}}
       : row));
     setRevision(v=>v+1);
   } catch(cause) {
     setSaveError(cause instanceof Error?cause.message:'No se pudo guardar el control.');
   } finally {
     setSaving('');
     reviewLock.current=false;
   }
 }
 const status=(r:Material)=>{
   if (r.changed) return {text:'Cambió en Sytex',tone:s.badgeWait};
   if (r.review?.classification==='INCLUIDO') return r.review.intraStatus==='NO_CORRESPONDE'
     ? {text:'Incluido · No corresponde',tone:s.badgeOff}
     : {text:'Incluido · Revisar control anterior',tone:s.badgeWait};
   if (r.review?.classification==='NO_INCLUIDO' && r.review.intraStatus==='NO_CORRESPONDE') return {text:'No incluido · Revisar control anterior',tone:s.badgeWait};
   if (!r.missing) return {text:'Descargado · control manual',tone:s.badgeOk};
   return {text:r.review?.intraStatus==='PARCIAL'?'Descarga parcial · control manual':'Pendiente',tone:s.badgeWait};
 };
 return <section className={s.app}><header className={s.heading}><div><span className={s.kicker}>Conteo de Sytex y descarga en Intra</span><h1>Insumos por zona</h1></div><button onClick={()=>{setSyncRequest(v=>v+1);setRevision(v=>v+1);}} disabled={loading||sync?.running}>{sync?.running?'Consultando Sytex…':'Actualizar datos'}</button></header>
 <ZoneFilter state={zones} dates={{label:'Fecha (última edición en Sytex)'}}/><Feedback error={error||zones.error||saveError||transactionControl.error}/>
 {sync&&<p className={s.note} role="status">{syncText(sync)}</p>}
 {zones.data?.admin&&<details className={s.zones}><summary>Cargar Excel de Sytex (carga manual)</summary><SytexSupplyImport onImported={()=>{setRevision(v=>v+1);void opCall<OperationsCatalog>('/api/operations').then(zones.setData).catch(()=>undefined);}}/></details>}
 {zones.data?.admin&&<>
   <IntraTransactionControl control={transactionControl}/>
   {transactionControl.updating&&<p className={s.note} role="status">Actualizando el cruce con el listado de Intra…</p>}
   {report&&!transactionControl.updating&&<p className={s.note}>Listado vigente: {report.fileName} · {new Date(report.importedAt).toLocaleString('es-AR',{timeZone:OPERATIONAL_TIMEZONE})}. El OK manual se conserva al importar otro listado.</p>}
 </>}
 <div className={s.stats}>{cards.map(c=><button key={c.view} type="button" aria-pressed={view===c.view} onClick={()=>{setView(v=>c.view==='all'||v===c.view?'all':c.view);setPage(1);}}>{c.label}<strong>{counts[c.view]}</strong><small>{c.hint}</small></button>)}</div>
 <div className={s.toolbar}><input aria-label="Buscar insumo" placeholder="Buscar formulario, material, sitio, técnico o factura…" size={44} value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>{zones.data?.admin&&<select aria-label="Estado de descarga en el listado" value={dischargeView} onChange={e=>{setDischargeView(e.target.value as SupplyDischargeStatus|'');setPage(1);}}>
  <option value="">Todas las descargas</option>{(Object.keys(supplyDischargeLabels) as SupplyDischargeStatus[]).map(state=><option value={state} key={state}>{supplyDischargeLabels[state]} ({dischargeCounts.get(state)??0})</option>)}
 </select>}{zones.data&&<a className={s.button} href={operationsUrl('materials',zones.projects,undefined,true)+(range.from?'&from='+range.from:'')+(range.to?'&to='+range.to:'')+chosen.places.map(p=>'&place='+encodeURIComponent(p)).join('')}>Descargar Excel</a>}</div>
 <div className={s.batchBar}><span>{selectedRows.length} seleccionados · máximo {SUPPLY_BATCH_LIMIT}</span><button type="button" onClick={()=>setSelection(pageRows.filter(r=>materialProject(r)).map(r=>r.key))}>Seleccionar esta página</button><button type="button" disabled={!selection.length} onClick={()=>setSelection([])}>Limpiar selección</button><button type="button" className={s.primary} disabled={!selectedRows.length} onClick={()=>setBulk([...selectedRows])}>Factura y control múltiple</button><small>Solo se aplicará a los seleccionados visibles con los filtros actuales.</small></div>
 {loading?<p role="status">Consultando insumos…</p>:<><div className={s.tableWrap}><table className={s.compact}><thead><tr>{['Formulario','Cell ID','Estado','Tipo','Respuesta','Cantidad','Fecha','Factura manual','Control manual',...(zones.data?.admin?['Descarga y factura en Intra']:[]),''].map((t,i)=><th key={i}>{t}</th>)}</tr></thead><tbody>{pageRows.map(r=>{const st=status(r),zone=r.review?.project??(r.projects.length===1?r.projects[0]:'');return <tr key={r.key}><td className={s.nowrap}><label className={s.selectSupply}><input type="checkbox" aria-label={`Seleccionar ${r.description} de ${r.formulario}`} checked={selection.includes(r.key)} disabled={!materialProject(r)||(!selection.includes(r.key)&&selection.length>=SUPPLY_BATCH_LIMIT)} onChange={()=>toggleRow(r.key)}/><span>Seleccionar</span></label><strong>{r.link?<a href={r.link} target="_blank" rel="noopener noreferrer" title="Abrir en Sytex">{r.formulario} ↗</a>:r.formulario}</strong></td><td>{r.siteCode}<small>{r.siteName}</small></td><td>{formStatusLabel(r.formStatus)||'—'}</td><td className={s.nowrap}>{zone?projectLabel(zone):'Sin zona'}{r.subZone&&<small>{r.subZone}</small>}</td><td><strong>{r.description||'Sin descripción'}</strong>{r.provider&&<small>{r.provider}</small>}</td><td className={s.nowrap}><strong>{r.quantity??'—'}</strong></td><td className={s.nowrap}>{r.editedAt?r.editedAt.slice(0,10).split('-').reverse().join('/'):'—'}</td><td>{r.review?.invoiceNumber||'Sin factura'}{r.files.length>0&&<small>{r.files.length} comprobante(s)</small>}</td><td><span className={s.badge+' '+st.tone}>{st.text}</span>
 {r.review?.classification==='NO_INCLUIDO'&&<button className={s.supplyDownload} type="button" aria-pressed={!r.changed&&r.review.intraStatus==='DESCARGADO'} disabled={!!saving||loading||transactionControl.updating} onClick={()=>void toggleDownload(r)}>
   {saving===r.key?'Guardando…':'OK descarga'}
 </button>}</td>
 {zones.data?.admin&&<td><SupplyDischargeCell item={r} {...evidence(r)} hasReport={!!report} balances={transactionControl.balances} stock={transactionControl.data?.stock}/></td>}
 <td><button onClick={()=>setSelected(r)}>Revisar</button></td></tr>;})}</tbody></table></div>{!filtered.length&&<p>No hay insumos con este filtro.</p>}<div className={s.pager}><button disabled={current<=1} onClick={()=>setPage(current-1)}>Anterior</button><span>{filtered.length} registros · página {current} de {pages}</span><button disabled={current>=pages} onClick={()=>setPage(current+1)}>Siguiente</button></div></>}
 {selected&&zones.data&&<div className={s.overlay}><section className={s.dialog} role="dialog" aria-modal="true" aria-label="Control de insumo"><div className={s.heading}><h2>Revisar insumo</h2><button onClick={()=>setSelected(null)}>Cerrar ✕</button></div><ReviewForm key={selected.key} item={selected} suggestedInvoice={invoiceSuggestion(selected)} projects={zones.data.projects} onSaved={()=>{setRevision(v=>v+1);setSelected(null);}} onCancel={()=>setSelected(null)}/></section></div>}
 {bulk&&<SupplyBatchReview items={bulk} onSaved={savedBatch} onCancel={()=>setBulk(null)}/>}</section>;
}
function ReviewForm({item,suggestedInvoice,projects,onSaved,onCancel}:{item:Material;suggestedInvoice:string|null;projects:string[];onSaved:()=>void;onCancel:()=>void}){
 const op=useOperation(),[files,setFiles]=useState<File[]>([]),r=item.review,[status,setStatus]=useState(!item.changed&&r?.classification==='NO_INCLUIDO'&&r?.intraStatus==='DESCARGADO'?'DESCARGADO':'PENDIENTE'),[inclusion,setInclusion]=useState<SupplyChoice>(r?.classification==='INCLUIDO'?'INCLUIDO':r?.classification==='NO_INCLUIDO'?'NO_INCLUIDO':'PENDIENTE'),intraShown=inclusion==='NO_INCLUIDO'?status:'PENDIENTE';
 const knownProject=r?.project??(item.projects.length===1?item.projects[0]:'');
 // The coordinator only states the invoice and whether it was downloaded; the rest follows from that.
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget),counted=item.quantity;
  const classification=inclusion,intraStatus=inclusion==='INCLUIDO'?'NO_CORRESPONDE':intraShown,invoice=String(f.get('invoiceNumber')??'').trim();
  await op.run(async()=>{await opCall('/api/operations',{action:'review',key:item.key,project:knownProject||f.get('project'),classification,intraStatus,invoiceNumber:invoice,countedQuantity:intraStatus==='DESCARGADO'?counted:r?.countedQuantity??null,intraQuantity:intraStatus==='DESCARGADO'?counted:null,notes:f.get('notes')??'',version:r?.version??0,sourceHash:item.hash});let saved=0;try{for(const file of files){const form=new FormData();form.set('key',item.key);form.set('file',file);const result=await fetch('/api/operations/files',{method:'POST',body:form});if(!result.ok)throw new Error('No se pudo adjuntar '+file.name+'. El control sí quedó guardado: actualizá y adjuntá los archivos restantes.');saved++;}}catch(e){throw new Error((e instanceof Error?e.message:'No se adjuntó el comprobante.')+' '+saved+' archivo(s) guardados.');}onSaved();});}
 const invoiceRequired=inclusion==='NO_INCLUIDO'&&status==='DESCARGADO';
 return <form onSubmit={submit} className={s.reviewForm}>
 <div className={s.reviewHead}><strong>{item.description}</strong><dl><div><dt>Formulario</dt><dd>{item.formulario}</dd></div><div><dt>Sitio</dt><dd>{item.siteCode} · {item.siteName}</dd></div>{knownProject&&<div><dt>Proyecto</dt><dd>{projectLabel(knownProject)}</dd></div>}{item.technician&&<div><dt>Técnico</dt><dd>{item.technician}</dd></div>}<div><dt>Cantidad en Sytex</dt><dd><strong>{item.quantity??'No informada'}</strong></dd></div></dl>{item.image&&<a href={item.image} target="_blank" rel="noopener noreferrer">Abrir foto del técnico en Sytex ↗</a>}</div>
 {item.changed&&<p className={s.warning}>Cambió el material o la cantidad en Sytex desde el último control.</p>}
 {!knownProject&&<section className={s.reviewSection}><h3>Proyecto</h3><label>Proyecto<select name="project" required defaultValue=""><option value="">Seleccionar proyecto</option>{projects.map(p=><option key={p} value={p}>{projectLabel(p)}</option>)}</select></label></section>}
 <section className={s.reviewSection}><h3>Control de Intra</h3>
 <SupplyReviewChoices inclusion={inclusion} onInclusion={setInclusion} downloaded={status==='DESCARGADO'} onDownloaded={v=>setStatus(v?'DESCARGADO':'PENDIENTE')} disabled={op.busy}/>
 {inclusion==='INCLUIDO'&&<p className={s.note}>Incluido por contrato: no se cobra ni se carga en Intra.</p>}
 {inclusion==='NO_INCLUIDO'&&<p className={s.note}>No incluido por contrato: corresponde cargarlo en Intra. Indicá la factura al confirmar la descarga.</p>}</section>
 <section className={s.reviewSection}><h3>Factura</h3><div className={s.fields}>
 <label>Número de factura{invoiceRequired?<em className={s.required}> · obligatorio</em>:<em className={s.optional}> · opcional</em>}<input name="invoiceNumber" maxLength={200} required={invoiceRequired} defaultValue={r?.invoiceNumber||suggestedInvoice||''} placeholder={invoiceRequired?'Factura con la que se descarga':'Factura de la compra'}/></label>
 <label>Comprobante (PDF o imagen, hasta 8 MB)<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple onChange={e=>setFiles(Array.from(e.target.files??[]))}/></label></div>
 {!!item.files.length&&<p className={s.note}>Comprobantes guardados: {item.files.map(f=><a key={f.id} href={'/api/operations/files/'+f.id} target="_blank" rel="noopener noreferrer">{f.fileName} · </a>)}</p>}</section>
 <section className={s.reviewSection}><h3>{inclusion==='PENDIENTE'?'2.':'3.'} Observaciones</h3><label>Notas <em className={s.optional}>· opcional</em><textarea name="notes" maxLength={4000} defaultValue={r?.notes??''} placeholder="Algo que quieras dejar anotado sobre este insumo"/></label></section>
 <Feedback {...op}/><div className={s.actions}><button className={s.primary} disabled={op.busy}>{op.busy?'Guardando…':'Guardar'}</button><button type="button" disabled={op.busy} onClick={onCancel}>Cancelar</button>{r&&<button type="button" className={s.danger} disabled={op.busy} onClick={()=>{if(window.confirm('¿Borrar el control de este insumo? Se quitan la factura, el estado de Intra y los comprobantes cargados; el insumo vuelve a quedar pendiente.'))void op.run(async()=>{await opCall('/api/operations',{action:'deleteReview',key:item.key,version:r.version});onSaved();});}}>Borrar control</button>}</div></form>;
}
