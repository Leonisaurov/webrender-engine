// Exact classic-script MSE profile. Only the original bounded, pure decoder
// loop may be lowered to the native byte operation. No source eval.
import {parseJs,type JProgram} from './vendor/jsParser.ts';
export type JsBundleEntry={kind:'js-external'|'js-inline',source:string,path?:string};
const decoder="function fromBase64(s){var chars='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',a=new Uint8Array(Math.floor(s.length*3/4)),n=0,v=0,bits=0;for(var i=0;i<s.length;i++){if(s[i]==='=')break;var k=chars.indexOf(s[i]);if(k<0)throw Error('bad base64');v=(v<<6)|k;bits+=6;if(bits>=8){bits-=8;a[n++]=(v>>bits)&255}}return a.subarray(0,n)}";
const replacement='function fromBase64(s){return __AuroraDecodeBase64(s,"mp4-base64-loop-v1")}';
const metadata=new Set(['line','raw','src','fuente','pos','end']);
function normalized(x:any):any {
 if(Array.isArray(x))return x.map(normalized);
 if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).filter(([k])=>!metadata.has(k)).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,normalized(v)]));
 return x;
}
function walk(x:any,fn:(node:any,parent:any,key:string)=>void,parent:any=null,key=''){if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(x=>walk(x,fn,parent,key));return;}fn(x,parent,key);for(const [k,v] of Object.entries(x))if(!metadata.has(k))walk(v,fn,x,k);}
const expected=JSON.stringify(normalized(parseJs(decoder).body[0]));
function refuse(s:string):never{throw new Error('MSE: '+s);}
export function parseMediaBundle(entries:JsBundleEntry[]):JProgram {
 if(!Array.isArray(entries)||entries.length!==2||entries[0]?.kind!=='js-external'||entries[0]?.path!=='mse-fixture.js'||entries[1]?.kind!=='js-inline'||entries[1]?.path!==undefined||entries.some(e=>typeof e.source!=='string'||!e.source.trim()||/<\/script\b/i.test(e.source))||entries.reduce((n,e)=>n+e.source.length,0)>48000)refuse('se requieren fixture local y script inline en orden original, hasta 48.000 caracteres.');
 const fixture=parseJs(entries[0].source);
 const f:any=fixture.body[0];const obj=f?.decls?.[0]?.init;
 if(fixture.body.length!==1||f.k!=='decl'||f.kind!=='var'||f.decls.length!==1||f.decls[0].id?.name!=='streamFixture'||obj?.k!=='obj')refuse('fixture binario debe ser una declaración literal, no un programa.');
 // Verify literal shape by the parsed object, rejecting computed keys, getters,
 // spread, executable values and arbitrary storage keys.
 const props=obj.props??obj.items;
 if(!Array.isArray(props)||props.length!==2)refuse('fixture debe contener codec y segments.');
 const values=new Map<string,any>();
 for(const p of props){const key=typeof p.key==='string'?p.key:p.key?.v;const value=p.value??p.e??p.v;if(p.computed||p.spread||!['codec','segments'].includes(key)||values.has(key))refuse('propiedad literal de fixture no válida.');values.set(key,value);}
 const codec=values.get('codec'),segments=values.get('segments');
 if(codec?.k!=='str'||segments?.k!=='arr'||segments.items.length<1||segments.items.length>16||segments.items.some((v:any)=>v.hueco||v.spread||v.e?.k!=='str'||!(/^[A-Za-z0-9+/]*={0,2}$/).test(v.e.v)))refuse('datos de segmentos deben ser Base64 literal y codec textual.');
 const program=parseJs(entries[1].source);
 const matches=program.body.filter((x:any)=>x.k==='fn'&&x.name==='fromBase64');
 if(matches.length!==1||JSON.stringify(normalized(matches[0]))!==expected)refuse('no se puede demostrar el bucle Base64 puro; modifica el código o conserva el original.');
 // Builtins used by the pure decoder are neither read nor written elsewhere.
 // Reject any reference outside the proven function, as aliases or shadow
 // declarations could otherwise alter observable builtin behavior.
 let segmentDeclaration=0,segmentAdvance=0,decoderCalls=0;
 for(const stmt of program.body){if(stmt===matches[0])continue;walk(stmt,(x,parent,key)=>{
  if(x.k==='fn'&&['fromBase64','streamFixture','segmentIndex','Math','Uint8Array','Error','String','Array','Object','Reflect','Function','__AuroraDecodeBase64'].includes(x.name))refuse('nombre de función colisiona con la prueba Base64.');
  if(x.k==='name'&&['Math','Uint8Array','Error','String','Array','Object','Reflect','Function','eval','globalThis','window','__AuroraDecodeBase64'].includes(x.name))refuse('el decodificador requiere sus intrínsecos originales y sin alias.');
  if(x.k==='str'&&['prototype','constructor','__proto__','__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__'].includes(x.v))refuse('prototipos fuera del perfil de decodificación.');
  if(x.k==='member'&&x.computed&&!(x.obj?.k==='member'&&!x.obj.computed&&x.obj.obj?.k==='name'&&x.obj.obj.name==='streamFixture'&&x.obj.prop?.v==='segments'&&x.prop?.k==='name'&&x.prop.name==='segmentIndex'))refuse('acceso dinámico no demostrado en el paquete MSE.');
  if(x.k==='name'&&x.name==='fromBase64'){if(!(parent?.k==='call'&&key==='callee'&&parent.args?.length===1&&!parent.args[0].spread&&parent.args[0].e?.k==='member'&&parent.args[0].e.computed&&parent.args[0].e.obj?.obj?.name==='streamFixture'&&parent.args[0].e.obj?.prop?.v==='segments'&&parent.args[0].e.prop?.name==='segmentIndex'))refuse('la conversión Base64 requiere la llamada directa con el segmento literal conocido.');decoderCalls++;}
  if(x.k==='member'&&!x.computed&&x.obj?.k==='name'&&x.obj.name==='streamFixture'&&x.prop?.v==='segments'&&!(parent?.k==='member'&&key==='obj'&&(parent.computed&&parent.prop?.name==='segmentIndex'||!parent.computed&&parent.prop?.v==='length')))refuse('segmentos deben permanecer una colección literal sin alias ni mutaciones.');
  if(x.k==='decl')for(const d of x.decls){if(d.id?.name==='segmentIndex'){if(d.init?.k!=='num'||d.init.v!==0||++segmentDeclaration!==1)refuse('índice de segmento debe iniciar exactamente en cero.');}}
  if(x.k==='assign'&&x.target?.k==='name'&&x.target.name==='segmentIndex')refuse('índice de segmento solo admite avance unitario.');
  if(x.k==='upd'&&x.e?.k==='name'&&x.e.name==='segmentIndex'){if(x.op!=='++'||++segmentAdvance!==1)refuse('índice de segmento solo admite avance unitario.');}

  if(x.k==='name'&&x.name==='streamFixture'&&!(parent?.k==='member'&&key==='obj'&&!parent.computed&&['segments','codec'].includes(parent.prop?.v)))refuse('fixture de segmentos no puede cambiar identidad.');
  if(x.k==='assign'||x.k==='upd'){let node=x.target??x.e;while(node?.k==='member')node=node.obj;if(node?.k==='name'&&node.name==='streamFixture')refuse('fixture de datos es de solo lectura para el decodificador probado.');}
 });}
 if(segmentDeclaration!==1||segmentAdvance!==1||decoderCalls!==1)refuse('bucle de segmentos original no demostrado.');
 const body=program.body.map(s=>s===matches[0]?parseJs(replacement).body[0]:s);
 return {...program,body:[...fixture.body,...body]};
}
