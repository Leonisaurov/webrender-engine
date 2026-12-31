// Seis Tonos semantic runtime, executed ONLY inside the isolated Aurora QuickJS page guest.
// Copyright © 2026 Leonisaurov (MIT); see vendor/LICENSE.
import { LuaHost, type LuaValue } from './vendor/luaHost.ts';
import { toBytes, fromBytes } from './vendor/lexer.ts';
import { GAME_EVENTS,GAME_EVENT_FIELDS,GAME_ATTR,MAX_GAME_LISTENERS,MAX_GAME_TIMERS } from './game-host-profile.ts';
import { CANVAS_METHODS, CANVAS_PROPS } from '../../src/engine/graphics/lua-canvas2d-profile.ts';

const doc = globalThis.document;
const readable = new Set(['textContent','id','className','value']);
const rectFields = new Set(['x','y','width','height','top','right','bottom','left']);
function styleValue(value:string):string {
  // Games need inert inline styling, not fetching resources or legacy CSS
  // execution. CSS escapes are excluded so the resource-token guard is exact.
  if(value.length>16384 || /[\\]|(?:url|image-set|expression)\s*\(|@import/i.test(value)) throw new Error('Estilo activo o demasiado grande fuera del perfil.');
  return value;
}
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
type Chunk=(H:LuaHost,args:LuaValue[])=>unknown;
function start(main:Chunk, bundle?:ReadonlyArray<readonly [string,Chunk]>) {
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
  function wrap(o:any, kind:'document'|'element'|'context'|'window'|'storage'|'event'|'rect'|'classlist'|'style'='element'):LuaValue {
    if(o==null)return null;
    const existing=cache.get(o);if(existing)return existing;
    const u=H.newUserdata(o,0),mt=H.newTable();cache.set(o,u);u.meta=mt;
    const fn=(name:string, f:(a:LuaValue[])=>LuaValue[])=>H.fn(name,a=>{
      if(a[0]!==u)throw new Error('Método DOM sin receptor válido.');
      return f(a.slice(1));
    });
    const methods: Record<string, LuaValue> = Object.create(null);
    const isCanvas=kind==='element'&&String(o.tagName).toLowerCase()==='canvas';
    if(kind==='document'){
      methods.getElementById=fn('getElementById',a=>[wrap(o.getElementById(stringArg(a[0])))]);
      methods.querySelector=fn('querySelector',a=>[wrap(o.querySelector(stringArg(a[0])))]);
    }else if(kind==='storage'){
      methods.getItem=fn('getItem',a=>{
        if(a.length!==1)throw new Error('getItem requiere una clave.');
        return [outputScalar(o.getItem(stringArg(a[0])))];
      });
      methods.setItem=fn('setItem',a=>{
        if(a.length!==2)throw new Error('setItem requiere clave y valor.');
        o.setItem(stringArg(a[0]),stringArg(a[1]));return [];
      });
      methods.removeItem=fn('removeItem',a=>{if(a.length!==1)throw new Error('removeItem requiere una clave.');o.removeItem(stringArg(a[0]));return [];});
    }else if(kind==='classlist'&&bundle){
      methods.toggle=fn('toggle',a=>{if(a.length<1||a.length>2||a.length===2&&typeof a[1]!=='boolean')throw new Error('classList.toggle requiere token y booleano opcional.');const token=stringArg(a[0]);if(!token||token.length>128||/\s/.test(token))throw new Error('Token de clase inválido.');return [!!(a.length===1?o.toggle(token):o.toggle(token,a[1]))];});
    }else if(kind==='style'&&bundle){
      methods.setProperty=fn('setProperty',a=>{if(a.length!==2)throw new Error('style.setProperty requiere nombre y valor.');const key=stringArg(a[0]);if(!['width','height','opacity','transform','display','color','margin','padding'].includes(key))throw new Error('Propiedad de estilo fuera del perfil: '+key);o.setProperty(key,styleValue(stringArg(a[1])));return [];});
    }else if(kind==='event'){
      methods.preventDefault=fn('preventDefault',a=>{
        if(a.length)throw new Error('preventDefault no acepta argumentos.');
        o.preventDefault();return [];
      });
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
    }else if(kind==='element'){
      methods.getBoundingClientRect=fn('getBoundingClientRect',a=>{
        if(a.length)throw new Error('getBoundingClientRect no acepta argumentos.');
        return [wrap(o.getBoundingClientRect(),'rect')];
      });
      if(isCanvas)methods.getContext=fn('getContext',args=>{
        if(args.length!==1||stringArg(args[0])!=='2d')throw new Error('Solo Canvas 2D está incluido en la conversión.');
        return [wrap(o.getContext('2d'),'context')];
      });
      methods.setAttribute=fn('setAttribute',a=>{
        const key=stringArg(a[0]);if(!GAME_ATTR.test(key)||/^(width|height)$/i.test(key)&&!isCanvas)throw new Error('Atributo DOM fuera del perfil: '+key);
        const value=stringArg(a[1]);o.setAttribute(key,key.toLowerCase()==='style'?styleValue(value):value);return [];
      });
      methods.getAttribute=fn('getAttribute',a=>{
        const key=stringArg(a[0]);if(!GAME_ATTR.test(key)||/^(width|height)$/i.test(key)&&!isCanvas)throw new Error('Atributo DOM fuera del perfil: '+key);
        return [outputScalar(o.getAttribute(key))];
      });
    }
    if(kind==='element'||kind==='document'||kind==='window'){
      const registrations=new Map<string,Set<LuaValue>>();
      methods.addEventListener=fn('addEventListener',a=>{
        if(a.length!==2)throw new Error('addEventListener requiere evento y callback.');
        const name=stringArg(a[0]),callback=a[1];
        if(!GAME_EVENTS.has(name))throw new Error('Evento fuera del perfil de conversión: '+name);
        if(H.typeName(callback)!=='function')throw new Error('Callback Lua inválido.');
        let registered=registrations.get(name);
        if(!registered){registered=new Set();registrations.set(name,registered);}
        if(registered.has(callback))return [];
        if(listeners>=MAX_GAME_LISTENERS)throw new Error('Límite de eventos de la conversión.');
        o.addEventListener(name,(event:any)=>{begin();H.callValue(callback,[wrap(event,'event')]);});
        registered.add(callback);listeners++;return [];
      });
    }
    H.setNative(mt,'__index',a=>{
      const key=stringArg(a[1]);if(Object.prototype.hasOwnProperty.call(methods,key))return [methods[key]];
      if(kind==='window'&&key==='localStorage')return [wrap(o.localStorage,'storage')];
      if(kind==='window'&&['innerWidth','innerHeight'].includes(key))return [outputScalar(o[key])];
      if(kind==='event'&&GAME_EVENT_FIELDS.has(key))return [outputScalar(o[key])];
      if(kind==='rect'&&rectFields.has(key))return [outputScalar(o[key])];
      if(kind==='context'&&Object.prototype.hasOwnProperty.call(CANVAS_PROPS,key))return [outputScalar(o[key])];
      if(kind==='element'&&bundle&&key==='classList')return [wrap(o.classList,'classlist')];
      if(kind==='element'&&bundle&&key==='style')return [wrap(o.style,'style')];
      if(kind==='element'&&bundle&&key==='disabled')return [outputScalar(o.disabled)];
      if(kind==='element'&&(readable.has(key)||isCanvas&&['width','height'].includes(key)))return [outputScalar(o[key])];
      throw new Error('Propiedad DOM fuera del perfil: '+key);
    });
    H.setNative(mt,'__newindex',a=>{
      const key=stringArg(a[1]);
      if(kind==='context'&&Object.prototype.hasOwnProperty.call(CANVAS_PROPS,key)){o[key]=canvasValue(a[2],CANVAS_PROPS[key]);return [];}
      if(isCanvas&&['width','height'].includes(key)){o[key]=canvasValue(a[2],'number');return [];}
      if(kind==='element'&&bundle&&key==='disabled'){if(typeof a[2]!=='boolean')throw new Error('disabled requiere booleano.');o.disabled=a[2];return [];}
      if(kind!=='element'||!readable.has(key))throw new Error('Propiedad DOM no editable en el perfil: '+key);
      o[key]=stringArg(a[2]);return [];
    });
    return u;
  }
  H.setGlobal('document',wrap(doc,'document'));
  H.setGlobal('window',wrap(globalThis,'window'));
  // These are the guest's existing native QuickJS timers; JS runtime owns
  // cancellation and document-generation disposal. Lua IDs stay exact ints.
  const timers=new Map<number,'timeout'|'interval'>();
  for(const kind of ['timeout','interval'] as const){
    H.expose(kind==='timeout'?'setTimeout':'setInterval',args=>{
      if(args.length!==2||H.typeName(args[0])!=='function')throw new Error('Temporizador requiere callback y demora.');
      const callback=args[0],delay=canvasScalar(args[1]);
      if(typeof delay!=='number'||delay<0||delay>60000||kind==='interval'&&delay<10)throw new Error('Demora fuera del perfil de conversión (intervalos ≥ 10 ms).');
      if(timers.size>=MAX_GAME_TIMERS)throw new Error('Límite de temporizadores de la conversión.');
      let id:number;
      const invoke=()=>{
        if(timers.get(id)!==kind)return;
        if(kind==='timeout')timers.delete(id);
        begin();H.callValue(callback,[]);
      };
      id=Number(kind==='timeout'?globalThis.setTimeout(invoke,delay):globalThis.setInterval(invoke,delay));
      timers.set(id,kind);return [BigInt(id)];
    });
  }
  function clear(args:LuaValue[]){
    if(args.length!==1)throw new Error('Cancelar temporizador requiere ID.');
    const id=canvasScalar(args[0]);
    if(typeof id!=='number'||!Number.isSafeInteger(id))throw new Error('ID de temporizador inválido.');
    const kind=timers.get(id);if(!kind)return [];
    timers.delete(id);
    if(kind==='timeout')globalThis.clearTimeout(id);else globalThis.clearInterval(id);
    return [];
  }
  H.expose('clearTimeout',clear);H.expose('clearInterval',clear);
  if(bundle){
    const chunks=new Map<string,Chunk>(),cache=new Map<string,LuaValue>(),loading=new Set<string>();
    if(bundle.length>16)throw new Error('Demasiados módulos Lua locales.');
    for(const entry of bundle){const [name,chunk]=entry;if(typeof name!=='string'||!/^\.\/[A-Za-z0-9_-]{1,100}$/.test(name)||typeof chunk!=='function'||chunks.has(name))throw new Error('Identidad de módulo Lua local inválida.');chunks.set(name,chunk);}
    H.expose('require',args=>{
      if(args.length!==1)throw new Error('require necesita un módulo local.');const name=stringArg(args[0]),chunk=chunks.get(name);
      if(!chunk)throw new Error('Módulo Lua local no declarado: '+name);
      if(cache.has(name))return [cache.get(name)!];if(loading.has(name))throw new Error('Ciclo de módulos Lua no incluido: '+name);
      loading.add(name);try{const result=chunk(H,[]);if(!Array.isArray(result)||result.length!==1||H.typeName(result[0])!=='table')throw new Error('El módulo Lua local debe devolver una tabla: '+name);cache.set(name,result[0]);return [result[0]];}finally{loading.delete(name);}
    });
    let activeTasks=0;const task=H.newTable();
    H.setNative(task,'spawn',args=>{
      if(args.length!==1||H.typeName(args[0])!=='function'||activeTasks>=32)throw new Error('task.spawn requiere un callback y capacidad disponible.');
      activeTasks++;return [H.spawnTask(args[0],[],250,e=>console.error('task.spawn: '+(typeof e==='string'?fromBytes(e):H.typeName(e))),()=>{activeTasks--;})];
    });
    H.setNative(task,'wait',function*(args){
      if(!H.canAwaitTask())throw new Error('task.wait debe ejecutarse dentro de task.spawn.');
      // Native Aurora: tonumber(delay) or 0, clamped to 0–60,000 milliseconds.
      const value=H.callValue(H.getGlobal('tonumber'),[args[0]??null])[0];const number=typeof value==='number'||typeof value==='bigint'?Number(value):0;const delay=Math.max(0,Math.min(60000,number||0));
      if(timers.size>=MAX_GAME_TIMERS)throw new Error('Límite de temporizadores durante task.wait.');let id:number;
      const future=H.createFuture(new Promise<LuaValue[]>(resolve=>{id=Number(globalThis.setTimeout(()=>{timers.delete(id);begin();resolve([]);},delay));timers.set(id,'timeout');}),()=>{timers.delete(id);globalThis.clearTimeout(id);});
      return yield* H.awaitFuture(future);
    });
    H.setGlobal('task',task);
  }
  begin();main(H,[]);
}
Object.defineProperty(globalThis,'__AuroraConvertedLuaRun',{value:start,configurable:false,writable:false});

Object.defineProperty(globalThis,'__AuroraConvertedLuaRunBundle',{value:(modules:ReadonlyArray<readonly [string,Chunk]>,scripts:ReadonlyArray<Chunk>)=>{if(!Array.isArray(modules)||!Array.isArray(scripts)||!scripts.length||modules.length+scripts.length>16||scripts.some(f=>typeof f!=='function'))throw new Error('Paquete Lua convertido inválido.');start((H)=>{for(const script of scripts){H.steps=0;H.beginRun(250);script(H,[]);}},modules);},configurable:false,writable:false});
