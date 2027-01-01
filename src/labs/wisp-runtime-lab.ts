import { RenderEngine } from '../engine/engine';
import { HTMLParser } from '../engine/html/parser';
import { validateWispSettings, WispNetworkBackend } from '../engine/wisp-network';
import { networkResponseOk, networkResponseText, type NetworkBackend, type NetworkResponse } from '../engine/network';

const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const address=$<HTMLInputElement>('address'),hosts=$<HTMLInputElement>('hosts'),allHosts=$<HTMLInputElement>('all-hosts');
const transportConsent=$<HTMLInputElement>('transport-consent'),scriptConsent=$<HTMLInputElement>('script-consent');
const authorize=$<HTMLButtonElement>('authorize'),status=$<HTMLElement>('status'),output=$<HTMLElement>('output'),canvas=$<HTMLCanvasElement>('surface');
async function boot(){
const config=await fetch('/config.json',{credentials:'omit',cache:'no-store'}).then(r=>r.json()) as {relay:string};
$<HTMLElement>('relay').textContent=config.relay;
let engine:RenderEngine|null=null, pending:AbortController|null=null, generation=0, loadedUrl='';
const say=(message:string)=>{status.textContent=message;};
function admitted(value:string):URL {
 const url=new URL(value);
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.origin===location.origin)throw Error('Solo destinos HTTPS públicos sin credenciales.');
 url.hash='';return url;
}
function scriptAllowed(response:NetworkResponse,html:string,approved:string):boolean {
 if(response.url!==approved||response.responsePost||Object.keys(response.headers).some(k=>k.toLowerCase()==='content-security-policy'))return false;
 if((response.headers['content-type']??'').split(';')[0].trim().toLowerCase()!=='text/html')return false;
 const doc=HTMLParser.parseDocument(html).getDocument();
 if(doc.getElementsByTagName('meta',512,20000).some(m=>m.getAttribute('http-equiv')?.trim().toLowerCase()==='content-security-policy'))return false;
 // No part of the lab claims module loading or integrity verification.
 const nodes=doc.getElementsByTagName('script',33,20000);
 if(nodes.length>32||nodes.some(s=>s.hasAttribute('integrity')||s.hasAttribute('nomodule')||(s.getAttribute('type')??'').trim().toLowerCase()==='module'))return false;
 return true;
}
async function navigate(value:string,withScripts=false) {
 const epoch=++generation;
 pending?.abort();pending=new AbortController();const signal=pending.signal;
 // Fresh engine/document per navigation; no previous runtime, timers or
 // per-document permission survives any navigation, even a failed response.
 engine?.destroy();engine=null;loadedUrl='';authorize.disabled=true;scriptConsent.checked=false;output.textContent='';
 if(!transportConsent.checked){say('Autoriza primero el transporte WISP.');return;}
 try{
  const url=admitted(value);
  const relay=new WispNetworkBackend(validateWispSettings({relay:config.relay,mode:allHosts.checked?'public':'exact',hosts:hosts.value.split(',').map(v=>v.trim()).filter(Boolean)}));
  say('Cargando HTML por WISP…');
  const response=await relay.request({url:url.href,destination:'document',signal});
  if(epoch!==generation||signal.aborted)return;
  if(!networkResponseOk(response))throw Error('HTTP '+response.status);
  const html=networkResponseText(response),final=admitted(response.url).href;
  const execute=withScripts&&scriptAllowed(response,html,url.href);
  if(html.length>2*1024*1024)throw Error('Documento demasiado grande para el laboratorio (2 MiB).');
  // This wrapper is private to the isolated lab. Do not enable or change the
  // production runtime network APIs. Existing direct guest Lua fetch is also
  // blocked by the dedicated server CSP (no remote HTTPS connect-src).
  const network:NetworkBackend={
   imageViaNetwork:()=>true,
   async request(request){
    signal.throwIfAborted();
    const dest=request.destination;
    if(dest==='fetch'||dest==='module')throw Error('Red guest y módulos no habilitados en este laboratorio.');
    const target=new URL(request.url,final);
    if(target.protocol==='data:'&&dest==='image')return relay.request({...request,url:target.href,signal});
    if(target.origin===location.origin)throw Error('Recursos del anfitrión no accesibles al documento.');
    admitted(target.href);
    if(dest==='script'){
     if(!execute||target.origin!==new URL(final).origin)throw Error('Script externo de otro origen o sin autorización.');
     const result=await relay.requestExperimentalClassicScript(target.href,final,signal);
     const mime=(result.headers['content-type']??'').split(';')[0].trim().toLowerCase();
     if(!['application/javascript','text/javascript','application/ecmascript','text/ecmascript','text/lua','application/lua','text/plain'].includes(mime))throw Error('MIME de script no admitido.');
     if((typeof result.body==='string'?result.body.length:result.body.byteLength)>256*1024)throw Error('Script demasiado grande.');
     return result;
    }
    return relay.request({...request,url:target.href,signal});
   }
  };
  const next=new RenderEngine({canvas,viewport:{width:900,height:600},dpr:1,networkBackend:network,pageScripting:{javascript:execute,lua:execute}});
  // Existing engine navigation requests enter a fresh static load. Schedule
  // disposal after the current guest callback, then cancel its lease.
  next.loadUrl=async target=>{if(engine===next&&epoch===generation)queueMicrotask(()=>{if(engine===next&&epoch===generation)void navigate(target,false);});};
  engine=next;
  (window as any).__AURORA_LAB_ENGINE__=next; // only this dedicated isolated test origin
  await next.loadDocument(html,final,{signal});
  if(epoch!==generation||signal.aborted)return;
  loadedUrl=final;address.value=final;authorize.disabled=false;
  say(execute?'EXPERIMENTAL: JavaScript y Lua del motor habilitados para este documento.':withScripts?'Autorización revocada o documento incompatible (redirección, CSP, módulo o integridad). Modo estático.':'Modo estático. Para ejecutar, autoriza y recarga esta URL exacta.');
  output.textContent='URL final: '+final;
 }catch(error){if(epoch===generation&&!signal.aborted)say(String((error as Error).message??error));}
}
$<HTMLFormElement>('navigation').addEventListener('submit',e=>{e.preventDefault();void navigate(address.value,false);});
authorize.addEventListener('click',()=>{if(loadedUrl&&address.value===loadedUrl&&scriptConsent.checked)void navigate(loadedUrl,true);else say('Autoriza explícitamente la URL cargada.');});
$<HTMLButtonElement>('disable').addEventListener('click',()=>{if(loadedUrl)void navigate(loadedUrl,false);});
allHosts.addEventListener('change',()=>{hosts.disabled=allHosts.checked;});
transportConsent.addEventListener('change',()=>{if(!transportConsent.checked){++generation;pending?.abort();engine?.destroy();engine=null;loadedUrl='';authorize.disabled=true;say('Transporte desactivado.');}});
window.addEventListener('pagehide',()=>{pending?.abort();engine?.destroy();});

}
void boot().catch(error=>sayBootError(error));
function sayBootError(error:unknown){$<HTMLElement>('status').textContent=String(error);}
