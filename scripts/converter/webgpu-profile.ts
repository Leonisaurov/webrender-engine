/** WebGPU comparison profile: only explicit engine-hosted GPU operations and
 * bounded JSRT values; native guest uses the document GPURegistry. */
import {type JProgram} from './vendor/jsParser.ts';
import {GLOBALES_JS,marcarAmbitos} from './vendor/jsScopes.ts';
import {traducir} from './vendor/jsToLua.ts';
const globals=new Set('document location navigator Math Array String Number Boolean Error TypeError RangeError Float32Array Uint16Array Uint32Array Uint8ClampedArray ImageData GPUBufferUsage GPUTextureUsage GPUMapMode'.split(' '));
const keys=new Set('includes search catch gpu requestAdapter vendor architecture description info requestDevice pushErrorScope createBuffer size usage STORAGE COPY_SRC COPY_DST MAP_READ writeBuffer queue createShaderModule code createComputePipeline layout compute module entryPoint createBindGroup entries getBindGroupLayout binding resource buffer VERTEX INDEX getPreferredCanvasFormat getElementById getContext configure device format alphaMode createTexture RENDER_ATTACHMENT createRenderPipeline vertex fragment primitive buffers arrayStride attributes shaderLocation offset targets topology createCommandEncoder beginComputePass setPipeline setBindGroup dispatchWorkgroups end copyBufferToBuffer getCurrentTexture beginRenderPass colorAttachments view loadOp storeOp clearValue r g b a setVertexBuffer setIndexBuffer drawIndexed createView copyTextureToBuffer texture bytesPerRow submit finish onSubmittedWorkDone popErrorScope message mapAsync READ from getMappedRange unmap slice length putImageData destroy getCompilationInfo values center corner same modeLock validation shaderErrors filter messages type name stack'.split(' '));
const nodes=new Set('decl name call member logic str null expr paren fn if un throw new seqTag assign obj num bin arr tmpl cond block for bool return upd empty break continue'.split(' '));
function walk(x:any,fn:(x:any)=>void){if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(v=>walk(v,fn));return;}fn(x);for(const [key,value] of Object.entries(x))if(key!=='src'&&key!=='fuente')walk(value,fn);}
function refuse(reason:string,line=0):never{throw new Error('Perfil WebGPU nativo: '+reason+(line?' (línea '+line+')':''));}
export function hasWebGPUProfile(program:JProgram):boolean{
 let gpu=false,canvas=false;walk(program,x=>{if(x.k==='member'&&!x.computed&&x.obj?.k==='name'&&x.obj.name==='navigator'&&x.prop?.v==='gpu')gpu=true;if(x.k==='call'&&x.callee?.k==='member'&&!x.callee.computed&&x.callee.prop?.v==='getContext'&&x.args[0]?.e?.v==='webgpu')canvas=true;});return gpu&&canvas;
}
export function translateWebGPU(program:JProgram){
 const binding=(p:any)=>{if(p?.k!=='name'||globals.has(p.name)||p.name.startsWith('__Aurora')||p.name==='J')refuse('Nombre de enlace no admitido: '+p?.name);};
 walk(program,x=>{
   if(!x.k)return;if(!nodes.has(x.k)||x.k==='seqTag'&&x.tag!=='await')refuse('Construcción no admitida: '+x.k,x.line);
   if(x.k==='decl')for(const d of x.decls)binding(d.id);
   if(x.k==='fn'){if(x.generator||x.usaThis||x.usaArguments)refuse('Función no admitida.',x.line);if(x.name)binding({k:'name',name:x.name});for(const p of x.params??[])binding(p);}
   if(x.k==='member'){
    if(!x.computed&&(x.prop?.k!=='str'||!keys.has(x.prop.v)))refuse('Propiedad no admitida: '+x.prop?.v,x.line);
    if(x.computed&&x.prop?.k==='str')refuse('Acceso dinámico de propiedad no admitido.',x.line);
   }
   if(x.k==='obj')for(const p of x.props)if(p.kind!=='prop'||p.computed||p.key?.k!=='str'||!keys.has(p.key.v))refuse('Clave no admitida.',x.line);
   if(x.k==='arr'&&x.items.some((v:any)=>v.spread||v.hueco))refuse('Array disperso no admitido.',x.line);
   if(x.k==='new'&&(x.callee?.k!=='name'||!['Error','Uint32Array','Float32Array','Uint16Array','Uint8ClampedArray','ImageData'].includes(x.callee.name)||x.args.some((v:any)=>v.spread)))refuse('Constructor no admitido.',x.line);
   if(x.k==='call'){
    if(x.args.some((a:any)=>a.spread))refuse('Expansión no admitida.',x.line);
    if(x.callee?.k==='member'&&x.callee.prop?.v==='getContext'&&(!['webgpu','2d'].includes(x.args[0]?.e?.v)||x.args.length!==1))refuse('Contexto no admitido.',x.line);
   }
 });
 const old=[...GLOBALES_JS],writes=new Set<object>();
 try{
  GLOBALES_JS.clear();globals.forEach(n=>GLOBALES_JS.add(n));const marks=marcarAmbitos(program.body,new Set<object>(),undefined,writes);
  if(writes.size)refuse('Escritura a otros globales no admitida.');
  for(const [node,mark] of marks)if(mark==='noDeclerada')refuse('Global no admitido: '+(node as any).name,(node as any).line);
  return traducir(program,{hostAsync:true,hostFunctionScope:true});
 }finally{GLOBALES_JS.clear();old.forEach(n=>GLOBALES_JS.add(n));}
}
