/** Bounded, editable manifest/media profile, separate from the general host
 * preflight. This admits the same native media APIs in both guest VMs;
 * the Lua bridge enforces every host access and rejects unsupported patterns. */
import {parseJs,type JProgram} from './vendor/jsParser.ts';
import {GLOBALES_JS,marcarAmbitos} from './vendor/jsScopes.ts';
import {resolveHostRegexLiteral} from './vendor/hostRegexProfile.ts';
import {traducir} from './vendor/jsToLua.ts';
const profile='aurora-manifest-v1' as const;
const globals=new Set(['document','console','Array','String','Number','Boolean','Math','JSON','Error','TypeError','RangeError','Promise','fetch','MediaSource','URL','RegExp','XMLHttpRequest','ArrayBuffer','Uint8Array']);
const keys=new Set('addEventListener addSourceBuffer appendBuffer apply arrayBuffer body bodyUsed byteLength catch clone code codec createObjectURL endOfStream error filter find from fromCharCode getAttribute getElementById init isTypeSupported join length match matchAll message name ok onerror onload onabort ontimeout open push readyState removeEventListener response responseType responseText statusText status segmentMagic segments send slice sort split src startsWith text textContent trim width id magic size xhr used once abort timeout mode updating buffered remove'.split(' '));
const nodes=new Set('decl name str call member null arr bool num fn expr assign un new bin return cond seqTag if throw regex forof block obj paren for upd logic try empty break continue'.split(' '));
function walk(x:any,fn:(x:any)=>void){if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(v=>walk(v,fn));return;}fn(x);for(const [key,value] of Object.entries(x))if(key!=='src'&&key!=='fuente')walk(value,fn);}
function refuse(reason:string,line=0):never{throw new Error('Perfil de manifest multimedia: '+reason+(line?' (línea '+line+')':''));}

const fastHelper='__AuroraEqualArrayBuffers';
const equality='(a,b)=>{if(a.byteLength!==b.byteLength)return false;var x=new Uint8Array(a),y=new Uint8Array(b);for(var i=0;i<x.length;i++)if(x[i]!==y[i])return false;return true}';
const metadata=new Set(['line','raw','src','fuente','pos','end']);
function normalize(x:any):any{
 if(Array.isArray(x))return x.map(normalize);
 if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).filter(([k])=>!metadata.has(k)).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,normalize(v)]));
 return x;
}
const parseEquality=(source:string)=>(parseJs('var equal='+source+';').body[0] as any).decls[0].init;
const exactEquality=JSON.stringify(normalize(parseEquality(equality)));
function lowerPureByteEquality(program:JProgram){
 // Preserve the original function and non-ArrayBuffer path. Only the proven
 // pure Uint8Array equality loop gets the bounded byte-page comparison.
 // User code cannot bind or call the injected intrinsic.
 walk(program,node=>{
   if(node.k!=='fn'||JSON.stringify(normalize(node))!==exactEquality)return;
   const prefix='var __auroraFastBufferEquality='+fastHelper+'(a,b);if(__auroraFastBufferEquality!==null)return __auroraFastBufferEquality;';
   const fast=parseEquality(equality.replace('=>{','=>{'+prefix));
   node.body=fast.body;
 });
}

export function hasAdaptiveManifestProfile(program:JProgram):boolean{
 let found=false;walk(program,x=>{if(x.k==='regex'&&resolveHostRegexLiteral(profile,x.src,x.flags))found=true;});return found;
}
export function translateAdaptiveManifest(program:JProgram){
 const declaredIndices=new Map<string,boolean>();
 walk(program,x=>{
  if(x.k==='decl')for(const d of x.decls){if(d.id?.k!=='name')refuse('Desestructuración no admitida.',x.line);const name=d.id.name;if(globals.has(name))refuse('Nombre reservado: '+name,x.line);const numeric=d.init?.k==='num'&&Number.isSafeInteger(d.init.v)&&d.init.v>=0;declaredIndices.set(name,(declaredIndices.get(name)??true)&&numeric);}
  if(x.k==='fn')for(const p of x.params??[]){if(p.k!=='name'||globals.has(p.name))refuse('Parámetro no admitido.',x.line);}
 });
 walk(program,x=>{if(x.k==='assign'&&x.target?.k==='name')declaredIndices.set(x.target.name,false);if(x.k==='upd'&&x.e?.k==='name'&&x.op!=='++'&&x.op!=='--')declaredIndices.set(x.e.name,false);});
 const index=(x:any)=>x?.k==='num'&&Number.isSafeInteger(x.v)&&x.v>=0&&x.v<=1_000_000||x?.k==='name'&&declaredIndices.get(x.name)===true||x?.k==='upd'&&['++','--'].includes(x.op)&&x.e?.k==='name'&&declaredIndices.get(x.e.name)===true;
 walk(program,x=>{
  if(!x.k)return;
  if((x.k==='name'||x.k==='fn')&&x.name===fastHelper)refuse('Nombre reservado para optimización interna.',x.line);
  if(!nodes.has(x.k)||x.k==='seqTag'&&x.tag!=='await')refuse('Construcción no incluida: '+(x.tag||x.k),x.line);
  if(x.k==='fn'&&(x.generator||x.usaThis||x.usaArguments||x.name&&globals.has(x.name)))refuse('Función no admitida.',x.line);
  if(x.k==='regex'&&!resolveHostRegexLiteral(profile,x.src,x.flags))refuse('Literal RegExp no admitido.',x.line);
  if(x.k==='member'){
   if(x.optional)refuse('Acceso opcional fuera del perfil.',x.line);
   if(x.computed){if(!index(x.prop))refuse('Índice dinámico sin invariante numérico.',x.line);}
   else if(x.prop?.k!=='str'||!keys.has(x.prop.v))refuse('Propiedad fuera del perfil: '+x.prop?.v,x.line);
  }
  if(x.k==='obj')for(const p of x.props){if(p.kind!=='prop'||p.computed||p.key?.k!=='str'||!keys.has(p.key.v))refuse('Clave de objeto no admitida.',x.line);}
  if(x.k==='arr'&&x.items.some((item:any)=>item.spread||item.hueco))refuse('Array disperso o expandido fuera del perfil.',x.line);
  if(x.k==='new'){
   if(x.callee?.k!=='name'||!['Promise','Error','TypeError','RangeError','RegExp','ArrayBuffer','Uint8Array','MediaSource','XMLHttpRequest'].includes(x.callee.name)||x.args.some((a:any)=>a.spread))refuse('Constructor no admitido.',x.line);
   if(['MediaSource','XMLHttpRequest'].includes(x.callee.name)&&x.args.length)refuse('Constructor multimedia sin argumentos requerido.',x.line);
   if(x.callee.name==='RegExp'){
    const p=x.args?.[0]?.e;
    if(x.args.length!==1||p?.k!=='bin'||p.op!=='+'||p.l?.k!=='bin'||p.l.op!=='+'||p.l.l?.k!=='str'||p.l.l.v!==String.raw`(?:^|\s)`||p.r?.k!=='str'||p.r.v!=='="([^"]+)"'||!['name','str'].includes(p.l.r?.k))refuse('RegExp dinámico solo para atributos delimitados.',x.line);
   }
  }
  if(x.k==='call'){
   if(x.optional||x.args.some((a:any)=>a.spread))refuse('Llamada opcional/expansión no admitida.',x.line);
   if(x.callee?.k==='member'&&x.callee.prop?.v==='apply'){
    const o=x.callee.obj;if(o?.k!=='member'||o.computed||o.obj?.k!=='name'||o.obj.name!=='String'||o.prop?.v!=='fromCharCode'||x.args.length!==2)refuse('apply solo para String.fromCharCode.',x.line);
   }
  }
 });
 const old=[...GLOBALES_JS],writes=new Set<object>();
 try{
  GLOBALES_JS.clear();globals.forEach(n=>GLOBALES_JS.add(n));
  const marks=marcarAmbitos(program.body,new Set<object>(),undefined,writes);
  if(writes.size)refuse('Escritura a otros globales no admitida.');
  for(const [node,mark] of marks)if(mark==='noDeclerada')refuse('Global no admitido: '+(node as any).name,(node as any).line);
  lowerPureByteEquality(program);GLOBALES_JS.add(fastHelper);
  return traducir(program,{hostAsync:true,hostFunctionScope:true,hostRegexProfile:profile});
 }finally{GLOBALES_JS.clear();old.forEach(n=>GLOBALES_JS.add(n));}
}
