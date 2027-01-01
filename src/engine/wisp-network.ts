import { validateGuestHttpRequest, browserFetchNetworkBackend, type NetworkBackend, type NetworkRequest, type NetworkResponse } from './network';

export type WispHostMode = 'exact' | 'public';
export type WispUserAgent = 'aurora' | 'firefox-compatible';
export interface WispSettings { relay: string; hosts: string[]; mode: WispHostMode; userAgent: WispUserAgent; }
const maxHosts=16, maxConcurrent=2, maxQueued=32, maxPost=64*1024, maxBody=8*1024*1024;
const timeoutMs=45000;
const allowedDestinations=new Set(['document','stylesheet','svg','image']);
const DNS=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
// DNS syntax checks are not DNS resolution. The authorized relay must check
// every resolved address is globally routable before dialing the validated IP.
const reservedSuffix=/\.(?:localhost|local|internal|home|lan|arpa|test|invalid|example|onion|alt)$/i;
function validHost(host:string):boolean {
  const last=host.slice(host.lastIndexOf('.')+1);
  return host.length<=253 && DNS.test(host) && !/^(?:\d+|0x[0-9a-f]+)$/i.test(last) &&
    !reservedSuffix.test(host);
}
function canonicalHost(host:string):string {
  const normalized=host.toLowerCase().replace(/\.$/,'');
  if(!validHost(normalized))throw new Error('Host no válido: usa un nombre DNS público, no IP ni dominio local/reservado');
  return normalized;
}
/** Accept copied URLs without interpreting their path as an authorization wildcard. */
export function normalizeWispHost(raw:string):string {
  if(typeof raw!=='string')throw new Error('Host no válido');
  const value=raw.trim();
  if(!value||/[\\\s\x00-\x1f\x7f]/.test(value))throw new Error('Host no válido: URL ambigua o con espacios');
  const explicit=/^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  const input=explicit?value:'https://'+value;
  if(!/^https:\/\//i.test(input))throw new Error('Solo se admiten destinos HTTPS');
  const authority=input.slice(input.indexOf('://')+3).split(/[/?#]/,1)[0];
  // Do not let WHATWG URL repair malformed authorities, percent-encoded host
  // names, userinfo or numeric literals into unexpected destinations.
  if(!/^[a-z0-9.-]+(?::[0-9]+)?$/i.test(authority))
    throw new Error('Host no válido: sin credenciales, IP ni autoridad ambigua');
  let url:URL;
  try{url=new URL(input);}catch{throw new Error('Host no válido: URL incorrecta');}
  if(url.protocol!=='https:'||url.username||url.password||url.port)
    throw new Error('Solo HTTPS en el puerto 443, sin credenciales');
  return canonicalHost(url.hostname);
}
export function validateWispSettings(raw:{relay:string;hosts:string[];mode?:WispHostMode;userAgent?:WispUserAgent}):WispSettings {
  const mode=raw?.mode===undefined?'exact':raw.mode;
  const userAgent=raw?.userAgent===undefined?'aurora':raw.userAgent;
  if(userAgent!=='aurora'&&userAgent!=='firefox-compatible')throw new Error('Perfil User-Agent no válido');
  if(mode!=='exact'&&mode!=='public')throw new Error('Modo WISP no válido');
  if(typeof raw?.relay!=='string'||!Array.isArray(raw.hosts)||raw.hosts.length>maxHosts||
    (mode==='exact'&&raw.hosts.length<1))
    throw new Error('Configura un relay y, en modo exacto, entre 1 y 16 hosts permitidos');
  const relay=new URL(raw.relay);
  if(relay.protocol!=='wss:'||relay.username||relay.password||relay.search||relay.hash||relay.pathname!=='/wisp-general/'||raw.relay.includes('?')||raw.relay.includes('#'))
    throw new Error('El relay debe ser WSS /wisp-general/ sin credenciales ni parámetros');
  const hosts=[...new Set(raw.hosts.map(normalizeWispHost))];
  return {relay:relay.href,hosts,mode,userAgent};
}

interface WorkerReply {status:number;statusText:string;headers:Record<string,string>;body:Uint8Array;url:string;}
function transfer(settings:WispSettings, url:URL, method:string, body:Uint8Array, signal?:AbortSignal,formOrigin='',trusted=false,contentType='',bodyPresent=method==='POST'):Promise<WorkerReply> {
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(new DOMException('Carga cancelada','AbortError'));return;}
    // A worker isolates the Go bridge, callbacks, socket, certificate store and
    // resource buffers from the document/guest. It is terminated on all exits.
    const worker=new Worker(new URL('assets/wisp-worker.js',location.href));
    let done=false;
    let timeout:number|undefined;
    const settle=(error?:Error,value?:WorkerReply)=>{
      if(done)return;done=true;
      if(timeout!==undefined)clearTimeout(timeout);
      signal?.removeEventListener('abort',abort);
      worker.terminate();
      if(error)reject(error);else resolve(value!);
    };
    const abort=()=>settle(new DOMException('Carga cancelada','AbortError'));
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted){abort();return;}
    timeout=window.setTimeout(()=>settle(new Error('WISP: tiempo de espera agotado')),timeoutMs);
    worker.onerror=()=>settle(new Error('WISP: no se pudo iniciar el transporte'));
    worker.onmessageerror=()=>settle(new Error('WISP: respuesta inválida'));
    worker.onmessage=({data})=>{
      if(typeof data?.error==='string'){settle(new Error(data.error));return;}
      const result=data?.result as WorkerReply|undefined;
      if(!result||!Number.isInteger(result.status)||result.status<200||result.status>599||
         !(result.body instanceof Uint8Array)||result.body.byteLength>maxBody||
         typeof result.headers!=='object'||typeof result.statusText!=='string'||result.url!==url.href){
        settle(new Error('WISP: respuesta inválida'));return;
      }
      settle(undefined,result);
    };
    worker.postMessage({relay:settings.relay,url:url.href,method,body,mode:settings.mode,hosts:settings.hosts,userAgent:settings.userAgent,formOrigin,trusted,contentType,bodyPresent});
  });
}

/** The browser's own fetch remains the only guest fetch/XHR/script/module
 * backend. This optional host-only transport is for explicit renderer
 * navigation and admitted static resources, not a CORS bypass for guest code. */
export class WispNetworkBackend implements NetworkBackend {
  readonly settings:WispSettings;
  private active=0;
  private waiting:Array<()=>void>=[];
  private navigation:AbortController|null=null;
  constructor(settings:WispSettings){this.settings=validateWispSettings(settings);}
  private external(url:string):boolean {
    try{const u=new URL(url,location.href);return (u.protocol==='http:'||u.protocol==='https:')&&u.origin!==location.origin;}catch{return false;}
  }
  // Also true for denied remote images: no silent <img src=...> fallback.
  imageViaNetwork = (url:string) => this.external(url);
  private admitted(url:URL):URL {
    let host:string;
    try{host=canonicalHost(url.hostname);}catch{throw new Error('WISP: destino HTTPS no autorizado');}
    if(url.protocol!=='https:' || url.port || url.username || url.password ||
      (this.settings.mode==='exact'&&!this.settings.hosts.includes(host)))
      throw new Error('WISP: destino HTTPS no autorizado');
    url.hostname=host;
    url.hash='';
    return url;
  }
  private async slot(signal:AbortSignal|undefined,fn:()=>Promise<WorkerReply>):Promise<WorkerReply> {
    if(signal?.aborted)throw new DOMException('Carga cancelada','AbortError');
    if(this.active>=maxConcurrent){
      if(this.waiting.length>=maxQueued)throw new Error('WISP: límite de cola alcanzado');
      await new Promise<void>((resolve,reject)=>{
        const remove=()=>{const i=this.waiting.indexOf(next);if(i>=0)this.waiting.splice(i,1);};
        const abort=()=>{remove();reject(new DOMException('Carga cancelada','AbortError'));};
        const next=()=>{signal?.removeEventListener('abort',abort);resolve();};
        this.waiting.push(next);
        signal?.addEventListener('abort',abort,{once:true});
        if(signal?.aborted)abort();
      });
      // Slot transferred by prior request; balance release even if aborted.
    }else this.active++;
    try{signal?.throwIfAborted();return await fn();}
    finally{
      const next=this.waiting.shift();
      if(next)next();else this.active--;
    }
  }
  request(request:NetworkRequest):Promise<NetworkResponse>{return this.requestInternal(request);}
  /** Only the privileged host's real-input form sink calls this API. */
  requestFormPost(request:{url:string;body:string;sourceUrl:string;signal?:AbortSignal}):Promise<NetworkResponse>{
    const source=this.admitted(new URL(request.sourceUrl));
    const target=this.admitted(new URL(request.url));
    if(source.origin!==target.origin||source.origin===location.origin)throw new Error('WISP: POST solo al origen HTTPS del documento');
    if(request.body.length>maxPost||!/^(?:[a-z0-9*_.+&=\-]|%[0-9a-f]{2})*$/i.test(request.body))throw new Error('WISP: formulario URL-encoded máximo 64 KiB');
    return this.requestInternal({url:target.href,destination:'document',method:'POST',body:request.body,signal:request.signal},source.origin);
  }
  /** Host-only developer requests, separate from document navigation and guest
   * Fetch/XHR. One explicit call, manual redirects, no ambient credentials. */
  async requestTrustedHttp(request:{url:string;method:string;body?:string|Uint8Array|null;contentType?:string;signal?:AbortSignal}):Promise<NetworkResponse>{
    const body=request.body??null;
    const contentType=request.contentType??'';
    const method=validateGuestHttpRequest(request.method,contentType?[['Content-Type',contentType]]:[],body);
    if(!['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'].includes(method))throw new Error('WISP: método de prueba no admitido');
    if(contentType&&(body===null || !['text/plain; charset=utf-8','application/json','application/x-www-form-urlencoded'].includes(contentType)))
      throw new Error('WISP: tipo de contenido de prueba no admitido');
    const url=this.admitted(new URL(request.url));
    if(!this.external(url.href))throw new Error('WISP: la solicitud de prueba no puede dirigirse al anfitrión');
    const bytes=typeof body==='string'?new TextEncoder().encode(body):body??new Uint8Array();
    if(bytes.byteLength>maxPost)throw new Error('WISP: cuerpo de prueba máximo 64 KiB');
    const response=await this.slot(request.signal,()=>transfer(this.settings,url,method,bytes,request.signal,'',true,contentType,body!==null));
    // Never automatically follow a redirect or resend a potentially admitted
    // mutation; the user must inspect the status and submit a new request.
    return {...response,redirected:false,type:'basic',responsePost:false};
  }
  /**
   * Host-only demonstration for the explicitly owner-published immutable
   * observatory. No URL, method, custom headers or body are supplied by callers.
   * This narrowly proves relay transport for these two public fixture objects;
   * all general same-origin WISP refusals remain unchanged.
   */
  async requestOwnedObservatoryFixture(kind:'document'|'stylesheet',signal?:AbortSignal):Promise<NetworkResponse>{
    const host='leonisaurov.github.io',origin='https://'+host;
    if(location.origin!==origin||this.settings.mode!=='exact'||!this.settings.hosts.includes(host))
      throw new Error('WISP observatorio: se requiere el origen oficial y una autorización de host exacto.');
    if(kind!=='document'&&kind!=='stylesheet')throw new Error('WISP observatorio: recurso no admitido.');
    const file=kind==='document'?'index.html':'observatorio.css';
    const expected=kind==='document'?'e428e7e0324bfe9515af816285a57838d1fc40357dc426686ee9afeac9120a3b':'f522f2f8bedba5828ba035fcc7c92854e309330162cb5d54f12c5483ad28ea49';
    const mime=kind==='document'?'text/html':'text/css';
    const url=this.admitted(new URL(origin+'/webrender-engine/target/lua-observatory/'+file));
    // Deliberately no normal browser fallback or automatic redirect. Existing
    // WSS/inner TLS and authorized relay DNS/IP checks still apply.
    const reply=await this.slot(signal,()=>transfer(this.settings,url,'GET',new Uint8Array(),signal));
    if(reply.status!==200||reply.url!==url.href||reply.headers.location||
      (reply.headers['content-type']??'').split(';')[0].trim().toLowerCase()!==mime||
      reply.body.byteLength>64*1024)throw new Error('WISP observatorio: respuesta exacta no admitida.');
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(reply.body).buffer)),b=>b.toString(16).padStart(2,'0')).join('');
    signal?.throwIfAborted();
    if(digest!==expected)throw new Error('WISP observatorio: SHA-256 no coincide; contenido rechazado.');
    return {...reply,redirected:false,type:'basic',responsePost:false};
  }
  /** Privileged one-shot experimental loader: same-origin classic script only.
   * Guest fetch/module/script requests never receive this authorization path. */
  requestExperimentalClassicScript(url:string,documentUrl:string,signal?:AbortSignal):Promise<NetworkResponse>{
    const source=this.admitted(new URL(documentUrl));
    const target=this.admitted(new URL(url,source));
    if(source.origin!==target.origin||source.origin===location.origin)throw new Error('WISP JS: script de otro origen no admitido');
    return this.requestInternal({url:target.href,destination:'script',method:'GET',signal},'',source.origin);
  }
  private async requestInternal(request:NetworkRequest,formOrigin='',scriptOrigin=''):Promise<NetworkResponse>{
    // Requests explicitly marked as guest Fetch/CORS never take this path.
    // Their existing browser adapter and virtual origin policy are unmodified.
    if(request.destination==='document'&&request.mode===undefined){
      this.navigation?.abort();
      this.navigation=new AbortController();
    }
    const guestDestination=request.destination==='fetch'||request.destination==='script'||request.destination==='module';
    if(guestDestination&&!scriptOrigin)return browserFetchNetworkBackend.request(request);
    const target=new URL(request.url,location.href);
    if(!['http:','https:','data:','blob:'].includes(target.protocol))throw new Error('WISP: destino HTTPS no autorizado');
    if(!this.external(request.url))return browserFetchNetworkBackend.request(request);
    if((!allowedDestinations.has(request.destination)&&!(scriptOrigin&&request.destination==='script'))||request.mode!==undefined)
      throw new Error('WISP: tipo de recurso o modo de petición no admitido');
    let url=this.admitted(new URL(request.url,location.href));
    if(scriptOrigin&&url.origin!==scriptOrigin)throw new Error('WISP JS: script de otro origen no admitido');
    const originalUrl=url.href;
    let method=(request.method??'GET').toUpperCase();
    if(method==='POST'&&!formOrigin)throw new Error('WISP: POST requiere envío explícito de formulario');
    if(!['GET','HEAD','POST'].includes(method))throw new Error('WISP: método HTTP no admitido');
    if(request.destination!=='document'&&method!=='GET'&&method!=='HEAD')throw new Error('WISP: solo lectura para recursos');
    let body=typeof request.body==='string'?new TextEncoder().encode(request.body):request.body??new Uint8Array();
    if(body.byteLength>maxPost||(method!=='POST'&&body.byteLength))throw new Error('WISP: cuerpo HTTP no admitido');
    if(request.headers&&Object.keys(request.headers).length)throw new Error('WISP: cabeceras personalizadas no admitidas');
    if(request.credentials&&request.credentials!=='omit')throw new Error('WISP: no se admiten credenciales');
    // Abort the entire admitted navigation's pending resources on replacement.
    const signals=[request.signal,this.navigation?.signal].filter((v):v is AbortSignal=>!!v);
    const combined=signals.length>0?new AbortController():null;
    const abort=()=>combined?.abort();
    for(const s of signals){s.addEventListener('abort',abort,{once:true});if(s.aborted)abort();}
    try{
      for(let i=0;i<=5;i++){
        const signal=combined?.signal;
        const response=await this.slot(signal,()=>transfer(this.settings,url,method,body,signal,method==='POST'?formOrigin:''));
        const redirect = [301,302,303,307,308].includes(response.status)&&response.headers.location;
        if(!redirect||request.redirect==='manual'){
          return {...response,redirected:url.href!==originalUrl,type:'basic',responsePost:method==='POST'};
        }
        if(request.redirect==='error'||i===5)throw new Error('WISP: redirección rechazada');
        url=this.admitted(new URL(response.headers.location,url));
        if(scriptOrigin&&url.origin!==scriptOrigin)throw new Error('WISP JS: redirección de script a otro origen no admitida');
        if((response.status===303&&method!=='HEAD')||((response.status===301||response.status===302)&&method==='POST')) {
          method='GET';body=new Uint8Array();
        } else if(method==='POST' && url.origin!==new URL(originalUrl).origin){
          throw new Error('WISP: no se reenvía POST a otro origen');
        }
      }
      throw new Error('WISP: redirección rechazada');
    }finally{for(const s of signals)s.removeEventListener('abort',abort);}
  }
}
