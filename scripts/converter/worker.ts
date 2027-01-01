import {convert,convertLuaBundle,convertJsBundle} from './convert.ts';
self.onmessage=(event:MessageEvent)=>{
  const requestId=event.data?.requestId;
  const tagged=Number.isSafeInteger(requestId)&&requestId>0;
  if(event.data?.type==='init'&&tagged){self.postMessage({type:'ready',requestId});return;}
  const start=performance.now();
  const reply=(result:Record<string,unknown>)=>self.postMessage(tagged?{...result,type:'result',requestId,computeMs:performance.now()-start}:result);
  try {const {source,from,strategy,luaBundle,jsBundle}=event.data??{};if(luaBundle!==undefined&&(source!==undefined||from!=='lua'||strategy!=='fidelity'))throw new Error('Paquete Lua requiere conversión explícita Fidelidad, sin fuente alternativa.');if(jsBundle!==undefined&&(source!==undefined||luaBundle!==undefined||from!=='javascript'||strategy!=='fidelity'))throw new Error('Paquete JavaScript requiere conversión explícita Fidelidad, sin fuente alternativa.');const result=jsBundle!==undefined?convertJsBundle(jsBundle):luaBundle===undefined?convert(source,from,strategy):convertLuaBundle(luaBundle);reply({ok:true,...result});}
  catch(error:any){reply({ok:false,message:String(error?.message??error).slice(0,1000)});}
};
