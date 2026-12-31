/** A bounded, editable WebGL/WebGL2 comparison profile. Native Lua's WebGL
 * facade is the only destination: no evaluation of original JavaScript. */
import {type JProgram} from './vendor/jsParser.ts';
import {GLOBALES_JS,marcarAmbitos} from './vendor/jsScopes.ts';
import {traducir} from './vendor/jsToLua.ts';
const globals=new Set('document Math Array String Number Boolean Error TypeError RangeError Float32Array Uint8Array Uint16Array Int8Array Int16Array Int32Array Uint32Array Uint8ClampedArray requestAnimationFrame cancelAnimationFrame console'.split(' '));
const glMethods=new Set('createProgram createShader shaderSource compileShader getShaderParameter getShaderInfoLog attachShader linkProgram getProgramParameter getProgramInfoLog createBuffer bindBuffer bufferData useProgram getAttribLocation enableVertexAttribArray vertexAttribPointer createTexture activeTexture bindTexture texParameteri texImage2D uniform1i getUniformLocation readPixels createFramebuffer createRenderbuffer bindFramebuffer framebufferTexture2D bindRenderbuffer renderbufferStorage framebufferRenderbuffer checkFramebufferStatus clearColor clear uniformMatrix4fv viewport enable drawElements getError createVertexArray bindVertexArray drawBuffers drawArraysInstanced readBuffer'.split(' '));
const keys=new Set([...glMethods,...'VERTEX_SHADER FRAGMENT_SHADER COMPILE_STATUS LINK_STATUS ARRAY_BUFFER STATIC_DRAW ELEMENT_ARRAY_BUFFER FLOAT TEXTURE0 TEXTURE_2D TEXTURE_MIN_FILTER NEAREST TEXTURE_MAG_FILTER TEXTURE_WRAP_S CLAMP_TO_EDGE TEXTURE_WRAP_T RGBA UNSIGNED_BYTE FRAMEBUFFER COLOR_ATTACHMENT0 RENDERBUFFER DEPTH_COMPONENT16 DEPTH_ATTACHMENT FRAMEBUFFER_COMPLETE COLOR_BUFFER_BIT DEPTH_BUFFER_BIT DEPTH_TEST TRIANGLES UNSIGNED_SHORT RGBA8 COLOR_ATTACHMENT1 NO_ERROR getElementById getContext createElement width height length push slice map from cos sin stack name message antialias preserveDrawingBuffer fbo fboPixel center corner error identity fbo2 mrt0 mrt1 error2 isolated'.split(' ')]);
const nodes=new Set('decl name str call member null arr bool num fn expr assign un new bin return cond if throw forof block obj paren for upd logic try empty break continue seq'.split(' '));
function walk(x:any,fn:(x:any)=>void){if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(v=>walk(v,fn));return;}fn(x);for(const [key,value] of Object.entries(x))if(key!=='src'&&key!=='fuente')walk(value,fn);}
function refuse(reason:string,line=0):never{throw new Error('Perfil WebGL nativo: '+reason+(line?' (línea '+line+')':''));}
export function hasWebGLProfile(program:JProgram):boolean{
 let context=false,operation=false;walk(program,x=>{if(x.k==='call'&&x.callee?.k==='member'&&!x.callee.computed){if(x.callee.prop?.v==='getContext'&&['webgl','webgl2','experimental-webgl'].includes(x.args[0]?.e?.v))context=true;if(glMethods.has(x.callee.prop?.v))operation=true;}});return context&&operation;
}
// A block function may be lowered only when its binding has no observables
// outside that block, is never assigned, and has no uses before declaration.
// Keep a separate lexical declaration for recursive capture. The original
// source remains unchanged in the editor; this is an AST lowering.
function lowerBlockFunctions(program:JProgram){
 const candidates:{body:any[],index:number,stat:any}[]=[];
 walk(program,node=>{if(node.k==='block'&&Array.isArray(node.body))node.body.forEach((stat:any,index:number)=>{if(stat.k==='fn')candidates.push({body:node.body,index,stat});});});
 for(const candidate of candidates){
  const {body,stat}=candidate,name=stat.name,index=body.indexOf(stat);if(index<0)refuse('Función de bloque no localizada.');
  const permitted=new Set<object>();
  for(const statement of body.slice(index))walk(statement,n=>permitted.add(n));
  walk(program,n=>{
   if(n.k==='name'&&n.name===name&&!permitted.has(n))refuse('Uso de función de bloque fuera de su alcance probado: '+name,n.line);
   if(n.k==='fn'&&n.name===name&&n!==stat&&n!==stat.fn)refuse('Enlace de función de bloque ambiguo: '+name,n.line);
   if(n.k==='decl')for(const d of n.decls)walk(d.id,p=>{if(p.k==='name'&&p.name===name)refuse('Declaración de función de bloque ambigua: '+name,n.line);});
   if(n.k==='assign'&&n.target?.k==='name'&&n.target.name===name||n.k==='upd'&&n.e?.k==='name'&&n.e.name===name)refuse('Reasignación de función de bloque no admitida.',n.line);
   if(n.k==='fn')for(const param of n.params??[])walk(param,p=>{if(p.k==='name'&&p.name===name)refuse('Parámetro de función de bloque ambiguo.',n.line);});
  });
  body.splice(index,1,{k:'decl',kind:'let',decls:[{id:{k:'name',name},init:null}],line:stat.line},{k:'expr',e:{k:'assign',op:'=',target:{k:'name',name,line:stat.line},value:stat.fn,line:stat.line},line:stat.line});
 }
}
export function translateWebGL(program:JProgram){
 const binding=(p:any)=>{if(p?.k==='name'){if(globals.has(p.name)||p.name.startsWith('__Aurora')||p.name==='J')refuse('Nombre reservado: '+p.name);return;}if(p?.k==='arr'&&p.items.every((v:any)=>v?.k==='name')){p.items.forEach(binding);return;}refuse('Patrón de declaración fuera del perfil.');};
 walk(program,x=>{
  if(!x.k)return;if(!nodes.has(x.k))refuse('Construcción no admitida: '+x.k,x.line);
  if(x.k==='decl')for(const d of x.decls)binding(d.id);
  if(x.k==='try'&&x.handler?.param)binding(x.handler.param);
  if(x.k==='fn'){if(x.async||x.generator||x.usaThis||x.usaArguments)refuse('Función fuera del perfil.',x.line);if(x.name)binding({k:'name',name:x.name});for(const p of x.params??[])binding(p);}
  if(x.k==='member'){
    if(x.optional)refuse('Acceso opcional no incluido.',x.line);
    if(!x.computed&&(x.prop?.k!=='str'||!keys.has(x.prop.v)))refuse('Propiedad no incluida: '+x.prop?.v,x.line);
    if(x.computed&&x.prop?.k==='str')refuse('Propiedad dinámica no admitida.',x.line);
  }
  if(x.k==='obj')for(const p of x.props)if(p.kind!=='prop'||p.computed||p.key?.k!=='str'||!keys.has(p.key.v))refuse('Clave de objeto fuera del perfil.',x.line);
  if(x.k==='new'&&(x.callee?.k!=='name'||!['Float32Array','Uint8Array','Uint16Array','Int8Array','Int16Array','Int32Array','Uint32Array','Uint8ClampedArray','Error','TypeError','RangeError'].includes(x.callee.name)||x.args.some((a:any)=>a.spread)))refuse('Constructor fuera del perfil.',x.line);
  if(x.k==='call'){
    if(x.optional)refuse('Llamada opcional no admitida.',x.line);
    if(x.args.some((a:any)=>a.spread)&&!(x.callee?.k==='member'&&x.callee.prop?.v==='push'))refuse('Expansión solo en push de arrays.',x.line);
    if(x.callee?.k==='member'&&x.callee.prop?.v==='getContext'&&(!['webgl','webgl2','experimental-webgl','2d'].includes(x.args[0]?.e?.v)||x.args.length>2))refuse('Tipo de Canvas no admitido.',x.line);
    if(x.callee?.k==='member'&&x.callee.prop?.v==='createElement'&&x.args[0]?.e?.v!=='canvas')refuse('Solo creación de canvas incluida.',x.line);
  }
 });
 lowerBlockFunctions(program);
 const old=[...GLOBALES_JS],writes=new Set<object>();
 try{
   GLOBALES_JS.clear();globals.forEach(n=>GLOBALES_JS.add(n));
   const marks=marcarAmbitos(program.body,new Set<object>(),undefined,writes);
   if(writes.size)refuse('Escritura a otros globales no admitida.');
   for(const [node,mark] of marks)if(mark==='noDeclerada')refuse('Global no admitido: '+(node as any).name,(node as any).line);
   return traducir(program,{hostFunctionScope:true});
 }finally{GLOBALES_JS.clear();old.forEach(n=>GLOBALES_JS.add(n));}
}
