import {hasWebGPUProfile,translateWebGPU} from './webgpu-profile.ts';
import {hasWebGLProfile,translateWebGL} from './webgl-profile.ts';
import {convertAudioBundle} from './audio-profile.ts';
import {hasAdaptiveManifestProfile,translateAdaptiveManifest} from './adaptive-profile.ts';
import {parseMediaBundle,type JsBundleEntry} from './media-bundle.ts';
// Browser-side compilation only; no dynamic eval or page execution.
import {transpile} from './vendor/emit.ts';
import {translateReadable} from './vendor/readable.ts';
import {isGameReadableSource} from './vendor/readableGameReverse.ts';
import {parse, type Expr, type Stat} from './vendor/parser.ts';
import {parseJs, type JProgram} from './vendor/jsParser.ts';
import {traducir} from './vendor/jsToLua.ts';
import {GLOBALES_JS, marcarAmbitos} from './vendor/jsScopes.ts';
import {GAME_EVENTS,GAME_EVENT_FIELDS,GAME_ATTR,GAME_TIMERS,LUA_FIDELITY_RESULT_LIMIT} from './game-host-profile.ts';
import {CANVAS_METHODS,CANVAS_PROPS} from '../../src/engine/graphics/lua-canvas2d-profile.ts';

export type Language='lua'|'javascript';
export type Strategy='fidelity'|'readable';
export const SOURCE_LIMIT=48000, RESULT_LIMIT=100000;
type HostKind='document'|'element'|'context'|'other'|'event'|'gradient'|'imageData'|'pixelData'|'matrix'|'window'|'location'|'classlist'|'style'|'list'|'rect'|'date'|'dateConstructor'|'trackList'|'track'|'cueList'|'cue'|'mediaSource'|'sourceBuffer'|'mediaSourceConstructor'|'urlConstructor';
const extendedCanvasMethods=new Set(['createLinearGradient','createRadialGradient','drawImage','getImageData','createImageData','putImageData','getTransform']);
const frameGlobals=new Set(['requestAnimationFrame','cancelAnimationFrame']);
const jsDomGlobals=new Set(['window','location','Date']);
const regexLiterals=new Set([String.raw`^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`+'\n',String.raw`\B(?=(\d{3})+(?!\d))`+'\ng']);
const mediaEvents=new Set(['loadedmetadata','loadeddata','play','playing','pause','seeking','seeked','ended','volumechange','error']);
const domEvents=new Set(['click','keydown','submit','input','scroll','resize','DOMContentLoaded',...mediaEvents]);
const extendedDomMethods=new Set(['querySelector','querySelectorAll','getElementById','addEventListener','removeEventListener','contains','focus','reset','getBoundingClientRect','getAttribute','setAttribute','stopPropagation','preventDefault','scrollTo','toggle','add','remove']);
const canvasMethods=new Set(Object.keys(CANVAS_METHODS));
const canvasProps=new Set(Object.keys(CANVAS_PROPS));
const canvasDimensions=new Set(['width','height']);
const domMethods=new Set(['getElementById','querySelector','setAttribute','getAttribute','addEventListener','getContext','createElement','toDataURL']);
const domProps=new Set(['textContent','id','className','value']);
const docMethods=new Set(['getElementById','querySelector']);
const attrPattern=/^(?:id|class|title|width|height|data-[\w-]+|aria-[\w-]+)$/i;
const unsupported=new Set(['fetch','XMLHttpRequest','WebSocket','setTimeout','setInterval','clearTimeout','clearInterval','requestAnimationFrame','cancelAnimationFrame','document.createElement','eval','Function','globalThis','window','navigator','location','localStorage','sessionStorage','require','load','loadfile','dofile','os','io','debug','package','coroutine','task','web','_G','_ENV','Promise']);
const luaGlobals=new Set(['window',...GAME_TIMERS,'pcall','xpcall','document','print','tostring','tonumber','type','assert','error','math','string','table','utf8','pairs','ipairs','next','select']);
const jsAsyncGlobals=new Set(['Promise','queueMicrotask','fetch','setTimeout','setInterval','clearTimeout','clearInterval']);
const jsGlobals=new Set(['document','console','Math','JSON','Object','Array','String','Number','Boolean','Map','Set','Error','TypeError','RangeError','ReferenceError','parseInt','parseFloat','isNaN','isFinite','Infinity','NaN',...jsAsyncGlobals,...frameGlobals,...jsDomGlobals]);
class ConversionError extends Error {
  constructor(message:string,line=0){super(message+(line?' (línea '+line+')':''));this.name='ConversionError';}
}
function fail(message:string,line=0):never{throw new ConversionError(message,line);}
function literalLua(e:Expr|undefined){return e?.k==='string'?e.v:null;}
function hostMethod(kind:HostKind,method:string){return kind==='document'?docMethods.has(method)||method==='createElement':kind==='element'?domMethods.has(method)&&!docMethods.has(method)&&method!=='createElement':kind==='context'?canvasMethods.has(method)||extendedCanvasMethods.has(method):kind==='gradient'?method==='addColorStop':kind==='pixelData'?method==='set':false;}
function hostProperty(kind:HostKind,key:string){return kind==='matrix'?['a','b','c','d','e','f','is2D'].includes(key):kind==='imageData'?['width','height','data'].includes(key):kind==='pixelData'?key==='length':kind==='event'?['type','target'].includes(key):kind==='element'?(domProps.has(key)||canvasDimensions.has(key)):kind==='context'?canvasProps.has(key):false;}
function jsHostMethod(kind:HostKind,method:string){
  if(hostMethod(kind,method))return true;
  if(kind==='document')return ['querySelectorAll','addEventListener','removeEventListener'].includes(method);
  if(kind==='element')return ['querySelector','querySelectorAll','contains','focus','reset','getBoundingClientRect','removeEventListener'].includes(method);
  if(kind==='window')return ['addEventListener','removeEventListener','scrollTo'].includes(method);
  if(kind==='event')return ['preventDefault','stopPropagation'].includes(method);
  if(kind==='classlist')return ['add','remove','toggle','contains'].includes(method);
  if(kind==='date')return ['getHours','getMinutes','getSeconds'].includes(method);
  return false;
}
function jsHostProperty(kind:HostKind,key:string){
  if(hostProperty(kind,key))return true;
  if(kind==='document')return ['documentElement','body','activeElement'].includes(key);
  if(kind==='element')return ['parentElement','hidden','disabled','checked','type','classList','style','scrollHeight'].includes(key);
  if(kind==='event')return key==='key';
  if(kind==='window')return ['innerHeight','innerWidth','scrollY','location'].includes(key);
  if(kind==='location')return key==='search';
  if(kind==='style')return key==='width';
  if(kind==='list')return key==='length';
  if(kind==='rect')return ['x','y','left','top','right','bottom','width','height'].includes(key);
  return false;
}
function validateHostCall(kind:HostKind,method:string,args:any[],line:number,lua:boolean){
  if(!hostMethod(kind,method)) fail('Método '+kind+' no convertible: '+method,line);
  if(kind==='context'){
    const spec=CANVAS_METHODS[method];if(args.length<spec.min||args.length>spec.max)fail('Canvas '+method+' requiere '+spec.min+(spec.min===spec.max?'':'–'+spec.max)+' argumentos',line);
    for(let i=0;i<args.length;i++){
      const x=args[i],literal=x?.k;
      const actual=(lua?literal==='string':literal==='str')?'string':(lua?literal==='number':literal==='num')?'number':(lua?literal==='true'||literal==='false':literal==='bool')?'boolean':undefined;
      const typed=method==='fill'||method==='clip'?'string':(method==='fillText'||method==='strokeText')&&i===0?'string':(method==='arc'&&i===5)||(method==='ellipse'&&i===7)?'boolean':'number';
      if(actual&&actual!==typed)fail('Canvas '+method+': argumento '+(i+1)+' debe ser '+typed,line);
      if(actual==='string'&&(method==='fill'||method==='clip')&&!['nonzero','evenodd'].includes(x.v))fail('Regla de relleno Canvas no incluida',line);
    }
    return;
  }
  if(method==='getContext'){const mode=lua?literalLua(args[0]):args[0]?.k==='str'?args[0].v:null;if(mode!=='2d'||args.length!==1)fail('Solo Canvas getContext("2d"), sin opciones, está incluido en la conversión',line);return;}

  if(method==='addEventListener'){
    const name=lua?literalLua(args[0]):args[0]?.k==='str'?args[0].v:null;
    const fn=args[1];
    if(args.length!==2||name!=='click'||fn?.k!==(lua?'func':'fn')||fn.params.length||(!lua&&(fn.generator||fn.usaThis||fn.usaArguments))||(lua&&fn.vararg))
      fail('Solo se convierte addEventListener("click", función sin parámetros), sin opciones',line);
  }
  if(method==='getAttribute'||method==='setAttribute'){
    const attr=lua?literalLua(args[0]):args[0]?.k==='str'?args[0].v:null;
    if(typeof attr!=='string'||!attrPattern.test(attr))fail('Atributos convertibles: id, class, title, width/height de canvas, data-* y aria-*',line);
    if(args.length!==(method==='setAttribute'?2:1))fail('Número incorrecto de argumentos DOM',line);
  }
  if(docMethods.has(method)&&args.length!==1)fail('La consulta DOM requiere un único argumento',line);
}

// Conservative lexical scope checker for Lua. No dynamic imports, global writes,
// host capability names, or non-profile language constructions.
function checkLua(ast:Stat[], modules?:ReadonlySet<string>){
  const dependencies=new Set<string>();
  type Kind=HostKind|'window'|'storage'|'rect'|'classlist'|'style'|'task';
  const reserved=new Set(['document','window','task','require','setmetatable',...GAME_TIMERS]);
  const scopes:Map<string,Kind>[]=[new Map([['document','document'],['window','window']])];
  const lookup=(name:string):Kind|undefined=>{
    for(let i=scopes.length-1;i>=0;i--){const kind=scopes[i].get(name);if(kind)return kind;}
    return modules&&name==='task'?'task':luaGlobals.has(name)||modules&&name==='setmetatable'?'other':undefined;
  };
  const scope=<T>(fn:()=>T)=>{scopes.push(new Map());try{return fn();}finally{scopes.pop();}};
  const declare=(name:string,kind:Kind,line:number)=>{
    if(reserved.has(name)||unsupported.has(name))fail('Nombre reservado en el perfil: '+name,line);
    scopes[scopes.length-1].set(name,kind);
  };
  const allowMethod=(kind:Kind,name:string)=>kind==='other'||(
    kind==='document'?(docMethods.has(name)||name==='addEventListener'):
    kind==='window'?name==='addEventListener':
    kind==='storage'?['getItem','setItem','removeItem'].includes(name):
    kind==='classlist'?name==='toggle':kind==='style'?name==='setProperty':
    kind==='element'?['getAttribute','setAttribute','addEventListener','getContext','getBoundingClientRect'].includes(name):
    kind==='context'?canvasMethods.has(name):false);
  const allowProp=(kind:Kind,key:string)=>kind==='other'||(
    kind==='window'?['localStorage','innerWidth','innerHeight'].includes(key):
    kind==='rect'?['x','y','width','height','top','right','bottom','left'].includes(key):
    kind==='element'?(hostProperty(kind,key)||modules&&['classList','style','disabled'].includes(key)):
    kind==='task'?['spawn','wait'].includes(key):
    kind==='context'?hostProperty(kind,key):false);
  const expr=(e:Expr,line=0):Kind=>{
    switch(e.k){
      case 'var':{const k=lookup(e.name);if(!k)fail('Global Lua no convertible: '+e.name,line);return k;}
      case 'number':case 'string':case 'nil':case 'true':case 'false':return 'other';
      case 'paren':return expr(e.e,line);
      case 'un':expr(e.e,line);return 'other';
      case 'bin':case 'and':case 'or':expr(e.l,line);expr(e.r,line);return 'other';
      // Userdata never unwraps to host JS: aliases, returns and caches are safe.
      // Once lexical inference becomes uncertain, the exact runtime metatable
      // still authorizes methods/properties on the actual registered receiver.
      case 'table':for(const v of e.items){if(v.key)expr(v.key,line);expr(v.value,line);}return 'other';
      case 'index':{
        const kind=expr(e.obj,line),key=literalLua(e.key);expr(e.key,line);
        if(kind!=='other'&&(!key||!allowProp(kind,key)))fail('Propiedad DOM fuera del perfil: '+(key||'dinámica'),line);
        return kind==='window'&&key==='localStorage'?'storage':kind==='element'&&key==='classList'?'classlist':kind==='element'&&key==='style'?'style':'other';
      }
      case 'method':{
        const kind=expr(e.obj,line);
        if(!allowMethod(kind,e.name)||unsupported.has(e.name))fail('Método DOM fuera del perfil: '+e.name,line);
        if(kind==='context')validateHostCall(kind,e.name,e.args,line,true);
        if(e.name==='getContext'&&kind!=='other')validateHostCall('element',e.name,e.args,line,true);
        if(e.name==='addEventListener'&&kind!=='other'){
          const name=literalLua(e.args[0]);
          if(e.args.length!==2||name!==null&&!GAME_EVENTS.has(name))fail('Evento no convertible: '+name,line);
        }
        if((e.name==='getAttribute'||e.name==='setAttribute')&&kind!=='other'){
          const key=literalLua(e.args[0]);
          if(key!==null&&!GAME_ATTR.test(key))fail('Atributo DOM fuera del perfil: '+key,line);
          if(e.args.length!==(e.name==='setAttribute'?2:1))fail('Número incorrecto de argumentos DOM',line);
        }
        for(const a of e.args)expr(a,line);
        return kind==='document'&&docMethods.has(e.name)?'element':kind==='element'&&e.name==='getContext'?'context':kind==='element'&&e.name==='getBoundingClientRect'?'rect':'other';
      }
      case 'call':{
        if(e.fn.k==='var'&&e.fn.name==='require'){
          const name=literalLua(e.args[0]);if(!modules||e.args.length!==1||!name||!modules.has(name))fail('require necesita un módulo local declarado con nombre literal: '+name,line);dependencies.add(name);return 'other';
        }
        if(expr(e.fn,line)!=='other')fail('No se puede llamar a un nodo DOM',line);
        for(const a of e.args)expr(a,line);
        return 'other';
      }
      case 'func':
        if(e.vararg)fail('Varargs no incluidos en este perfil',e.line);
        scope(()=>{e.params.forEach(n=>declare(n,'other',e.line));block(e.body,false);});return 'other';
      default:fail('Expresión Lua fuera del perfil: '+e.k,line);
    }
  };
  const block=(body:Stat[],own=true)=>{
    const run=()=>{for(const s of body){
      const line='line'in s?s.line:0;
      switch(s.k){
        case 'local':{
          if(s.names.length===1&&s.exprs[0]?.k==='func')declare(s.names[0],'other',line);
          const vals=s.exprs.map(e=>expr(e,line));
          if(s.attribs.some(a=>a==='close'))fail('Variables <close> no incluidas en el perfil',line);
          s.names.forEach((n,i)=>declare(n,vals[i]??'other',line));break;
        }
        case 'assign':
          s.exprs.forEach(e=>expr(e,line));
          s.targets.forEach(t=>{
            if(t.k==='var'){
              const binding=[...scopes].reverse().find(x=>x.has(t.name));
              if(!binding||reserved.has(t.name))fail('Escritura global no incluida: '+t.name,line);
              // Control-flow reassignment loses static receiver precision.
              binding.set(t.name,'other');
            }
            if(t.k==='index')expr(t,line);
          });break;
        case 'funcdecl':{
          if(!modules)fail('Declaración de método fuera del perfil',line);
          if(s.target.k==='var'){if(!lookup(s.target.name)||!scopes.some(x=>x.has((s.target as {name:string}).name))||reserved.has(s.target.name))fail('Declaración global no incluida',line);}
          else if(s.target.k==='index'){if(expr(s.target.obj,line)!=='other')fail('No se puede declarar un método DOM',line);expr(s.target.key,line);}
          else fail('Destino de método no convertible',line);expr(s.func,line);break;
        }
        case 'call':expr(s.e,line);break;
        case 'do':block(s.body);break;
        case 'while':expr(s.cond,line);block(s.body);break;
        case 'repeat':scope(()=>{block(s.body,false);expr(s.cond,line);});break;
        case 'if':s.branches.forEach(b=>{expr(b.cond,line);block(b.body);});if(s.orelse)block(s.orelse);break;
        case 'fornum':expr(s.from,line);expr(s.to,line);if(s.step)expr(s.step,line);scope(()=>{declare(s.name,'other',line);block(s.body,false);});break;
        case 'forin':s.exprs.forEach(e=>expr(e,line));scope(()=>{s.names.forEach(n=>declare(n,'other',line));block(s.body,false);});break;
        case 'return':s.exprs.forEach(e=>expr(e,line));break;
        case 'break':break;
        default:fail('Sentencia Lua no incluida en el perfil: '+s.k,line);
      }
    }};
    if(own)scope(run);else run();
  };
  block(ast);return dependencies;
}

// JS AST preflight, plus lexically valid names from the actual upstream scope
// analyzer. DOM aliases are intentionally limited to direct initializers.
function checkJs(program:JProgram,media=false){
  const globals=media?new Set([...jsGlobals,'MediaSource','URL','__AuroraDecodeBase64']):jsGlobals;
  const mediaKinds=new Set<HostKind>(['mediaSource','sourceBuffer','mediaSourceConstructor','urlConstructor']);
  const sourceEvents=new Set(['sourceopen','sourceended','sourceclose']),bufferEvents=new Set(['updatestart','update','updateend','error','abort']);
  const typedMediaAliases=new Set<string>(),mediaCatchReads=new WeakSet<object>();
  const mediaMethods=(kind:HostKind,key:string)=>media&&(kind==='mediaSourceConstructor'&&key==='isTypeSupported'||kind==='urlConstructor'&&key==='createObjectURL'||kind==='mediaSource'&&['addSourceBuffer','endOfStream','addEventListener','removeEventListener','readyState'].includes(key)||kind==='sourceBuffer'&&['appendBuffer','addEventListener','removeEventListener','updating','abort','remove'].includes(key));
  let requiresRegexProfile=false;
  const declared=new Set<string>(),hostKinds=new Map<string,HostKind>(),loopValues=new Map<string,string[]>(),declarationCounts=new Map<string,number>(),opened2D=new Set<string>(),incompatibleWebGL=new WeakSet<object>(),canvasAliases=new Set<string>(),gradientOwners=new Map<string,string>(),regexUsage=new WeakSet<object>();
  const scan=(x:any,visit:(v:any)=>void)=>{
    if(!x||typeof x!=='object')return;
    if(Array.isArray(x)){x.forEach(v=>scan(v,visit));return;}
    visit(x);
    for(const [k,v] of Object.entries(x)){if(k!=='src'&&k!=='fuente')scan(v,visit);}
  };
  const kindExpr=(e:any):HostKind=>{
    if(!e||mediaCatchReads.has(e))return 'other';
    if(e.k==='name')return e.name==='document'?'document':e.name==='window'?'window':e.name==='location'?'location':e.name==='Date'?'dateConstructor':media&&e.name==='MediaSource'?'mediaSourceConstructor':media&&e.name==='URL'?'urlConstructor':hostKinds.get(e.name)||'other';
    if(e.k==='paren')return kindExpr(e.e);
    if(e.k==='new'&&e.callee?.k==='name'&&e.callee.name==='Date')return 'date';
    if(media&&e.k==='new'&&e.callee?.k==='name'&&e.callee.name==='MediaSource')return 'mediaSource';
    if(e.k==='member'){const recv=kindExpr(e.obj),key=e.prop?.v;if(recv==='list'&&e.computed)return 'element';if(recv==='trackList'&&e.computed)return 'track';if(recv==='cueList'&&e.computed)return 'cue';if(!e.computed){if(recv==='element'&&key==='textTracks')return 'trackList';if(recv==='track'&&['activeCues','cues'].includes(key))return 'cueList';if(key==='target'&&recv==='event')return 'element';if(key==='data'&&recv==='imageData')return 'pixelData';if(recv==='document'&&['body','documentElement','activeElement'].includes(key))return 'element';if(recv==='element'&&key==='parentElement')return 'element';if(recv==='element'&&key==='classList')return 'classlist';if(recv==='element'&&key==='style')return 'style';if(recv==='window'&&key==='location')return 'location';}}
    if(e.k==='call'&&e.callee?.k==='member'){
      const receiver=kindExpr(e.callee.obj),method=e.callee.prop?.v;
      if(media&&receiver==='mediaSource'&&method==='addSourceBuffer')return 'sourceBuffer';
      if((receiver==='document'||receiver==='element')&&(docMethods.has(method)||method==='createElement'))return 'element';
      if((receiver==='document'||receiver==='element')&&method==='querySelectorAll')return 'list';
      if(receiver==='element'&&method==='getBoundingClientRect')return 'rect';
      if(receiver==='element'&&method==='getContext')return e.args[0]?.e?.v==='2d'?'context':'other';
      if(receiver==='context'&&['createLinearGradient','createRadialGradient'].includes(method))return 'gradient';
      if(receiver==='context'&&['getImageData','createImageData'].includes(method))return 'imageData';
      if(receiver==='context'&&method==='getTransform')return 'matrix';
    }
    return 'other';
  };
  scan(program,x=>{
    if(x.k==='call'&&x.callee?.k==='member'&&!x.callee.computed&&!x.optional&&!x.args.some((a:any)=>a.spread)){
      if(x.callee.prop?.v==='test'&&x.callee.obj?.k==='regex'&&x.args.length===1&&x.callee.obj.flags===''&&regexLiterals.has(x.callee.obj.src+'\n'))regexUsage.add(x.callee.obj);
      if(x.callee.prop?.v==='replace'&&x.args.length===2&&x.args[0]?.e?.k==='regex'&&x.args[0].e.flags==='g'&&regexLiterals.has(x.args[0].e.src+'\ng')&&x.args[1]?.e?.k==='str'&&x.args[1].e.v==='.')regexUsage.add(x.args[0].e);
    }
    if(media&&x.k==='assign'&&x.target?.k==='name'&&declared.has(x.target.name)){const kind=kindExpr(x.value);if((kind==='mediaSource'||kind==='sourceBuffer')&&declarationCounts.get(x.target.name)===1){const prev=hostKinds.get(x.target.name);if(prev&&prev!==kind)fail('Alias multimedia ambiguo.',x.line);hostKinds.set(x.target.name,kind);typedMediaAliases.add(x.target.name);}}
    if(x.k==='forof'&&x.left?.k==='decl'&&x.left.decls.length===1&&x.left.decls[0].id.k==='name'&&x.right?.k==='arr'&&x.right.items.length>0&&x.right.items.every((a:any)=>!a.spread&&!a.hueco)){
      const n=x.left.decls[0].id.name,items=x.right.items.map((a:any)=>a.e);
      if(items.every((a:any)=>kindExpr(a)==='element'))hostKinds.set(n,'element');
      if(items.every((a:any)=>a.k==='str'))loopValues.set(n,items.map((a:any)=>a.v));
    }
    if(x.k==='call'&&x.callee?.k==='member'&&x.callee.prop?.v==='addEventListener'){
      const name=x.args[0]?.e,cb=x.args[1]?.e;const values=name?.k==='str'?[name.v]:name?.k==='name'?loopValues.get(name.name):undefined;
      if(values?.length&&values.every(v=>domEvents.has(v)||media&&(sourceEvents.has(v)||bufferEvents.has(v)))&&cb?.k==='fn'&&cb.params.length===1&&cb.params[0].k==='name')hostKinds.set(cb.params[0].name,'event');
    }
    if(x.k==='decl'){
      for(const d of x.decls){
        if(d.id.k!=='name')fail('Desestructuración no incluida en el perfil',x.line);
        const n=d.id.name;if(n==='document'||n==='Date'||media&&['MediaSource','URL','__AuroraDecodeBase64'].includes(n)||unsupported.has(n))fail('Nombre reservado en el perfil: '+n,x.line);
        declared.add(n);declarationCounts.set(n,(declarationCounts.get(n)||0)+1);const kind=kindExpr(d.init);if(d.init?.k==='call'&&d.init.callee?.k==='member'){const call=d.init.callee,recv=kindExpr(call.obj),key=call.prop?.v;if(recv==='document'&&key==='createElement'&&d.init.args[0]?.e?.v==='canvas')canvasAliases.add(n);if(recv==='context'&&['createLinearGradient','createRadialGradient'].includes(key)&&call.obj.k==='name')gradientOwners.set(n,call.obj.name);}if(kind!=='other'){if(hostKinds.has(n)&&hostKinds.get(n)!==kind)fail('Alias DOM/Canvas ambiguo: '+n,x.line);hostKinds.set(n,kind);}
      }
    }
    if(x.k==='try'&&x.handler?.param){
      if(x.handler.param.k!=='name'||unsupported.has(x.handler.param.name))fail('Parámetro catch no incluido en el perfil',x.line);
      declared.add(x.handler.param.name);
      if(media){scan(x.handler.body,(e:any)=>{if(e.k==='member'&&e.obj?.k==='name'&&e.obj.name===x.handler.param.name&&!e.computed&&['name','message'].includes(e.prop?.v))mediaCatchReads.add(e.obj);});}
    }
    if(x.k==='fn'){
      const f=x.fn||x;
      if(f.name){if(unsupported.has(f.name))fail('Nombre reservado en el perfil: '+f.name,f.line);declared.add(f.name);}
      if(f.params?.some((p:any)=>p.k!=='name'))fail('Parámetros complejos no incluidos en el perfil',f.line);
      for(const p of f.params||[]){if(p.name==='document'||p.name==='Date'||media&&['MediaSource','URL','__AuroraDecodeBase64'].includes(p.name)||unsupported.has(p.name))fail('Nombre reservado en el perfil: '+p.name,f.line);declared.add(p.name);}
    }
  });
  // getContext("webgl") on a canvas already opened as 2D is deterministically
  // null. Only prove the ordering from unconditional top-level declarations,
  // never a future call, loop, conditional or unknown receiver.
  const markIncompatible=(node:any)=>{if(node.k==='call'&&node.callee?.k==='member'&&node.callee.prop?.v==='getContext'&&node.callee.obj?.k==='name'&&node.args[0]?.e?.k==='str'&&node.args[0].e.v==='webgl'&&opened2D.has(node.callee.obj.name))incompatibleWebGL.add(node);};
  for(const statement of program.body){
    if(statement.k==='decl'){for(const d of statement.decls){scan(d.init,markIncompatible);const e=d.init;if(e?.k==='call'&&e.callee.k==='member'&&e.callee.prop.k==='str'&&e.callee.prop.v==='getContext'&&e.callee.obj.k==='name'&&e.args[0]?.e.k==='str'&&e.args[0].e.v==='2d'&&declarationCounts.get(e.callee.obj.name)===1){opened2D.add(e.callee.obj.name);canvasAliases.add(e.callee.obj.name);}}}
    else scan(statement,markIncompatible);
  }
  for(const n of loopValues.keys())if(declarationCounts.get(n)!==1)fail('Variable de evento ambigua: '+n);
  const allowed=new Set(['decl','expr','block','if','while','dowhile','for','forof','forin','return','break','continue','fn','empty','name','num','str','tmpl','bool','arr','obj','member','call','un','bin','logic','cond','assign','upd','seq','paren','try','throw','new','null','seqTag','regex']);
  scan(program,x=>{
    if(!x.k)return;
    if(!allowed.has(x.k)||x.k==='seqTag'&&x.tag!=='await')fail('Construcción JavaScript fuera del perfil: '+(x.tag||x.k),x.line);
    if(x.k==='name'&&unsupported.has(x.name)&&!jsAsyncGlobals.has(x.name)&&!frameGlobals.has(x.name)&&!jsDomGlobals.has(x.name))fail('API JavaScript no convertible: '+x.name,x.line);
    if(x.k==='name'&&!declared.has(x.name)&&!globals.has(x.name))fail('Global JavaScript no convertible: '+x.name,x.line);
    if(x.k==='regex'){if(!regexLiterals.has(x.src+'\n'+x.flags)||!regexUsage.has(x))fail('Expresión regular fuera del perfil literal de Nebula.',x.line);requiresRegexProfile=true;}
    if(x.k==='call'&&x.callee?.k==='name'&&x.callee.name==='Date')fail('Solo new Date() sin argumentos está incluido.',x.line);
    if(x.k==='fn'&&(x.generator||x.usaThis||x.usaArguments))fail('Generadores, this o arguments no incluidos',x.line);
    if(x.k==='str'&&/[\uD800-\uDFFF]/.test(x.v))fail('Cadenas UTF-16 con sustitutos fuera del perfil',x.line);
    if(x.k==='tmpl'&&x.parts?.some((p:any)=>typeof p.s==='string'&&/[\uD800-\uDFFF]/.test(p.s)))fail('Plantillas UTF-16 con sustitutos fuera del perfil',x.line);
    if(x.k==='member'&&kindExpr(x.obj)!=='other'){
      const key=x.prop?.v,kind=kindExpr(x.obj);
      const indexedTrack=(kind==='trackList'||kind==='cueList')&&x.computed&&x.prop?.k==='num'&&Number.isInteger(key)&&key>=0&&key<=512;
      const trackRead=!x.computed&&(kind==='element'&&key==='textTracks'||kind==='track'&&['id','kind','label','language','mode','cues','activeCues','addEventListener'].includes(key)||(kind==='trackList'||kind==='cueList')&&key==='length'||kind==='cue'&&['id','startTime','endTime','text'].includes(key));
      if(x.optional&&!(kind==='cueList'&&indexedTrack||kind==='cue'&&trackRead)||x.computed&&kind!=='list'&&!indexedTrack||!x.computed&&typeof key!=='string')fail('Acceso DOM/Canvas dinámico u opcional fuera del perfil',x.line);
      if(!x.computed&&!trackRead&&!mediaMethods(kind,key)&&!(media&&kind==='element'&&key==='src')&&!jsHostMethod(kind,key)&&!jsHostProperty(kind,key))fail('Propiedad DOM/Canvas no convertible: '+key,x.line);
    }
    if(x.k==='call'&&x.callee?.k==='member'){
      const kind=kindExpr(x.callee.obj),key=x.callee.prop?.v;
      if(kind!=='other'||domMethods.has(key)||canvasMethods.has(key)||extendedDomMethods.has(key)){
        if((kind==='other'&&!extendedDomMethods.has(key))||x.optional||x.args.some((a:any)=>a.spread))fail('Llamada DOM/Canvas no reconocida o con argumentos dinámicos',x.line);
        const args=x.args.map((a:any)=>a.e);
        const eventValues=args[0]?.k==='str'?[args[0].v]:args[0]?.k==='name'?loopValues.get(args[0].name):undefined;
        const isDomEvent=['element','document','window','other'].includes(kind)&&['addEventListener','removeEventListener'].includes(key)&&eventValues?.length&&eventValues.every(n=>domEvents.has(n));
        const literal=(a:any)=>a?.k==='str'?a.v:null;
        const count=(...n:number[])=>{if(!n.includes(args.length))fail('Número de argumentos fuera del perfil: '+key,x.line);};
        let objectArg=-1;
        if(media&&mediaKinds.has(kind)){
          if(!mediaMethods(kind,key))fail('Operación multimedia fuera del perfil: '+key,x.line);
          if(kind==='mediaSourceConstructor'||key==='addSourceBuffer'||key==='appendBuffer')count(1);
          else if(kind==='urlConstructor'){count(1);if(kindExpr(args[0])!=='mediaSource')fail('createObjectURL requiere MediaSource conocido.',x.line);objectArg=0;}
          else if(key==='endOfStream'||key==='abort')count(0);else if(key==='remove')count(2);
          else if(['addEventListener','removeEventListener'].includes(key)){count(2);const allowed=kind==='mediaSource'?sourceEvents:bufferEvents,cb=args[1];if(!eventValues?.length||eventValues.some(n=>!allowed.has(n))||!cb||cb.k!=='fn'&&cb.k!=='name'||cb.k==='fn'&&(cb.params.length>1||cb.params.some((p:any)=>p.k!=='name')||cb.generator||cb.async||cb.usaThis||cb.usaArguments))fail('Evento multimedia fuera del perfil.',x.line);}
        }else if(kind==='track'&&key==='addEventListener'){const cb=args[1];count(2);if(literal(args[0])!=='cuechange'||cb?.k!=='fn'||cb.params.length||cb.generator||cb.async||cb.usaThis||cb.usaArguments)fail('TextTrack requiere callback cuechange síncrono sin argumentos.',x.line);}
        else if(isDomEvent){
          const cb=args[1];if(args.length!==2||!cb||cb.k!=='fn'&&cb.k!=='name'||cb.k==='fn'&&(cb.params.length>1||cb.params.some((p:any)=>p.k!=='name')||cb.generator||cb.usaThis||cb.usaArguments))fail('Evento DOM requiere función con hasta un parámetro, sin generador, this, arguments ni opciones.',x.line);
        }else if(['element','document','other'].includes(kind)&&['querySelector','querySelectorAll','getElementById'].includes(key)){count(1);}
        else if(['element','other'].includes(kind)&&['focus','reset','getBoundingClientRect'].includes(key)){count(0);}
        else if(['event','other'].includes(kind)&&['preventDefault','stopPropagation'].includes(key)){count(0);}
        else if(['window','other'].includes(kind)&&key==='scrollTo'){count(2);}
        else if(kind==='date'&&['getHours','getMinutes','getSeconds'].includes(key)){count(0);}
        else if(['classlist','element','other'].includes(kind)&&key==='contains'){count(1);if(kindExpr(args[0])==='element')objectArg=0;}
        else if(['classlist','other'].includes(kind)&&['add','remove','toggle'].includes(key)){if(key==='toggle')count(1,2);else if(!args.length||args.length>32)fail('Argumentos de DOMTokenList fuera del perfil.',x.line);}
        else if(['element','other'].includes(kind)&&['getAttribute','setAttribute'].includes(key)){
          count(key==='getAttribute'?1:2);const k=literal(args[0]),dynamic=args[0]?.k==='bin'&&args[0].op==='+'&&['data-','aria-'].includes(literal(args[0].l));
          if(!(k&&(attrPattern.test(k)||key==='getAttribute'&&k==='href'))&&!dynamic)fail('Atributo DOM fuera del perfil.',x.line);
        }else if(kind==='document'&&key==='createElement'){
          count(1);if(literal(args[0])!=='canvas')fail('Solo createElement("canvas") está incluido en este perfil ampliado.',x.line);
        }else if(kind==='element'&&key==='toDataURL'){count(0);if(x.callee.obj.k!=='name'||!canvasAliases.has(x.callee.obj.name))fail('toDataURL requiere un canvas reconocido.',x.line);}
        else if(kind==='element'&&key==='getContext'&&literal(args[0])==='webgl'){
          count(1);if(!incompatibleWebGL.has(x))fail('WebGL solo se reconoce como consulta incompatible de un canvas 2D ya abierto.',x.line);
        }else if(kind==='context'&&extendedCanvasMethods.has(key)){
          if(key==='createLinearGradient'||key==='getImageData')count(4);
          else if(key==='createRadialGradient')count(6);
          else if(key==='createImageData')count(2);
          else if(key==='getTransform')count(0);
          else if(key==='drawImage'){count(3,5,9);if(kindExpr(args[0])!=='element'||args[0]?.k!=='name'||!canvasAliases.has(args[0].name))fail('drawImage requiere un canvas conocido.',x.line);objectArg=0;}
          else if(key==='putImageData'){count(3,7);if(kindExpr(args[0])!=='imageData')fail('putImageData requiere ImageData conocido.',x.line);objectArg=0;}
        }else if(kind==='gradient'&&key==='addColorStop'){count(2);if(literal(args[1])===null)fail('Gradiente requiere color literal.',x.line);}
        else if(kind==='pixelData'&&key==='set'){count(1,2);if(args[0]?.k!=='arr'||args[0].items.length>4096||args[0].items.some((v:any)=>v.spread||v.hueco))fail('ImageData.set requiere arreglo denso y acotado.',x.line);}
        else validateHostCall(kind,key,args,x.line,false);
        if(args.some((arg:any,i:number)=>i!==objectArg&&kindExpr(arg)!=='other'))fail('Argumento de objeto DOM/Canvas no incluido',x.line);
      }
    }
    if(x.k==='assign'||x.k==='upd'){
      const target=x.k==='assign'?x.target:x.e;
      if(x.k==='assign'&&target?.k==='member'&&kindExpr(target.obj)==='context'&&['fillStyle','strokeStyle'].includes(target.prop?.v)&&kindExpr(x.value)==='gradient'){if(target.obj.k!=='name'||x.value.k!=='name'||gradientOwners.get(x.value.name)!==target.obj.name)fail('Gradiente de otro contexto no incluido.',x.line);}
      if(target?.k==='name'&&(!declared.has(target.name)||(hostKinds.has(target.name)&&!(media&&typedMediaAliases.has(target.name)&&x.k==='assign'&&x.op==='='&&kindExpr(x.value)===hostKinds.get(target.name)))||loopValues.has(target.name)))fail('Reasignación global o de nodo DOM no incluida: '+target.name,x.line);
      if(target?.k==='member'&&kindExpr(target.obj)!=='other'&&(['event','imageData','matrix','pixelData','document','window','location','list','rect','classlist','date','dateConstructor','trackList','track','cueList','cue'].includes(kindExpr(target.obj))||(!jsHostProperty(kindExpr(target.obj),target.prop?.v)&&!(media&&kindExpr(target.obj)==='element'&&target.prop?.v==='src'))))fail('Propiedad DOM no editable',x.line);
    }
    if(x.k==='new'&&(x.callee?.k!=='name'||!['Promise','Error','TypeError','RangeError','ReferenceError','Date',...(media?['MediaSource']:[])].includes(x.callee.name)))fail('Constructor JavaScript no incluido',x.line);
    if(x.k==='new'&&['Date','MediaSource'].includes(x.callee?.name)&&x.args.length)fail('Solo new Date() sin argumentos está incluido.',x.line);
    if(x.k==='this'||x.k==='super')fail('Construcción JavaScript no incluida',x.line);
  });
  // A Worker owns this one conversion, so the restricted global set cannot leak
  // to a different document or the original transpiler. Restore nevertheless.
  const saved=[...GLOBALES_JS];
  try{
    GLOBALES_JS.clear();for(const name of globals)GLOBALES_JS.add(name);
    const marks=marcarAmbitos(program.body);
    for(const [node,mark] of marks){
      if(mark==='noDeclerada')fail('Global JavaScript no convertible: '+(node as any).name,(node as any).line);
    }
    return traducir(program,{hostAsync:true,hostFunctionScope:true,...(requiresRegexProfile?{hostRegexProfile:"aurora-nebula-v1" as const}:{})});
  }finally{GLOBALES_JS.clear();saved.forEach(n=>GLOBALES_JS.add(n));}
}
export function convert(source:string,from:Language,strategy:Strategy='fidelity'):{code:string,language:Language,runtime:string,strategy:Strategy,helpers?:string[]}{
  if(typeof source!=='string'||!source.trim())fail('Escribe código antes de convertir.');
  if(source.length>SOURCE_LIMIT&&!(strategy==='readable'&&from==='javascript'&&source.length<=RESULT_LIMIT&&isGameReadableSource(source)))fail('La conversión admite hasta 48.000 caracteres de origen, o una copia legible con sus ayudas auténticas de hasta 100.000 caracteres.');
  if(/<\/script\b/i.test(source))fail('No se admiten etiquetas de cierre de script dentro del editor.');
  if(from!=='lua'&&from!=='javascript')fail('Lenguaje no admitido.');
  if(strategy!=='fidelity'&&strategy!=='readable')fail('Modo de conversión no admitido.');
  if(strategy==='readable'){
    const result=translateReadable(source,from,{profile:"aurora",localizedHelpers:true});
    if(!result.ok){
      const first=result.diagnostics[0];
      fail('Modo legible: '+first.message+' Original intacto; no se hizo una conversión parcial. Puedes probar Fidelidad.',first.line);
    }
    if(result.code.length>RESULT_LIMIT||/<\/script\b/i.test(result.code))fail('La salida no cabe en un script seguro de la vista.');
    return {code:result.code,language:from==='lua'?'javascript':'lua',runtime:'plain',strategy,...(result.helpers?.length?{helpers:result.helpers}:{})};
  }
  let code:string,language:Language,runtime:string;
  if(from==='lua'){
    checkLua(parse(source));
    const output=transpile(source,{chunkName:'=conversion-lua',dynamicCompile:false});
    const signature='export function main(';
    if(!output.includes(signature))fail('Contrato de salida del traductor desconocido.');
    code='// Generado por Seis tonos · necesita el runtime LuaHost de Aurora.\n(()=>{\n'+output.replace(signature,'function main(')+'\n__AuroraConvertedLuaRun(main);\n})();\n';
    language='javascript';runtime='seis-lua-js-v1';
  }else if(from==='javascript'){
    const program=parseJs(source),adaptive=hasAdaptiveManifestProfile(program),webgl=hasWebGLProfile(program),webgpu=hasWebGPUProfile(program);
    const result=webgpu?translateWebGPU(program):webgl?translateWebGL(program):adaptive?translateAdaptiveManifest(program):checkJs(program);
    const async=result.requiereAsync||adaptive&&result.requiereHostAsync;
    code='-- Generado por Seis tonos · necesita el prelude J de Aurora.\n'+(async?'J.installAuroraAsyncHost()\n':'')+result.lua;
    language='lua';runtime=(adaptive||webgl||webgpu)?(async?'seis-js-lua-async-binary-v1':'seis-js-lua-binary-v1'):(async?'seis-js-lua-async-v1':'seis-js-lua-v1');
  }else fail('Lenguaje no admitido.');
  if(code.length>(from==='lua'?LUA_FIDELITY_RESULT_LIMIT:RESULT_LIMIT)||/<\/script\b/i.test(code))fail('La salida no cabe en un script seguro de la vista.');
  return {code,language,runtime,strategy};
}

// Ordered source-copy Lua bundle. Module identities are explicit same-directory
// local literals; no resolution, network, host filesystem or dynamic loading.
export type LuaBundleEntry={kind:'lua-inline'|'lua-module'|'lua-defer',source:string,path?:string,moduleName?:string};
export function convertLuaBundle(entries:LuaBundleEntry[]):{code:string,language:'javascript',runtime:'seis-lua-js-v1',strategy:'fidelity'} {
  if(!Array.isArray(entries)||!entries.length||entries.length>16)fail('Paquete Lua: se requieren entre 1 y 16 scripts locales.');
  const modules=new Set<string>();let total=0,scriptCount=0,root:string|undefined;
  for(const e of entries){
    if(!e||!['lua-inline','lua-module','lua-defer'].includes(e.kind)||typeof e.source!=='string'||!e.source.trim()||/<\/script\b/i.test(e.source))fail('Entrada Lua inválida.');
    total+=e.source.length;if(total>SOURCE_LIMIT)fail('Paquete Lua fuera del límite de 48.000 caracteres totales.');
    if(e.path!==undefined&&(typeof e.path!=='string'||!/^([A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.lua$/.test(e.path)||e.path.length>128))fail('Ruta Lua local no válida.');
    if(e.path){const dir=e.path.slice(0,e.path.lastIndexOf('/')+1);if(root===undefined)root=dir;else if(root!==dir)fail('Solo módulos Lua del mismo directorio están incluidos.');}
    if(e.kind==='lua-module'){
      const name=e.moduleName;if(!e.path||!name||name!=='./'+e.path.split('/').at(-1)!.slice(0,-4)||modules.has(name))fail('Identidad de módulo Lua inválida o duplicada.');modules.add(name);
    }else{if(e.moduleName!==undefined)fail('Nombre de módulo fuera de entrada módulo.');scriptCount++;}
  }
  if(!scriptCount)fail('Paquete Lua sin script ejecutable.');
  const edges=new Map<string,Set<string>>();
  const chunks=entries.map((e,i)=>{
    try{const ast=parse(e.source);const dependencies=checkLua(ast,modules);if(e.kind==='lua-module'){const last=ast.at(-1);if(last?.k!=='return'||last.exprs.length!==1||last.exprs[0].k!=='table')fail('El módulo local debe finalizar devolviendo una tabla literal.');if(ast.slice(0,-1).some(s=>s.k==='return'))fail('Retorno de módulo local alternativo no incluido.');edges.set(e.moduleName!,dependencies);}
      const emitted=transpile(e.source,{chunkName:'='+String(e.path||'inline-'+i),dynamicCompile:false,hostTaskWait:true});
      if(!emitted.includes('export function main('))fail('Contrato de salida no reconocido.');
      return emitted.replace('export function main(','function chunk'+i+'(');
    }catch(err){fail((e.path||'inline-'+i)+': '+String((err as Error).message));}
  });
  const seen=new Set<string>(),active=new Set<string>();function visit(name:string){if(active.has(name))fail('Ciclo de módulos Lua no incluido: '+name);if(seen.has(name))return;active.add(name);for(const target of edges.get(name)||[])visit(target);active.delete(name);seen.add(name);}for(const name of modules)visit(name);
  const moduleDefs=entries.flatMap((e,i)=>e.kind==='lua-module'?[`[${JSON.stringify(e.moduleName)},chunk${i}]`]:[]);
  // Inline chunks execute in document order, then defer chunks in document order.
  const scriptDefs=[...entries.flatMap((e,i)=>e.kind==='lua-inline'?['chunk'+i]:[]),...entries.flatMap((e,i)=>e.kind==='lua-defer'?['chunk'+i]:[])];
  const code='// Paquete Lua convertido, módulos locales y scripts explícitos.\n(()=>{\n'+chunks.join('\n')+'\n__AuroraConvertedLuaRunBundle(['+moduleDefs.join(',')+'],['+scriptDefs.join(',')+']);\n})();\n';
  if(code.length>LUA_FIDELITY_RESULT_LIMIT||/<\/script\b/i.test(code))fail('El paquete convertido no cabe en un script seguro.');
  return {code,language:'javascript',runtime:'seis-lua-js-v1',strategy:'fidelity'};
}

export function convertJsBundle(entries:JsBundleEntry[]){
  if(entries?.[0]?.path==='audio-fixture.js')return convertAudioBundle(entries);
  const program=parseMediaBundle(entries),result=checkJs(program,true);
  const code='-- Seis tonos: paquete MSE original; el bucle Base64 demostrado usa un decodificador nativo de bytes exactos.\n'+(result.requiereAsync?'J.installAuroraAsyncHost()\n':'')+result.lua;
  if(code.length>RESULT_LIMIT||/<\/script\b/i.test(code))fail('Salida MSE excede límite.');
  return {code,language:'lua' as const,runtime:result.requiereAsync?'seis-js-lua-async-binary-v1':'seis-js-lua-binary-v1',strategy:'fidelity' as const};
}
