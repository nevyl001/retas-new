import React,{useState} from "react"
import type {Item} from "./Privileges"
import {request} from "./client"
import {
  PERK_ELIGIBILITY_LABELS,
  PERK_MAX_LABEL_LENGTH,
  PERK_TYPE_LABELS,
  PerkEligibility,
  PerkType,
  sanitizePerkLabel,
} from "./clubPerks"
type Entity={id:string;name:string;category?:string}
export type Catalog={clubs:Entity[];events:Entity[]}
type Offer=Item&{enabled:boolean;capacity?:number;published_at:string;event_id?:string;destination?:string;club?:string;views:number;requests:number;uses:number;clicks:number}
type Report={active:number;expired:number;people:number;uses:number;conversion:number|null;savings:number|null;history:{title:string;confirmed:string;discount?:number;final_mxn?:number}[]|null;items:Offer[]|null}
const call=<T,>(operation:string,input:object={})=>request<T>({action:"privileges",admin:true,operation,input})
export const catalog=(search="")=>call<Catalog>("catalog",{search})
const dt=(x?:string)=>{if(!x)return "";const d=new Date(x);return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}
async function media(file:File|null,prev?:string){
 if(!file||!file.size)return prev||null
 if(file.size>8000000||!/^image\/(png|jpeg|webp)$/.test(file.type))throw Error()
 const img=await createImageBitmap(file)
 const canvas=document.createElement("canvas")
 const ratio=Math.min(1,900/Math.max(img.width,img.height))
 canvas.width=img.width*ratio;canvas.height=img.height*ratio
 canvas.getContext("2d")!.drawImage(img,0,0,canvas.width,canvas.height);img.close()
 for(const q of [.92,.75,.55,.35]){const src=canvas.toDataURL("image/webp",q);if(src.length<=64000)return src}
 throw Error()
}
const categories=["Torneos","Retas","Patrocinadores","Clubes aliados","Productos","Servicios","Experiencias","Promociones exclusivas"]
const types={percentage:"Descuento porcentual",fixed:"Importe fijo",code:"Código promocional",product:"Producto de cortesía",service:"Servicio de cortesía",early:"Acceso anticipado",experience:"Experiencia exclusiva",link:"Enlace externo",contact:"Contacto autorizado"}
const sponsors:Record<string,string>={Belicona:"belicona",Seltz:"seltz"}
export function PrivilegesAdmin(){
 const [open,toggle]=useState(false),[report,set]=useState<Report>(),[data,options]=useState<Catalog>(),[edit,change]=useState<Offer>(),[form,show]=useState(false),[msg,say]=useState(""),[busy,wait]=useState(false),[category,cat]=useState(categories[0]),[kind,type]=useState("percentage"),[offset,page]=useState(0)
 async function run(fn:()=>Promise<string>,start=offset){
 wait(true);say("")
 try{const text=await fn();set(await call<Report>("report",{offset:start}));page(start);say(text)}catch{say("Operación no completada. Comprueba los campos, el tamaño de las imágenes, la vigencia y los límites. Actualiza antes de reintentar.")}finally{wait(false)}
 }
 function modify(b?:Offer){change(b);cat(b?.category||categories[0]);type(b?.kind||"percentage");show(true)}
 async function save(f:FormData,enabled:boolean){
 const row:Record<string,unknown>={id:edit?.id,revision:edit?.revision,enabled}
 for(const k of ["title","description","sponsor","category","terms","validation","kind","destination","club","event_id"])row[k]=String(f.get(k)||"").trim()||null
 for(const k of ["amount","capacity","per_player","base_mxn"])row[k]=f.get(k)?Number(f.get(k)):null
 for(const k of ["published_at","starts","ends"])row[k]=new Date(String(f.get(k))).toISOString()
 const perkLabel=sanitizePerkLabel(String(f.get("perk_label")||""))
 if(perkLabel){
  row.perk={
   type:String(f.get("perk_type")||"courtesy") as PerkType,
   eligibility:String(f.get("perk_eligibility")||"BLACK") as PerkEligibility,
   label:perkLabel,
   until:String(row.ends).slice(0,10),
  }
 }
 const logo=await media(f.get("logo") as File,edit?.logo)
 const brand=sponsors[String(row.sponsor)]
 row.logo=logo||(brand?"https://www.rivieraopen.com/img/sponsors/"+brand+".png":null)
 row.image=await media(f.get("image") as File,edit?.image)
 await call("save",row);show(false);return enabled?"Publicación programada según vigencia.":"Borrador guardado."
 }
 const rows=report?.items||[]
 const events=(data?.events||[]).filter(c=>c.category===category)
 return <section className="rm">
 <button type="button" aria-expanded={open} onClick={()=>{toggle(!open);if(!open)void run(async()=>{options(await catalog());return ""})}}>Riviera Card Privileges {open?"−":"+"}</button>
 {open&&<fieldset className="rm-box" disabled={busy}><legend>Riviera Card Privileges</legend>
 <p role="status">{msg}</p>
 {report&&<>
 <div className="rm-metrics">{Object.entries({"Activos":report.active,"Vencidos":report.expired,"Canjes":report.uses,"Jugadores únicos":report.people,"Ahorro confirmado":report.savings==null?"—":"$"+report.savings,"Conversión a BLACK (incluye cortesías)":report.conversion==null?"—":report.conversion+"%"}).map(([key,v])=><div className="rm-box" key={key}>{key}<b>{v}</b></div>)}</div>
 <form onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const code=new FormData(form).get("code");if(window.confirm("¿Confirmas que se entregó este beneficio?"))void run(async()=>{const r=await call<{title:string;final?:number}>("redeem",{code,verified:true});form.reset();return "Canje confirmado · "+r.title+(r.final!=null?" · $"+r.final+" MXN":"")})}}>
 <label>Código de uso único<input required name="code" maxLength={36}/></label><button>Confirmar canje</button></form>
 <button onClick={()=>modify()}>Crear beneficio</button>
 {form&&<form className="rm-box" key={edit?.id||"create"} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const enabled=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="publish";void run(()=>save(f,enabled))}}>
 <label>Título<input name="title" required defaultValue={edit?.title}/></label>
 <label>Patrocinador o entidad responsable<input name="sponsor" list="rc29-sponsors" required defaultValue={edit?.sponsor}/></label>
 <datalist id="rc29-sponsors">{Object.keys(sponsors).map(s=><option key={s}>{s}</option>)}</datalist>
 <label>Categoría<select name="category" value={category} onChange={e=>cat(e.target.value)}>{categories.map(s=><option key={s}>{s}</option>)}</select></label>
 <label>Club participante<select name="club" defaultValue={edit?.club||""}><option value="">Sin asociación</option>{data?.clubs?.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
 {["Retas","Torneos"].includes(category)&&<>
 <label>Buscar evento<input name="search"/></label><button type="button" onClick={e=>{const text=String(new FormData(e.currentTarget.form!).get("search"));void run(async()=>{options(await catalog(text));return ""})}}>Buscar evento</button>
 <label>Evento<select name="event_id" required defaultValue={edit?.event_id||""} disabled={!events.length}><option value="">{events.length?"Seleccionar":"Sin eventos disponibles"}</option>{events.map(c=><option value={c.id} key={c.id}>{c.name} · {c.id.slice(0,6)}</option>)}</select></label>
 {!events.length&&<small role="status">No hay eventos disponibles en {category}. Busca otro nombre o elige otra categoría.</small>}</>}
 <label>Tipo<select name="kind" value={kind} onChange={e=>type(e.target.value)}>{Object.entries(types).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <div className="rm-form">
 <label>Etiqueta corta del perk (opcional)<input name="perk_label" maxLength={PERK_MAX_LABEL_LENGTH} placeholder="Ej. Prioridad en lista o bola cortesía" defaultValue={edit?.perk?.label||""}/></label>
 <label>Tipo de perk<select name="perk_type" defaultValue={edit?.perk?.type||"courtesy"}>{(Object.keys(PERK_TYPE_LABELS) as PerkType[]).map(k=><option key={k} value={k}>{PERK_TYPE_LABELS[k]}</option>)}</select></label>
 <label>Elegibilidad del perk<select name="perk_eligibility" defaultValue={edit?.perk?.eligibility||"BLACK"}>{(Object.keys(PERK_ELIGIBILITY_LABELS) as PerkEligibility[]).map(k=><option key={k} value={k}>{PERK_ELIGIBILITY_LABELS[k]}</option>)}</select></label>
 </div>
 {["fixed","percentage"].includes(kind)&&<><label>Precio base autorizado en MXN<input name="base_mxn" required type="number" min=".01" step=".01" defaultValue={edit?.base_mxn}/></label><label>Descuento {kind==="percentage"?"%":"MXN"}<input required name="amount" type="number" min=".01" step=".01" defaultValue={edit?.amount}/></label></>}
 <label>Descripción<textarea required name="description" defaultValue={edit?.description}/></label>
 <label>Condiciones públicas e instrucciones<textarea required name="terms" defaultValue={edit?.terms}/></label>
 <label>Validación<select name="validation" defaultValue={edit?.validation}><option value="manual">Manual</option><option value="code">Código único</option><option value="link">Enlace privado</option><option value="contact">Contacto autorizado</option></select></label>
 <label>Enlace autorizado HTTPS<input type="url" name="destination" defaultValue={edit?.destination}/></label>
 <div className="rm-form">{(["published_at","starts","ends"] as const).map((k,i)=><label key={k}>{["Publicación","Inicio","Vencimiento"][i]} · hora local<input type="datetime-local" required name={k} defaultValue={dt(edit?.[k])}/></label>)}</div>
 <label>Límite total opcional<input type="number" name="capacity" min="1" defaultValue={edit?.capacity}/></label>
 <label>Usos por jugador<input type="number" name="per_player" required min="1" defaultValue={edit?.per_player||1}/></label>
 <label>Logo autorizado<input type="file" name="logo" accept="image/png,image/jpeg,image/webp"/></label>
 <label>Imagen comercial autorizada<input type="file" name="image" accept="image/png,image/jpeg,image/webp"/></label>
 <button type="submit" value="draft">Guardar borrador</button><button type="submit" value="publish">Publicar según fechas</button><button type="button" onClick={()=>show(false)}>Cancelar</button></form>}
 {rows.map(b=><article key={b.id} className="rm-box">
 <strong>{b.title} · {b.enabled?"Habilitado":"Desactivado"}</strong>
 <small>{b.sponsor} · {b.category}{b.perk?" · "+b.perk.label+" ("+(b.perk.eligibility==="ALL"?"Todos":"BLACK")+")":""} {b.event_id} · {b.views} vistas · {b.clicks} clics · {b.requests} solicitudes · {b.uses} canjes</small>
 <button onClick={()=>modify(b)}>Editar beneficio</button><button onClick={()=>void run(async()=>{await call("save",{...b,enabled:!b.enabled});return "Estado actualizado."})}>{b.enabled?"Desactivar":"Activar"}</button>
 </article>)}
 <h3>Historial de canjes</h3>
 {report.history?.length?report.history.map((h,i)=><p key={i}>{h.title} · {new Date(h.confirmed).toLocaleString("es-MX")} {h.discount!=null&&" · Ahorro $"+h.discount}</p>):<p>Sin canjes confirmados.</p>}
 {offset>0&&<button onClick={()=>void run(async()=>"",offset-25)}>Anterior</button>}
 {(rows.length===25||report.history?.length===25)&&<button onClick={()=>void run(async()=>"",offset+25)}>Siguiente</button>}
 </>}
 </fieldset>}
 </section>
}
