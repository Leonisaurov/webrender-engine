// Browser-backed native Lua MediaSource facade. Registry-owned opaque handles,
// exact binary bytes, bounded allocations, and real source/buffer events only.
import { EngineEvent } from '../events/events';
import type { MediaStreamRegistry } from '../media/streams';
import {decodeBase64Loop,MAX_BASE64_LOOP_DOCUMENT_BYTES,MAX_BASE64_LOOP_UNITS,type Base64LoopProfile} from './base64-loop';
export const MAX_LUA_MEDIA_APPEND_BYTES=8*1024*1024;
export class LuaMediaStreamState {
 private readonly document:object;
 private readonly sources=new Map<number,LuaMediaSource>();private readonly buffers=new Map<number,LuaSourceBuffer>();
 private disposed=false;private decodedBytes=0;private unsubscribe?:()=>void;
 constructor(private readonly engine:any){this.document=engine.document;}
 assertActive(){if(this.disposed||this.engine.document!==this.document)throw new Error('MediaSource belongs to an inactive Lua document');}
 private registry():MediaStreamRegistry{this.assertActive();const r=this.engine.media?.streams;if(!r)throw new Error('MediaSource is unavailable on this host');return r;}
 invoke(id:number,method:string,args:unknown[]=[],bytes?:Uint8Array<ArrayBuffer>){return this.registry().invoke(id,method,args,bytes);}
 create(){const r=this.registry();this.unsubscribe??=r.subscribe((id,event)=>{if(this.disposed||this.engine.document!==this.document)return;if(event==='reset'){this.sources.clear();this.buffers.clear();return;}const target=this.sources.get(id)||this.buffers.get(id);if(target&&target.eventNames.has(event))target.emit(event);});const id=this.invoke(0,'create') as number;const source=new LuaMediaSource(this,id);this.sources.set(id,source);return source;}
 decodeBase64(profile:Base64LoopProfile,input:string){this.assertActive();if(typeof input!=="string"||input.length>MAX_BASE64_LOOP_UNITS)throw new Error('Base64 loop input exceeds its text budget');const capacity=Math.floor(input.length*3/4);if(this.decodedBytes+capacity>MAX_BASE64_LOOP_DOCUMENT_BYTES)throw new Error('Base64 loop document allocation budget exceeded');const result=decodeBase64Loop(profile,input);this.decodedBytes+=capacity;return result;}
 isTypeSupported(type:string){return this.invoke(0,'isTypeSupported',[type]) as boolean;}
 buffer(id:number){let target=this.buffers.get(id);if(!target){target=new LuaSourceBuffer(this,id);this.buffers.set(id,target)}return target;}
 revoke(url:string){if(!url.startsWith('blob:aurora-media/'))throw new Error('Only document-owned MediaSource URLs may be revoked');this.invoke(0,'revokeURL',[url]);}
 dispose(){this.disposed=true;this.decodedBytes=0;this.unsubscribe?.();this.unsubscribe=undefined;this.sources.clear();this.buffers.clear();}
}
export class LuaMediaStreamEventTarget {
 private readonly listeners=new Map<string,Set<(event:EngineEvent)=>void>>();
 constructor(protected readonly state:LuaMediaStreamState,protected readonly id:number,readonly eventNames:ReadonlySet<string>){}
 identity(state:LuaMediaStreamState){this.state.assertActive();if(state!==this.state)throw new Error('MediaSource object belongs to another runtime');return this.id;}
 protected call(method:string,args:unknown[]=[],bytes?:Uint8Array<ArrayBuffer>){return this.state.invoke(this.id,method,args,bytes);}
 addEventListener(type:string,listener:(ev:EngineEvent)=>void){this.state.assertActive();if(!this.eventNames.has(type))throw new Error('MediaSource event outside native profile: '+type);let group=this.listeners.get(type);if(!group){group=new Set();this.listeners.set(type,group)}group.add(listener);}
 removeEventListener(type:string,listener:(ev:EngineEvent)=>void){this.listeners.get(type)?.delete(listener);}
 emit(type:string){this.state.assertActive();const group=this.listeners.get(type);if(!group?.size)return;const ev=new EngineEvent(type,{bubbles:false,cancelable:false});ev.target=this;ev.currentTarget=this;ev.eventPhase=2;try{for(const listener of [...group]){if(ev.immediateStopped)break;if(group.has(listener))listener(ev);}}finally{ev.currentTarget=null;ev.eventPhase=0;}}
}
const sourceEvents=new Set(['sourceopen','sourceended','sourceclose']);
const bufferEvents=new Set(['updatestart','update','updateend','error','abort']);
export class LuaMediaSource extends LuaMediaStreamEventTarget {
 readonly sourceBuffers:LuaSourceBufferList;readonly activeSourceBuffers:LuaSourceBufferList;
 constructor(state:LuaMediaStreamState,id:number){super(state,id,sourceEvents);this.sourceBuffers=new LuaSourceBufferList(state,id,false);this.activeSourceBuffers=new LuaSourceBufferList(state,id,true);}
 get readyState(){return this.call('readyState');}get duration(){return this.call('duration');}
 createObjectURL(){return this.call('createURL');}
 addSourceBuffer(type:string){return this.state.buffer(this.call('addSourceBuffer',[type]) as number);}
 removeSourceBuffer(buffer:LuaSourceBuffer){if(!(buffer instanceof LuaSourceBuffer))throw new Error('Expected native SourceBuffer');this.call('removeSourceBuffer',[buffer.identity(this.state)]);}
 endOfStream(error?:string|null){this.call('endOfStream',error==null?[]:[error]);}
}
export class LuaSourceBufferList {
 constructor(private readonly state:LuaMediaStreamState,private readonly id:number,private readonly active:boolean){}
 private ids(){return this.state.invoke(this.id,this.active?'activeSourceBuffers':'sourceBuffers') as number[];}
 get length(){return this.ids().length;}
 item(index:number){const id=this.ids()[index];return id===undefined?null:this.state.buffer(id);}
}
export class LuaSourceBuffer extends LuaMediaStreamEventTarget {
 constructor(state:LuaMediaStreamState,id:number){super(state,id,bufferEvents);}
 get updating(){return this.call('updating');}
 get buffered(){return new LuaMediaTimeRanges(this.state,this.call('buffered') as number[][]);}
 appendBufferBytes(bytes:Uint8Array<ArrayBuffer>){if(!(bytes instanceof Uint8Array)||bytes.byteLength>MAX_LUA_MEDIA_APPEND_BYTES)throw new Error('Invalid or oversized SourceBuffer byte transfer');this.call('appendBuffer',[],bytes);}
 remove(start:number,end:number){this.call('remove',[start,end]);}
 abort(){this.call('abort');}
}
export class LuaMediaTimeRanges {
 constructor(private readonly state:LuaMediaStreamState,private readonly ranges:number[][]){}
 get length(){this.state.assertActive();return this.ranges.length;}
 at(index:number,side:number){this.state.assertActive();if(!Number.isInteger(index)||index<0||index>=this.ranges.length)throw new RangeError('TimeRanges index out of bounds');return this.ranges[index][side];}
}
