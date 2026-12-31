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
 const old=[...GLOBALES_JS],writes=new Set<object>();
 try{
   GLOBALES_JS.clear();globals.forEach(n=>GLOBALES_JS.add(n));
   const marks=marcarAmbitos(program.body,new Set<object>(),undefined,writes);
   if(writes.size)refuse('Escritura a otros globales no admitida.');
   for(const [node,mark] of marks)if(mark==='noDeclerada')refuse('Global no admitido: '+(node as any).name,(node as any).line);
   return traducir(program,{hostFunctionScope:true});
 }finally{GLOBALES_JS.clear();old.forEach(n=>GLOBALES_JS.add(n));}
}
