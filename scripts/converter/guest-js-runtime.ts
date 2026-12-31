// Seis Tonos semantic runtime, executed ONLY inside the isolated Aurora QuickJS page guest.
// Copyright © 2026 Leonisaurov (MIT); see vendor/LICENSE.
import { LuaHost, type LuaValue } from './vendor/luaHost.ts';
import { toBytes, fromBytes } from './vendor/lexer.ts';
import { CANVAS_METHODS, CANVAS_PROPS } from '../../src/engine/graphics/lua-canvas2d-profile.ts';

const doc = globalThis.document;
const readable = new Set(['textContent','id','className','value']);
const attrPattern = /^(?:id|class|title|width|height|data-[\w-]+|aria-[\w-]+)$/i;
function stringArg(value: LuaValue | undefined): string {
  if (typeof value !== 'string') throw new Error('El adaptador DOM requiere una cadena Lua.');
  return fromBytes(value);
}
function canvasScalar(value:LuaValue|undefined):string|number|boolean {
  if(typeof value==='string')return fromBytes(value);
  if(typeof value==='boolean')return value;
  if(typeof value==='bigint'&&value<=BigInt(Number.MAX_SAFE_INTEGER)&&value>=BigInt(Number.MIN_SAFE_INTEGER))return Number(value);
  if(typeof value==='number'&&Number.isFinite(value))return value;
  throw new Error('Canvas requiere argumentos escalares finitos.');
}
function canvasValue(value:LuaValue|undefined,type:'string'|'number'|'boolean'){
  const v=canvasScalar(value);if(typeof v!==type)throw new Error('Tipo de propiedad Canvas incompatible: '+type);return v;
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
  function wrap(o:any, kind:'document'|'element'|'context'='element'):LuaValue {
    if(o==null)return null;
    const existing=cache.get(o);if(existing)return existing;
    const u=H.newUserdata(o,0),mt=H.newTable();cache.set(o,u);u.meta=mt;
    const fn=(name:string, f:(a:LuaValue[])=>LuaValue[])=>H.fn(name,a=>{
      if(a[0]!==u)throw new Error('Método DOM sin receptor válido.');
      return f(a.slice(1));
    });
    let methods: Record<string, LuaValue> = Object.create(null);
    const isCanvas=kind==='element'&&String(o.tagName).toLowerCase()==='canvas';
    if(kind==='document'){
      methods.getElementById=fn('getElementById',a=>[wrap(o.getElementById(stringArg(a[0])))]);
      methods.querySelector=fn('querySelector',a=>[wrap(o.querySelector(stringArg(a[0])))]);
    }else if(kind==='context'){
      for(const [name,spec] of Object.entries(CANVAS_METHODS))methods[name]=fn(name,args=>{
        if(args.length<spec.min||args.length>spec.max)throw new Error('Número de argumentos Canvas inválido: '+name);
        const actual=args.map(canvasScalar);
        if(name==='fill'||name==='clip'){
          if(actual.length&&!['nonzero','evenodd'].includes(actual[0] as string))throw new Error('Solo reglas de relleno Canvas escalares.');
        }else for(let i=0;i<actual.length;i++){
          const expected=(name==='fillText'||name==='strokeText')&&i===0?'string':(name==='arc'&&i===5)||(name==='ellipse'&&i===7)?'boolean':'number';
          if(typeof actual[i]!==expected||expected==='number'&&Math.abs(actual[i] as number)>1e7)throw new Error('Canvas '+name+': argumento '+(i+1)+' debe ser '+expected);
        }
        const result=o[name](...actual);return result===undefined?[]:[outputScalar(result)];
      });
    }else{
      if(isCanvas)methods.getContext=fn('getContext',args=>{
        if(args.length!==1||stringArg(args[0])!=='2d')throw new Error('Solo Canvas 2D está incluido en la conversión.');
        return [wrap(o.getContext('2d'),'context')];
      });
      methods.setAttribute=fn('setAttribute',a=>{
        const key=stringArg(a[0]);if(!attrPattern.test(key)||/^(width|height)$/i.test(key)&&!isCanvas)throw new Error('Atributo DOM fuera del perfil: '+key);
        o.setAttribute(key,stringArg(a[1]));return [];
      });
      methods.getAttribute=fn('getAttribute',a=>{
        const key=stringArg(a[0]);if(!attrPattern.test(key)||/^(width|height)$/i.test(key)&&!isCanvas)throw new Error('Atributo DOM fuera del perfil: '+key);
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
      if(kind==='context'&&Object.prototype.hasOwnProperty.call(CANVAS_PROPS,key))return [outputScalar(o[key])];
      if(kind==='element'&&(readable.has(key)||isCanvas&&['width','height'].includes(key)))return [outputScalar(o[key])];
      throw new Error('Propiedad DOM fuera del perfil: '+key);
    });
    H.setNative(mt,'__newindex',a=>{
      const key=stringArg(a[1]);
      if(kind==='context'&&Object.prototype.hasOwnProperty.call(CANVAS_PROPS,key)){o[key]=canvasValue(a[2],CANVAS_PROPS[key]);return [];}
      if(isCanvas&&['width','height'].includes(key)){o[key]=canvasValue(a[2],'number');return [];}
      if(kind!=='element'||!readable.has(key))throw new Error('Propiedad DOM no editable en el perfil: '+key);
      o[key]=stringArg(a[2]);return [];
    });
    return u;
  }
  H.setGlobal('document',wrap(doc,'document'));
  begin();main(H,[]);
}
Object.defineProperty(globalThis,'__AuroraConvertedLuaRun',{value:start,configurable:false,writable:false});
