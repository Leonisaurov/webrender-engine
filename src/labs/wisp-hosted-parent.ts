import { WispNetworkBackend, validateWispSettings } from '../engine/wisp-network';
import { networkResponseOk, networkResponseText, type NetworkResponse } from '../engine/network';
import { HTMLParser } from '../engine/html/parser';

const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const relayInput=$<HTMLInputElement>('relay'),hosts=$<HTMLInputElement>('hosts'),publicHosts=$<HTMLInputElement>('public-hosts');
const address=$<HTMLInputElement>('address'),transport=$<HTMLInputElement>('transport-consent'),scriptConsent=$<HTMLInputElement>('script-consent');
const run=$<HTMLButtonElement>('authorize'),status=$<HTMLElement>('status'),container=$<HTMLElement>('frame-container');
const localDemo=new URL('target/lua-observatory/index.html',location.href).href,localCss=new URL('target/lua-observatory/observatorio.css',location.href).href;
const MAX_DOCUMENT=2*1024*1024,MAX_RESOURCE=8*1024*1024,MAX_TOTAL=16*1024*1024,MAX_REQUESTS=48;
type Lease={controller:AbortController;backend:WispNetworkBackend|null;local:boolean;ownedRelay:boolean;ownedCss:NetworkResponse|null;frame:HTMLIFrameElement|null;port:MessagePort|null;nonce:string;url:string;execute:boolean;requests:number;bytes:number;ids:Set<number>;initialized:boolean;loads:number;ready:boolean};
let active:Lease|null=null,loadedUrl='',loadedLocal=false,loadedOwnedRelay=false;
const say=(message:string)=>{status.textContent=message;};
function revoke(){const old=active;active=null;loadedUrl='';loadedLocal=false;loadedOwnedRelay=false;scriptConsent.checked=false;run.disabled=true;if(old){old.controller.abort();old.port?.close();old.frame?.remove();}}
function remote(value:string):URL{
 if(typeof value!=='string'||value.length>4096)throw Error('URL inválida o demasiado larga.');
 const u=new URL(value);
 if(u.origin===location.origin)throw Error('Este es el origen anfitrión. Usa una de las dos pruebas explícitas del observatorio (local o vía WISP).');
 if(u.protocol!=='https:'||u.username||u.password||u.port)throw Error('Solo destinos HTTPS públicos remotos sin credenciales.');
 u.hash='';return u;
}
async function localResource(url:string,signal:AbortSignal):Promise<NetworkResponse>{
 if(url!==localDemo&&url!==localCss)throw Error('Solo la demostración local conocida está autorizada.');
 const r=await fetch(url,{credentials:'omit',redirect:'error',mode:'same-origin',cache:'no-store',signal});
 const length=Number(r.headers.get('content-length')??0);
 if(length>MAX_DOCUMENT)throw Error('Recurso local demasiado grande.');
 if(r.url!==url)throw Error('Recurso local inválido.');
 const reader=r.body?.getReader(),chunks:Uint8Array[]=[];let total=0;
 if(reader){try{for(;;){const next=await reader.read();if(next.done)break;total+=next.value.byteLength;if(total>MAX_DOCUMENT){await reader.cancel();throw Error('Recurso local demasiado grande.');}chunks.push(next.value);}}finally{reader.releaseLock();}}
 const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return {status:r.status,statusText:r.statusText,url:r.url,redirected:r.redirected,type:r.type,headers:Object.fromEntries(r.headers.entries()),body:bytes};
}
function scriptAllowed(r:NetworkResponse,html:string,approved:string):boolean{
 if(r.url!==approved||r.redirected||r.responsePost||Object.keys(r.headers).some(k=>k.toLowerCase()==='content-security-policy'))return false;
 if((r.headers['content-type']??'').split(';')[0].trim().toLowerCase()!=='text/html')return false;
 const doc=HTMLParser.parseDocument(html).getDocument();
 if(doc.getElementsByTagName('meta',512,20000).some(m=>m.getAttribute('http-equiv')?.trim().toLowerCase()==='content-security-policy'))return false;
 const nodes=doc.getElementsByTagName('script',33,20000);
 return nodes.length<=32&&!nodes.some(s=>s.hasAttribute('integrity')||s.hasAttribute('nomodule')||(s.getAttribute('type')??'').trim().toLowerCase()==='module');
}
function size(body:string|Uint8Array):number{return typeof body==='string'?new TextEncoder().encode(body).byteLength:body.byteLength;}
function fail(lease:Lease,message:string){if(active!==lease)return;revoke();say(message);}
async function handle(lease:Lease,data:unknown){
 if(active!==lease||lease.controller.signal.aborted||!lease.port||!data||typeof data!=='object')return;
 const d=data as Record<string,unknown>;
 if(d.kind==='ready'){
  if(lease.ready)return;lease.ready=true;loadedUrl=lease.url;loadedLocal=lease.local;loadedOwnedRelay=lease.ownedRelay;address.value=lease.url;run.disabled=false;
  say(lease.ownedRelay?(lease.execute?'WISP · Observatorio Lua aislado; HTML y CSS verificados por SHA-256.':'WISP · observatorio estático verificado por relay. Puedes autorizar Lua.'):lease.local?(lease.execute?'LOCAL · Lua aislado, sin WISP.':'LOCAL · vista estática, sin WISP. Puedes autorizar Lua.'):(lease.execute?'EXPERIMENTAL: documento aislado con runtimes existentes.':'Modo estático: autoriza esta URL exacta para habilitar los scripts.'));
  return;
 }
 if(d.kind==='navigate'){
  let target:string;
  try{target=remote(String(d.url)).href;}catch{fail(lease,'Navegación no admitida; autorización descartada.');return;}
  revoke();address.value=target;say('Navegación solicitada. Permiso revocado; pulsa Cargar estático para continuar.');return;
 }
 if(d.kind==='error'){fail(lease,'El documento aislado no se pudo cargar.');return;}
 if(d.kind!=='resource')return;
 const id=d.id;
 if(typeof id!=='number'||!Number.isSafeInteger(id)||id<1||lease.ids.has(id)||++lease.requests>MAX_REQUESTS){
   fail(lease,'Límite de solicitudes del documento alcanzado.');return;
 }
 lease.ids.add(id);
 const reply=(message:object)=>{if(active===lease&&!lease.controller.signal.aborted)lease.port?.postMessage({kind:'reply',id,...message});};
 try{
  if(Object.keys(d).some(k=>!['kind','id','url','destination'].includes(k)))throw Error('Metadatos de petición inválidos.');
  if(typeof d.url!=='string'||typeof d.destination!=='string'||!['stylesheet','svg','image','script'].includes(d.destination))throw Error('Recurso no admitido.');
  const dest=d.destination;
  const target=lease.local||lease.ownedRelay?new URL(d.url):remote(d.url);
  // The parent is the authorized WISP host. Child has no arbitrary network,
  // methods, headers, cookies, credentials or access to any host resource.
  const signal=lease.controller.signal;
  let response:NetworkResponse;
  if(lease.local||lease.ownedRelay){
   if(dest!=='stylesheet'||target.href!==localCss)throw Error('Solo la hoja CSS de la demostración local.');
   if(lease.ownedRelay){if(!lease.ownedCss)throw Error('Hoja CSS exacta no verificada.');response=lease.ownedCss;}
   else response=await localResource(target.href,signal);
  }else if(dest==='script'){
   if(!lease.execute||target.origin!==new URL(lease.url).origin)throw Error('Script no autorizado.');
   response=await lease.backend!.requestExperimentalClassicScript(target.href,lease.url,signal);
   const mime=(response.headers['content-type']??'').split(';')[0].trim().toLowerCase();
   if(!['application/javascript','text/javascript','application/ecmascript','text/ecmascript','text/lua','application/lua'].includes(mime)||size(response.body)>256*1024)throw Error('Script fuera de los límites del laboratorio.');
  }else{
   response=await lease.backend!.request({url:target.href,destination:dest as 'stylesheet'|'svg'|'image',signal});
  }
  const n=size(response.body);
  if(n>MAX_RESOURCE||lease.bytes+n>MAX_TOTAL)throw Error('Límite de bytes del documento alcanzado.');
  lease.bytes+=n;
  // Only required resource metadata, never cookies or arbitrary host data.
  reply({response:{status:response.status,statusText:response.statusText,url:response.url,redirected:response.redirected,type:response.type,headers:{'content-type':response.headers['content-type']??''},body:response.body}});
 }catch{reply({error:'Recurso WISP no admitido o no disponible.'});}
}

window.addEventListener('message',event=>{
 const lease=active;
 if(!lease||!lease.frame||event.source!==lease.frame.contentWindow||event.origin!=='null'||lease.initialized||event.data?.kind!=='aurora-mount'||event.data?.nonce!==lease.nonce)return;
 lease.initialized=true;
 const channel=new MessageChannel();lease.port=channel.port1;
 channel.port1.onmessage=e=>void handle(lease,e.data);
 channel.port1.onmessageerror=()=>fail(lease,'Mensaje aislado no válido.');
 // Opaque sandbox has no target origin; the exact frame/window source and
 // unguessable fresh lease are checked above, the channel is transferred once.
 lease.frame.contentWindow!.postMessage({kind:'aurora-channel',nonce:lease.nonce},'*',[channel.port2]);
 const payload=mountPayload.get(lease);mountPayload.delete(lease);
 if(!payload){fail(lease,'Autorización de documento vencida.');return;}
 channel.port1.postMessage({kind:'mount',...payload});
});
const mountPayload=new WeakMap<Lease,{html:string;url:string;execute:boolean;local:boolean;ownedRelay:boolean}>();
async function navigate(value:string,approveScripts:boolean,local=false,ownedRelay=false){
 const allowed=approveScripts&&loadedUrl===value&&scriptConsent.checked;revoke();
 if(!local&&!transport.checked){say('Autoriza primero el transporte.');return;}
 try{
  if((local||ownedRelay)&&value!==localDemo)throw Error('Solo se permite el observatorio público conocido.');
  if(ownedRelay&&(location.origin!=='https://leonisaurov.github.io'||publicHosts.checked))throw Error('Prueba WISP: usa el Pages oficial y hosts exactos; añade leonisaurov.github.io.');
  const requested=local||ownedRelay?new URL(localDemo):remote(value);
  const backend=local?null:new WispNetworkBackend(validateWispSettings({relay:relayInput.value,hosts:hosts.value.split(',').map(x=>x.trim()).filter(Boolean),mode:publicHosts.checked?'public':'exact'}));
  const lease:Lease={controller:new AbortController(),backend,local,ownedRelay,ownedCss:null,frame:null,port:null,nonce:Array.from(crypto.getRandomValues(new Uint8Array(24)),x=>x.toString(16).padStart(2,'0')).join(''),url:requested.href,execute:false,requests:0,bytes:0,ids:new Set(),initialized:false,loads:0,ready:false};
  active=lease;say(ownedRelay?'Cargando los objetos públicos exactos por WISP…':local?'Cargando observatorio local, sin WISP…':'Cargando documento por WISP…');
  try{
   const response=ownedRelay?await backend!.requestOwnedObservatoryFixture('document',lease.controller.signal):local?await localResource(localDemo,lease.controller.signal):await backend!.request({url:requested.href,destination:'document',signal:lease.controller.signal,redirect:allowed?'error':'follow'});
   if(active!==lease||lease.controller.signal.aborted)return;
   if(!networkResponseOk(response))throw Error('HTTP '+response.status);
   const html=networkResponseText(response);lease.bytes=size(html);
   if(lease.bytes>MAX_DOCUMENT)throw Error('Documento demasiado grande (2 MiB).');
   // Verify both immutable relay objects before the frame can execute anything.
   // The child later receives only the already-verified stylesheet bytes.
   if(ownedRelay){lease.ownedCss=await backend!.requestOwnedObservatoryFixture('stylesheet',lease.controller.signal);if(active!==lease||lease.controller.signal.aborted)return;}
   lease.url=local||ownedRelay?localDemo:remote(response.url).href;
   lease.execute=allowed&&scriptAllowed(response,html,requested.href);
   if(allowed&&!lease.execute)say('Documento incompatible: se mantiene estático.');
   mountPayload.set(lease,{html,url:lease.url,execute:lease.execute,local:lease.local||lease.ownedRelay,ownedRelay:lease.ownedRelay});
   const frame=document.createElement('iframe');lease.frame=frame;
   frame.title='Documento aislado de Aurora';frame.setAttribute('sandbox','allow-scripts');frame.referrerPolicy='no-referrer';
   frame.addEventListener('load',()=>{if(active===lease&&++lease.loads>1)fail(lease,'Marco reemplazado; permiso revocado.');});
   frame.src=new URL('wisp-hosted-frame.html#'+lease.nonce,location.href).href;
   container.replaceChildren(frame);
   setTimeout(()=>{if(active===lease&&!lease.ready)fail(lease,'El marco aislado no confirmó la carga.');},45000);
  }catch(error){if(active===lease)fail(lease,String((error as Error).message??error));}
 }catch(error){say(String((error as Error).message??error));}
}
$<HTMLFormElement>('navigation').addEventListener('submit',event=>{event.preventDefault();void navigate(address.value,false);});
run.addEventListener('click',()=>{if(loadedUrl&&address.value===loadedUrl&&scriptConsent.checked)void navigate(loadedUrl,true,loadedLocal,loadedOwnedRelay);else say('Autoriza explícitamente la URL cargada.');});
$<HTMLButtonElement>('disable').addEventListener('click',()=>{if(loadedUrl)void navigate(loadedUrl,false,loadedLocal,loadedOwnedRelay);else revoke();});
$<HTMLButtonElement>('load-local').addEventListener('click',()=>void navigate(localDemo,false,true));
$<HTMLButtonElement>('load-owned-relay').addEventListener('click',()=>void navigate(localDemo,false,false,true));
transport.addEventListener('change',()=>{if(!transport.checked){revoke();say('Transporte desactivado.');}});
publicHosts.addEventListener('change',()=>{hosts.disabled=publicHosts.checked;});
window.addEventListener('pagehide',revoke);
