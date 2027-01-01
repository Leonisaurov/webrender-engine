import { getQuickJSModule } from './runtime';
import type { QuickJSContext, QuickJSHandle, QuickJSRuntime } from 'quickjs-emscripten-core';
import type { RenderEngine } from '../engine';
import type { Document, Element } from '../dom/nodes';
import { networkResponseOk, networkResponseText, type NetworkResponse } from '../network';
import type { WispNetworkBackend } from '../wisp-network';

/** Deliberately narrow one-shot realm. Do NOT install ScriptRuntime globals:
 * that runtime has storage, asynchronous network, media, workers and broad DOM
 * capabilities not yet qualified for an arbitrary WISP page. */
const SAFE_TEXT_TAGS=new Set(['div','span','p','h1','h2','h3','h4','h5','h6','strong','em','b','i','small','label','button','li','pre','code','output','section','article','header','footer','main']);
const MAX_SCRIPT_BYTES=65536,MAX_TOTAL_BYTES=131072,MAX_SCRIPTS=8;
const MAX_TEXT=16384,MAX_HOST_CALLS=128,MAX_VISITED=20000;
export type WispScriptResult={executed:number;skipped:number;errors:number;reason:string;elapsedMs:number};

export async function runWispClassicExperiment(
 engine:RenderEngine,backend:WispNetworkBackend,response:NetworkResponse,document:Document,
 isCurrent:()=>boolean,signal:AbortSignal,
):Promise<WispScriptResult>{
 const started=performance.now();
 const result:WispScriptResult={executed:0,skipped:0,errors:0,reason:'',elapsedMs:0};
 const finish=(reason:string)=>{result.reason=reason;result.elapsedMs=performance.now()-started;return result;};
 let vm:QuickJSRuntime|null=null,ctx:QuickJSContext|null=null;
 const ownSignal=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
 const current=()=>!ownSignal.aborted&&isCurrent()&&engine.document===document;
 const warn=(message:string)=>{if(current())engine.log('[WISP JS] '+message,'warn','engine');};
 try{
  if(!current())return finish('cancelado');
  // Fail closed instead of partially interpreting CSP or script integrity.
  if(Object.keys(response.headers).some(k=>k.toLowerCase()==='content-security-policy')||
    document.getElementsByTagName('meta',512,MAX_VISITED).some(meta=>meta.getAttribute('http-equiv')?.trim().toLowerCase()==='content-security-policy')){
    warn('No se ejecutan scripts cuando hay CSP; aún no se implementa su política.');return finish('CSP');
  }
  if((response.headers['content-type']??'').split(';')[0].trim().toLowerCase()!=='text/html'){
    warn('Solo documentos HTML.');return finish('tipo de documento no admitido');
  }
  const scripts=document.getElementsByTagName('script',64,MAX_VISITED);
  if(scripts.length>MAX_SCRIPTS){warn('Límite de 8 scripts por documento.');return finish('límite de scripts');}
  const sourceUrl=new URL(response.url);
  let documentBase=sourceUrl;
  const base=document.getElementsByTagName('base',16,MAX_VISITED).find(node=>node.hasAttribute('href'));
  if(base){
    documentBase=new URL(base.getAttribute('href')??'',sourceUrl);
    if(documentBase.origin!==sourceUrl.origin||documentBase.protocol!=='https:'||documentBase.username||documentBase.password){
      warn('Base URL de otro origen no admitida.');return finish('base URL');
    }
  }
  const module=await getQuickJSModule();
  if(!current())return finish('cancelado');
  vm=module.newRuntime();
  if(!vm||typeof vm.setMemoryLimit!=='function'||typeof vm.setMaxStackSize!=='function'||typeof vm.setInterruptHandler!=='function')
    throw new Error('QuickJS resource caps unavailable');
  vm.setMemoryLimit(16*1024*1024);vm.setMaxStackSize(256*1024);
  let deadline=performance.now()+150,executionMs=0,calls=0,consoleCount=0,totalBytes=0;
  vm.setInterruptHandler(()=>!current()||performance.now()>deadline);
  ctx=vm.newContext();
  deadline=performance.now()+150;
  const c=ctx!;
  const validCall=()=>current()&&performance.now()<=deadline&&++calls<=MAX_HOST_CALLS;
  const boundedString=(h:QuickJSHandle,limit:number):string|null=>{
    if(c.typeof(h)!=='string')return null;
    const len=c.getProp(h,'length');let size:number;
    try{size=c.getNumber(len);}finally{len.dispose();}
    return Number.isFinite(size)&&size<=limit?c.getString(h):null;
  };
  const nodeFor=(id:QuickJSHandle):Element|null=>{
    const key=boundedString(id,128);if(key===null)return null;
    try{
      const node=document.getElementById(key,MAX_VISITED);
      return node&&SAFE_TEXT_TAGS.has(node.tagName)&&node.childNodes.length<=64&&node.childNodes.every(child=>child.nodeType===3)?node:null;
    }catch{return null;}
  };
  const bind=(name:string,fn:(...args:QuickJSHandle[])=>QuickJSHandle)=>{
    const handle=c.newFunction(name,fn);try{c.setProp(c.global,name,handle);}finally{handle.dispose();}
  };
  bind('__wispHasText',id=>validCall()&&id&&nodeFor(id)?c.true:c.false);
  bind('__wispReadText',id=>{
    if(!validCall()||!id)return c.undefined;
    const node=nodeFor(id);if(!node)return c.undefined;
    try{return c.newString(node.textContentBounded(64,MAX_TEXT));}catch{return c.undefined;}
  });
  bind('__wispWriteText',(id,value)=>{
    if(!validCall()||!id||!value)return c.false;
    const node=nodeFor(id),text=boundedString(value,MAX_TEXT);
    if(!node||text===null||new TextEncoder().encode(text).byteLength>MAX_TEXT)return c.false;
    node.textContent=text;return c.true;
  });
  bind('__wispConsole',(...args)=>{
    if(!validCall()||consoleCount++>=20)return c.undefined;
    const text=args.slice(0,8).map(arg=>{
      const type=c.typeof(arg);
      if(type==='string')return boundedString(arg,512)??'[texto excede límite]';
      if(type==='number')return String(c.getNumber(arg));
      if(type==='boolean'||type==='undefined')return type==='undefined'?'undefined':String(c.dump(arg));
      return '['+type+']';
    }).join(' ');
    engine.log('[WISP JS] '+text,'info','page');return c.undefined;
  });
  const boot=c.evalCode(`(() => {
    const has=globalThis.__wispHasText, read=globalThis.__wispReadText, write=globalThis.__wispWriteText, log=globalThis.__wispConsole;
    delete globalThis.__wispHasText;delete globalThis.__wispReadText;delete globalThis.__wispWriteText;delete globalThis.__wispConsole;
    const doc=Object.freeze({getElementById(id){
      if(typeof id!=='string'||!has(id))return null;
      return Object.freeze({get textContent(){return read(id);},set textContent(v){
        if(typeof v!=='string'||!write(id,v))throw new Error('DOM text limit or unsupported node');
      }});
    }});
    Object.defineProperties(globalThis,{
      document:{value:doc},window:{value:globalThis},self:{value:globalThis},
      location:{value:Object.freeze({href:${JSON.stringify(sourceUrl.href)},origin:${JSON.stringify(sourceUrl.origin)}})},
      console:{value:Object.freeze({log,info:log,warn:log,error:log})}
    });
  })();`,'<wisp-restricted-bootstrap>');
  if(boot.error){boot.error.dispose();throw new Error('Restricted realm bootstrap failed');}boot.value.dispose();
  for(const script of scripts){
    if(!current())return finish('cancelado');
    if(executionMs>=600||calls>=MAX_HOST_CALLS){warn('Presupuesto de ejecución agotado.');return finish('límite de ejecución');}
    const type=(script.getAttribute('type')??'').trim().toLowerCase();
    if((type&&!['text/javascript','application/javascript'].includes(type))||
      ['async','defer','integrity','nomodule'].some(name=>script.hasAttribute(name))){
      result.skipped++;warn('Script no admitido (módulo, modo diferido, integridad o tipo).');continue;
    }
    let code='';
    const src=script.getAttribute('src');
    try{
      if(src){
        const target=new URL(src,documentBase);
        if(target.origin!==sourceUrl.origin||target.protocol!=='https:'||target.username||target.password)throw new Error('origin rejected');
        const loaded=await backend.requestExperimentalClassicScript(target.href,sourceUrl.href,ownSignal);
        if(!current())return finish('cancelado');
        const mime=(loaded.headers['content-type']??'').split(';')[0].trim().toLowerCase();
        if(!networkResponseOk(loaded)||!['text/javascript','application/javascript','text/ecmascript','application/ecmascript'].includes(mime))throw new Error('MIME or HTTP status rejected');
        if(typeof loaded.body!=='string'&&loaded.body.byteLength>MAX_SCRIPT_BYTES)throw new Error('source size rejected');
        code=networkResponseText(loaded);
      }else code=script.textContentBounded(64,MAX_SCRIPT_BYTES);
    }catch{result.skipped++;warn('Script omitido: origen, respuesta o tamaño no admitido.');continue;}
    const size=new TextEncoder().encode(code).byteLength;
    if(size>MAX_SCRIPT_BYTES||totalBytes+size>MAX_TOTAL_BYTES){result.skipped++;warn('Límite de código JavaScript.');continue;}
    totalBytes+=size;
    const before=performance.now();deadline=before+Math.min(150,600-executionMs);
    try{
      const evaluated=c.evalCode(code,'<wisp-classic-script>');
      if(evaluated.error){evaluated.error.dispose();result.errors++;warn('Script interrumpido o API no soportada; no se ejecutarán más scripts.');return finish('error o límite de script');}
      evaluated.value.dispose();result.executed++;
    }catch{result.errors++;warn('Script interrumpido; no se ejecutarán más scripts.');return finish('error o límite de script');}
    finally{executionMs+=performance.now()-before;}
    // Intentionally do not run pending Promise jobs, timers or event handlers.
    // This realm is discarded on completion; asynchronous APIs are unsupported.
  }
  return finish('completado (solo scripts clásicos síncronos)');
 }catch{warn('No se pudo iniciar el experimento limitado.');return finish('no disponible o límite');}
 finally{try{ctx?.dispose();}finally{vm?.dispose();}}
}
