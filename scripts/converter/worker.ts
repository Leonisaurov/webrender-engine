import {convert,convertLuaBundle} from './convert.ts';
self.onmessage=(event:MessageEvent)=>{
  try {const {source,from,strategy,luaBundle}=event.data??{};if(luaBundle!==undefined&&(source!==undefined||from!=='lua'||strategy!=='fidelity'))throw new Error('Paquete Lua requiere conversión explícita Fidelidad, sin fuente alternativa.');const result=luaBundle===undefined?convert(source,from,strategy):convertLuaBundle(luaBundle);self.postMessage({ok:true,...result});}
  catch(error:any){self.postMessage({ok:false,message:String(error?.message??error).slice(0,1000)});}
};
