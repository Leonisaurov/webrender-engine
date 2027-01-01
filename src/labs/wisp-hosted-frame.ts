import { RenderEngine } from '../engine/engine';
import type { NetworkBackend,NetworkResponse } from '../engine/network';
const nonce=location.hash.slice(1),origin=new URL(location.href).origin;
const localDemo=new URL('target/lua-observatory/index.html',location.href).href,localCss=new URL('target/lua-observatory/observatorio.css',location.href).href;
const label=document.getElementById('frame-status')!;
if(!/^[0-9a-f]{48}$/.test(nonce))throw new Error('Missing isolated lease');
let port:MessagePort|null=null,engine:RenderEngine|null=null,sequence=0;
let mounted=false;
const waiting=new Map<number,{resolve:(v:NetworkResponse)=>void;reject:(e:Error)=>void}>();
window.addEventListener('message',event=>{
 if(port||event.source!==parent||event.origin!==origin||event.data?.kind!=='aurora-channel'||event.data?.nonce!==nonce||event.ports.length!==1)return;
 port=event.ports[0];
 port.onmessage=event=>{
  const d=event.data;
  if(d?.kind==='mount'&&!mounted){mounted=true;void mount(d);}
  if(d?.kind==='reply'&&Number.isSafeInteger(d.id)){
   const job=waiting.get(d.id);if(!job)return;waiting.delete(d.id);
   if(d.error)job.reject(new Error('Recurso WISP no admitido.'));else job.resolve(d.response as NetworkResponse);
  }
 };
 port.onmessageerror=()=>{label.textContent='Canal aislado inválido.';engine?.destroy();};
});
parent.postMessage({kind:'aurora-mount',nonce},origin);
async function mount(d:{html:string;url:string;execute:boolean;local:boolean;ownedRelay:boolean}){
 try{
  if(typeof d.html!=='string'||typeof d.url!=='string'||typeof d.execute!=='boolean'||typeof d.local!=='boolean'||typeof d.ownedRelay!=='boolean'||(d.ownedRelay&&!d.local)||d.html.length>2*1024*1024)throw Error('Invalid mount');
  const url=new URL(d.url);
  if(d.local?url.href!==localDemo:(url.protocol!=='https:'||url.username||url.password||url.port||url.origin===origin))throw Error('Invalid document');
  const network:NetworkBackend={
   imageViaNetwork:value=>!value.startsWith('data:')&&!value.startsWith('blob:'),
   request(request){
    if(!port||!['stylesheet','svg','image','script'].includes(request.destination))return Promise.reject(new Error('Red guest y módulos no habilitados.'));
    const target=new URL(request.url,url);
    if(d.local?(request.destination!=='stylesheet'||target.href!==localCss):(target.protocol!=='https:'||target.origin===origin||target.username||target.password||target.port))return Promise.reject(new Error('Destino no admitido.'));
    if(request.signal?.aborted)return Promise.reject(new DOMException('Aborted','AbortError'));
    if(waiting.size>=16)return Promise.reject(new Error('Límite de cola.'));
    const id=++sequence;
    return new Promise((resolve,reject)=>{
     const signal=request.signal;
     const abort=()=>{waiting.delete(id);reject(new DOMException('Aborted','AbortError'));};
     signal?.addEventListener('abort',abort,{once:true});
     waiting.set(id,{resolve:v=>{signal?.removeEventListener('abort',abort);resolve(v);},reject:e=>{signal?.removeEventListener('abort',abort);reject(e);}});
     port!.postMessage({kind:'resource',id,url:target.href,destination:request.destination});
    });
   }
  };
  const canvas=document.getElementById('surface') as HTMLCanvasElement;
  engine=new RenderEngine({canvas,viewport:{width:900,height:600},dpr:1,networkBackend:network,pageScripting:{javascript:d.execute,lua:d.execute}});
  // Any navigation from guest is an advisory; parent revokes this whole frame.
  engine.loadUrl=async url=>{port?.postMessage({kind:'navigate',url});};
  (window as any).__AURORA_HOSTED_ENGINE__=engine;
  await engine.loadDocument(d.html,url.href);
  label.textContent=d.ownedRelay?'Observatorio aislado · WISP verificado':d.local?'Observatorio local aislado · sin WISP':d.execute?'Documento experimental aislado':'Documento estático aislado';
  port?.postMessage({kind:'ready'});
 }catch{label.textContent='No se pudo cargar el documento.';port?.postMessage({kind:'error'});}
}
window.addEventListener('pagehide',()=>{engine?.destroy();for(const job of waiting.values())job.reject(new DOMException('Aborted','AbortError'));waiting.clear();port?.close();});
