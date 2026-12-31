/** Document-scoped, capability-checked native Lua entry to the existing
 * GPURegistry. Resource identifiers never cross the Lua ABI as numbers. */
import type {GPURegistry} from '../graphics/webgpu';
import {LuaRawMediaBytes} from './base64-loop';
import {LuaAudioAwait} from './audio';
type Kind='gpu'|'canvas'|'adapter'|'device'|'buffer'|'texture'|'shader'|'computePipeline'|'renderPipeline'|'layout'|'bindGroup'|'encoder'|'computePass'|'renderPass'|'view'|'commands';
type Spec={receiver:Kind[],keys:string[],out?:Kind,async?:boolean};
const spec=(receiver:Kind|Kind[],keys:string,out?:Kind,async=false):Spec=>({receiver:Array.isArray(receiver)?receiver:[receiver],keys:keys?keys.split(' '):[],out,async});
const pass:Kind[]=['computePass','renderPass'];
const operations:Record<string,Spec>={
 format:spec('gpu',''),adapter:spec('gpu','options','adapter',true),device:spec('adapter','options','device',true),
 configure:spec('canvas','device config'),unconfigure:spec('canvas',''),currentTexture:spec('canvas','','texture'),
 createBuffer:spec('device','desc','buffer'),createTexture:spec('device','desc','texture'),shader:spec('device','desc','shader'),
 computePipeline:spec('device','desc','computePipeline'),renderPipeline:spec('device','desc','renderPipeline'),
 layout:spec(['computePipeline','renderPipeline'],'index','layout'),bindGroup:spec('device','desc','bindGroup'),encoder:spec('device','','encoder'),
 pushError:spec('device','filter'),popError:spec('device','',undefined,true),done:spec('device','',undefined,true),destroyDevice:spec('device',''),
 map:spec('buffer','mode offset size',undefined,true),unmap:spec('buffer',''),destroyBuffer:spec('buffer',''),
 compilationInfo:spec('shader','',undefined,true),view:spec('texture','desc','view'),destroyTexture:spec('texture',''),
 computePass:spec('encoder','','computePass'),renderPass:spec('encoder','desc','renderPass'),
 copyBuffer:spec('encoder','source sourceOffset destination destinationOffset size'),copyTexture:spec('encoder','texture buffer bytesPerRow offset size'),
 finish:spec('encoder','','commands'),submit:spec('device','commands'),
 pipeline:spec(pass,'pipeline'),group:spec(pass,'index group'),dispatch:spec('computePass','x y z'),draw:spec('renderPass','count instances first firstInstance'),
 drawIndexed:spec('renderPass','count instances first base firstInstance'),vertexBuffer:spec('renderPass','slot buffer'),indexBuffer:spec('renderPass','buffer format'),end:spec(pass,''),
};
const own=(o:object,k:string)=>Object.hasOwn(o,k);
function record(v:unknown):Record<string,any>{if(!v||typeof v!=='object'||Array.isArray(v))throw new TypeError('Expected WebGPU descriptor record');return v as Record<string,any>;}
function seq(v:unknown,max=32):any[]{if(!Array.isArray(v)||v.length>max)throw new TypeError('Expected bounded WebGPU descriptor sequence');return v;}
function validateJson(v:any,budget:{nodes:number},depth=0){
 if(depth>16||++budget.nodes>4096)throw new RangeError('WebGPU descriptor nesting or item budget');
 if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return;
 if(Array.isArray(v)){for(const x of v)validateJson(x,budget,depth+1);return;}
 for(const [k,x] of Object.entries(record(v))){if(['__proto__','prototype','constructor'].includes(k))throw new TypeError('Reserved WebGPU descriptor key');validateJson(x,budget,depth+1);}
}
export class LuaGPUState{
 private readonly handles=new Map<number,LuaGPUHandle>();readonly root:LuaGPUHandle;
 constructor(private readonly registry:GPURegistry,private readonly active:()=>void){this.root=new LuaGPUHandle(this,'gpu',0);}
 assertActive(){this.active();}
 get available(){this.assertActive();return this.registry.available;}
 wrap(kind:Kind,id:number){this.assertActive();if(!Number.isSafeInteger(id)||id<1)throw new Error('Invalid native WebGPU result');let h=this.handles.get(id);if(!h){h=new LuaGPUHandle(this,kind,id);this.handles.set(id,h);}else if(h.kind!==kind)throw new Error('Native WebGPU resource kind mismatch');return h;}
 invoke(owner:LuaGPUHandle,op:string,json:string,refs:LuaGPUHandle[]){
  this.assertActive();if(!own(operations,op)||refs.length>32||json.length>120000)throw new TypeError('WebGPU operation outside native Lua profile');const s=operations[op],id=owner.ref(this,s.receiver);
  const q=record(JSON.parse(json));validateJson(q,{nodes:0});if(Object.keys(q).some(k=>!s.keys.includes(k)))throw new TypeError('WebGPU descriptor field outside native Lua profile');
  let used=new Set<number>();
  const ref=(v:any,k:Kind|Kind[])=>{const p=record(v),slot=p.$resource;if(Object.keys(p).length!==1||!Number.isInteger(slot)||slot<1||slot>refs.length)throw new TypeError('WebGPU resource requires opaque userdata, not a raw ID');used.add(slot);return refs[slot-1].ref(this,Array.isArray(k)?k:[k]);};
  const field=(obj:any,key:string,kind:Kind|Kind[])=>{const r=record(obj);r[key]=ref(r[key],kind);};
  switch(op){
   case 'configure':field(q,'device','device');break;
   case 'computePipeline':field(q.desc?.compute,'module','shader');break;
   case 'renderPipeline':field(q.desc?.vertex,'module','shader');field(q.desc?.fragment,'module','shader');break;
   case 'bindGroup':field(q.desc,'layout','layout');for(const e of seq(q.desc?.entries,16))field(e.resource,'buffer','buffer');break;
   case 'renderPass':for(const a of seq(q.desc?.colorAttachments,4))field(a,'view','view');break;
   case 'copyBuffer':field(q,'source','buffer');field(q,'destination','buffer');break;
   case 'copyTexture':field(q,'texture','texture');field(q,'buffer','buffer');break;
   case 'submit':q.commands=seq(q.commands,8).map(v=>ref(v,'commands'));break;
   case 'pipeline':field(q,'pipeline',owner.kind==='computePass'?'computePipeline':'renderPipeline');break;
   case 'group':field(q,'group','bindGroup');break;
   case 'vertexBuffer':case 'indexBuffer':field(q,'buffer','buffer');break;
  }
  if(used.size!==refs.length)throw new TypeError('Unused WebGPU resource reference');
  const request=JSON.stringify({...q,op,...(owner.kind==='gpu'?{}:{id})});
  const decode=(text:string)=>{this.assertActive();const r=JSON.parse(text);if(r.error){const e=new Error(r.message);e.name=r.error;throw e;}const v=r.value;if(op==='currentTexture')return this.wrap('texture',v.id);if(s.out)return v==null?null:this.wrap(s.out,v);if(op==='map'){if(!Array.isArray(v)||v.length>512*1024||v.some((x:any)=>!Number.isInteger(x)||x<0||x>255))throw new Error('Invalid WebGPU mapped bytes');return new LuaRawMediaBytes(Uint8Array.from(v));}if(op==='popError'||op==='compilationInfo')return JSON.stringify(v);return v;};
  return s.async?new LuaAudioAwait(async()=>decode(await this.registry.rpcAsync(request))):decode(this.registry.rpc(request));
 }
 writeBuffer(owner:LuaGPUHandle,buffer:LuaGPUHandle,offset:number,bytes:Uint8Array<ArrayBuffer>){
  this.assertActive();const id=owner.ref(this,['device']),target=buffer.ref(this,['buffer']);if(bytes.length>512*1024||!Number.isSafeInteger(offset)||offset<0)throw new RangeError('WebGPU write budget');const r=JSON.parse(this.registry.rpc(JSON.stringify({op:'writeBuffer',id,buffer:target,offset,data:Array.from(bytes)})));if(r.error){const e=new Error(r.message);e.name=r.error;throw e;}
 }
}
export class LuaGPUHandle{
 constructor(private readonly state:LuaGPUState,readonly kind:Kind,private readonly id:number){}
 ref(owner:LuaGPUState,kinds:Kind[]){if(this.state!==owner||!kinds.includes(this.kind))throw new TypeError('Foreign or wrong-kind WebGPU resource');owner.assertActive();return this.id;}
 get available(){return this.state.available;}
 invoke(op:string,json:string,refs:LuaGPUHandle[]){if(own(operations,op)&&operations[op].async)throw new TypeError('Use invokeAsync for WebGPU asynchronous operation');return this.state.invoke(this,op,json,refs);}
 invokeAsync(op:string,json:string,refs:LuaGPUHandle[]){if(!own(operations,op)||!operations[op].async)throw new TypeError('Expected asynchronous WebGPU operation');return this.state.invoke(this,op,json,refs);}
 writeBuffer(buffer:LuaGPUHandle,offset:number,bytes:Uint8Array<ArrayBuffer>){return this.state.writeBuffer(this,buffer,offset,bytes);}
}
