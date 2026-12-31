// Seis Tonos semantic runtime, executed ONLY inside the isolated Aurora QuickJS page guest.
// Copyright © 2026 Leonisaurov (MIT); see vendor/LICENSE.
import { LuaHost, type LuaValue } from './vendor/luaHost.ts';
import { toBytes, fromBytes } from './vendor/lexer.ts';

const doc = globalThis.document;
const readable = new Set(['textContent','id','className','value']);
const attrPattern = /^(?:id|class|title|data-[\w-]+|aria-[\w-]+)$/i;
function stringArg(value: LuaValue | undefined): string {
  if (typeof value !== 'string') throw new Error('El adaptador DOM requiere una cadena Lua.');
  return fromBytes(value);
}
function outputScalar(value: unknown): LuaValue {
  if (value == null) return null;
  if (typeof value === 'string') return toBytes(value);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return Number.isSafeInteger(value) ? BigInt(value) : value;
  throw new Error('Tipo DOM fuera del perfil de conversión.');
}
function start(main: (H:LuaHost,args:LuaValue[])=>unknown) {
  if (typeof main !== 'function') throw new TypeError('Programa convertido inválido.');
  let messages = 0, bytes = 0, listeners = 0;
  const H = new LuaHost({web:false, console:{write(text,stream){
    H.out.length=0;
    if(++messages>1000 || (bytes+=text.length)>64000) throw new Error('Presupuesto de salida de la conversión agotado.');
    const value=fromBytes(text);
    if(stream==='stderr') console.error(value); else console.log(value);
  }}});
  H.maxSteps=500000; H.maxMillis=250;
  function begin(){H.steps=0;H.beginRun(250);}
  const cache = new WeakMap<object, LuaValue>();
  function wrap(o:any, documentNode=false):LuaValue {
    if(o==null)return null;
    const existing=cache.get(o);if(existing)return existing;
    const u=H.newUserdata(o,0),mt=H.newTable();cache.set(o,u);u.meta=mt;
    const fn=(name:string, f:(a:LuaValue[])=>LuaValue[])=>H.fn(name,a=>{
      if(a[0]!==u)throw new Error('Método DOM sin receptor válido.');
      return f(a.slice(1));
    });
    let methods: Record<string, LuaValue> = Object.create(null);
    if(documentNode){
      methods.getElementById=fn('getElementById',a=>[wrap(o.getElementById(stringArg(a[0])))]);
      methods.querySelector=fn('querySelector',a=>[wrap(o.querySelector(stringArg(a[0])))]);
    }else{
      methods.setAttribute=fn('setAttribute',a=>{
        const key=stringArg(a[0]);if(!attrPattern.test(key))throw new Error('Atributo DOM fuera del perfil: '+key);
        o.setAttribute(key,stringArg(a[1]));return [];
      });
      methods.getAttribute=fn('getAttribute',a=>{
        const key=stringArg(a[0]);if(!attrPattern.test(key))throw new Error('Atributo DOM fuera del perfil: '+key);
        return [outputScalar(o.getAttribute(key))];
      });
      methods.addEventListener=fn('addEventListener',a=>{
        if(a.length!==2||stringArg(a[0])!=='click')throw new Error('Perfil de conversión: solo click sin opciones.');
        if(H.typeName(a[1])!=='function')throw new Error('Callback Lua inválido.');
        if(++listeners>32)throw new Error('Límite de eventos de la conversión.');
        const callback=a[1];o.addEventListener('click',()=>{begin();H.callValue(callback,[]);});return [];
      });
    }
    H.setNative(mt,'__index',a=>{
      const key=stringArg(a[1]);if(Object.prototype.hasOwnProperty.call(methods,key))return [methods[key]];
      if(!documentNode&&readable.has(key))return [outputScalar(o[key])];
      throw new Error('Propiedad DOM fuera del perfil: '+key);
    });
    H.setNative(mt,'__newindex',a=>{
      const key=stringArg(a[1]);
      if(documentNode||!readable.has(key))throw new Error('Propiedad DOM no editable en el perfil: '+key);
      o[key]=stringArg(a[2]);return [];
    });
    return u;
  }
  H.setGlobal('document',wrap(doc,true));
  begin();main(H,[]);
}
Object.defineProperty(globalThis,'__AuroraConvertedLuaRun',{value:start,configurable:false,writable:false});
