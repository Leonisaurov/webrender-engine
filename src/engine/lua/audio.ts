/** Native Lua facades over the same bounded AudioRegistry used by QuickJS.
 * Audio samples cross only via explicit raw binary transfer; no JS evaluation.
 * This initial slice covers offline render/decode, buffer identity, gain and
 * oscillator/buffer-source graph operations. It does not claim live events or
 * the complete Web Audio DOM interface. */
import { EngineEvent } from '../events/events';
import type { AudioRegistry } from '../media/audio';
import { LuaRawMediaBytes } from './base64-loop';
export class LuaAudioAwait {
  constructor(readonly start:()=>Promise<unknown>){}
}
export class LuaAudioState {
  private readonly document:object;
  private disposed=false;
  private unsubscribe?:()=>void;
  private readonly analysisCounts={rms:0,crossings:0,copyError:0};
  get analysisStats(){return {...this.analysisCounts};}
  private readonly contexts=new Map<number,LuaAudioContext>();
  private readonly nodes=new Map<number,LuaAudioNode>();
  private readonly params=new Map<number,LuaAudioParam>();
  private readonly buffers=new Map<number,LuaAudioBuffer>();
  constructor(private readonly engine:any){this.document=engine.document}
  assertActive(){if(this.disposed||this.engine.document!==this.document)throw new Error('Audio object belongs to an inactive Lua document');}
  private registry():AudioRegistry{
    this.assertActive();const r=this.engine.media?.audio as AudioRegistry|undefined;
    if(!r?.available)throw new Error('Web Audio unavailable on this platform');
    this.unsubscribe??=r.subscribe((id,event)=>{
      if(this.disposed||this.engine.document!==this.document)return;
      if(event==='reset'){this.contexts.clear();this.nodes.clear();this.params.clear();this.buffers.clear();return;}
      (this.contexts.get(id)??this.nodes.get(id))?.emit(event);
    });
    return r;
  }
  invoke(id:number,method:string,args:unknown[]=[],bytes?:Uint8Array<ArrayBuffer>){try{return this.registry().invoke(id,method,args,bytes);}catch(error){const e=error as Error;if(e?.name&&e.name!=='Error')throw new Error(e.name+': '+e.message);throw error;}}
  array(id:number,method:string,args:unknown[]=[]){try{return this.registry().array(id,method,args);}catch(error){const e=error as Error;if(e?.name&&e.name!=='Error')throw new Error(e.name+': '+e.message);throw error;}}
  asyncInvoke(id:number,method:string,args:unknown[]=[],bytes?:Uint8Array<ArrayBuffer>){return this.registry().asyncInvoke(id,method,args,bytes);}
  available(){this.assertActive();return !!this.engine.media?.audio?.available;}
  analyzeFloat32(bytes:Uint8Array<ArrayBuffer>,start:number,end:number,mode:string){
    this.assertActive();if(bytes.byteLength%4||bytes.byteLength>8*1024*1024||!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>bytes.byteLength/4)throw new RangeError('Invalid PCM analysis bounds');
    const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(mode==='rms'){this.analysisCounts.rms++;let sum=0;for(let i=start;i<end;i++){const v=data.getFloat32(i*4,true);sum+=v*v;}return Math.sqrt(sum/(end-start));}
    if(mode==='crossings'){this.analysisCounts.crossings++;let n=0;for(let i=start+1;i<end;i++)if(data.getFloat32((i-1)*4,true)<0&&data.getFloat32(i*4,true)>=0)n++;return n;}
    throw new Error('Unknown PCM analysis mode');
  }
  compareFloat32(a:Uint8Array<ArrayBuffer>,b:Uint8Array<ArrayBuffer>,start:number){
    this.assertActive();if(a.byteLength%4||b.byteLength%4||a.byteLength>8*1024*1024||b.byteLength>8*1024*1024||!Number.isInteger(start)||start<0||start+a.byteLength/4>b.byteLength/4)throw new RangeError('Invalid PCM comparison bounds');
    this.analysisCounts.copyError++;const x=new DataView(a.buffer,a.byteOffset,a.byteLength),y=new DataView(b.buffer,b.byteOffset,b.byteLength);let max=-Infinity;
    for(let i=0;i<a.byteLength/4;i++)max=Math.max(max,Math.fround(Math.abs(x.getFloat32(i*4,true)-y.getFloat32((start+i)*4,true))));return max;
  }
  createOffline(channels:number,length:number,sampleRate:number){
    const id=this.invoke(0,'createContext',[true,{numberOfChannels:channels,length,sampleRate}]) as number;
    return this.context(id);
  }
  createLive(sampleRate?:number){
    const id=this.invoke(0,'createContext',[false,sampleRate===undefined?{}:{sampleRate}]) as number;return this.context(id);
  }
  createBuffer(channels:number,length:number,sampleRate:number){
    const id=this.invoke(0,'createBuffer',[{numberOfChannels:channels,length,sampleRate}]) as number;return this.buffer(id);
  }
  context(id:number){
    let obj=this.contexts.get(id);if(!obj){obj=new LuaAudioContext(this,id);this.contexts.set(id,obj)}return obj;
  }
  node(id:number){let obj=this.nodes.get(id);if(!obj){obj=new LuaAudioNode(this,id);this.nodes.set(id,obj)}return obj;}
  param(id:number){let obj=this.params.get(id);if(!obj){obj=new LuaAudioParam(this,id);this.params.set(id,obj)}return obj;}
  buffer(id:number){let obj=this.buffers.get(id);if(!obj){obj=new LuaAudioBuffer(this,id);this.buffers.set(id,obj)}return obj;}
  dispose(){this.disposed=true;this.unsubscribe?.();this.unsubscribe=undefined;this.contexts.clear();this.nodes.clear();this.params.clear();this.buffers.clear();}
}
abstract class LuaAudioObject {
  constructor(protected readonly state:LuaAudioState,protected readonly id:number){}
  identity(state:LuaAudioState){this.state.assertActive();if(state!==this.state)throw new Error('Audio object belongs to another Lua runtime');return this.id;}
  protected call(method:string,args:unknown[]=[],bytes?:Uint8Array<ArrayBuffer>){return this.state.invoke(this.id,method,args,bytes);}
}
export class LuaAudioCompletionEvent extends EngineEvent {
  constructor(readonly renderedBuffer:LuaAudioBuffer){super('complete',{bubbles:false,cancelable:false})}
}
export class LuaAudioEventTarget extends LuaAudioObject {
  private readonly listeners=new Map<string,Set<(event:EngineEvent)=>void>>();
  constructor(state:LuaAudioState,id:number,private readonly eventNames:ReadonlySet<string>){super(state,id);}
  addEventListener(type:string,callback:(event:EngineEvent)=>void){
    this.state.assertActive();if(!this.eventNames.has(type))throw new Error('Web Audio event outside native profile: '+type);
    let group=this.listeners.get(type);if(!group){group=new Set();this.listeners.set(type,group);}group.add(callback);
  }
  removeEventListener(type:string,callback:(event:EngineEvent)=>void){this.listeners.get(type)?.delete(callback);}
  emit(type:string,completed?:LuaAudioBuffer){
    if(!this.eventNames.has(type))return;
    const group=this.listeners.get(type);if(!group?.size)return;
    const event=completed?new LuaAudioCompletionEvent(completed):new EngineEvent(type,{bubbles:false,cancelable:false});
    event.target=this;event.currentTarget=this;event.eventPhase=2;
    try{for(const callback of [...group]){if(event.immediateStopped)break;if(group.has(callback))callback(event);}}
    finally{event.currentTarget=null;event.eventPhase=0;}
  }
}
export class LuaAudioContext extends LuaAudioEventTarget {
  constructor(state:LuaAudioState,id:number){super(state,id,new Set(['statechange','complete']));}
  get currentTime(){return this.call('currentTime')}
  get sampleRate(){return this.call('sampleRate')}
  get stateName(){return this.call('state')}
  get contextType(){return this.call('contextType')}
  get destination(){return this.state.node(this.call('destination') as number)}
  createGain(){return this.state.node(this.call('createGain') as number)}
  createOscillator(){return this.state.node(this.call('createOscillator') as number)}
  createBufferSource(){return this.state.node(this.call('createBufferSource') as number)}
  createAnalyser(){return this.state.node(this.call('createAnalyser') as number)}
  createBuffer(channels:number,length:number,sampleRate:number){return this.state.createBuffer(channels,length,sampleRate)}
  startRendering(){return new LuaAudioAwait(async()=>{const b=this.state.buffer(await this.state.asyncInvoke(this.id,'startRendering') as number);this.emit('complete',b);return b;})}
  decodeAudioData(bytes:Uint8Array<ArrayBuffer>){return new LuaAudioAwait(async()=>this.state.buffer(await this.state.asyncInvoke(this.id,'decodeAudioData',[],bytes) as number))}
  lifecycle(method:'resume'|'suspend'|'close'){return new LuaAudioAwait(()=>this.state.asyncInvoke(this.id,method))}
}
export class LuaAudioNode extends LuaAudioEventTarget {
  constructor(state:LuaAudioState,id:number){super(state,id,new Set(['ended']));}
  get context(){return this.state.context(this.call('context') as number)}
  get nodeType(){return this.call('nodeType')}
  get type():string{return this.call('type') as string}
  set type(v:string){this.call('set:type',[v])}
  get gain(){return this.state.param(this.call('gain') as number)}
  get frequency(){return this.state.param(this.call('frequency') as number)}
  get detune(){return this.state.param(this.call('detune') as number)}
  get playbackRate(){return this.state.param(this.call('playbackRate') as number)}
  get fftSize():number{return this.call('fftSize') as number}
  set fftSize(v:number){this.call('set:fftSize',[v]);}
  get smoothingTimeConstant():number{return this.call('smoothingTimeConstant') as number}
  set smoothingTimeConstant(v:number){this.call('set:smoothingTimeConstant',[v]);}
  get frequencyBinCount(){return this.call('frequencyBinCount') as number;}
  getByteFrequencyBytes(length:number){return new LuaRawMediaBytes(this.state.array(this.id,'getByteFrequencyData',[length]));}
  getFloatTimeDomainBytes(length:number){return new LuaRawMediaBytes(this.state.array(this.id,'getFloatTimeDomainData',[length]));}
  get buffer(){const id=this.call('buffer') as number|null;return id===null?null:this.state.buffer(id)}
  set buffer(value:LuaAudioBuffer|null){
    if(value!==null&&!(value instanceof LuaAudioBuffer))throw new Error('Expected AudioBuffer');this.call('setBuffer',[value===null?null:value.identity(this.state)])
  }
  connect(destination:LuaAudioNode,output?:number,input?:number){
    if(!(destination instanceof LuaAudioNode))throw new Error('Expected AudioNode');
    this.call('connect',[destination.identity(this.state),output??0,input??0]);return destination;
  }
  disconnect(){this.call('disconnect',['all'])}
  start(when?:number,offset?:number,duration?:number){
    const args:number[]=[];if(when!==undefined)args.push(when);if(offset!==undefined)args.push(offset);if(duration!==undefined)args.push(duration);this.call('start',args)
  }
  stop(when?:number){this.call('stop',when===undefined?[]:[when])}
}
export class LuaAudioParam extends LuaAudioObject {
  get value():number{return this.call('value') as number}
  set value(value:number){this.call('setValue',[value])}
  get defaultValue(){return this.call('defaultValue')}
  schedule(method:string,value:number,time:number){this.call(method,[value,time]);return this;}
}
export class LuaAudioBuffer extends LuaAudioObject {
  get length(){return this.call('length')}
  get sampleRate(){return this.call('sampleRate')}
  get numberOfChannels(){return this.call('numberOfChannels')}
  get duration(){return this.call('duration')}
  getChannelBytes(channel:number){return new LuaRawMediaBytes(this.state.array(this.id,'getChannelData',[channel]));}
  copyToChannelBytes(bytes:Uint8Array<ArrayBuffer>,channel:number,start?:number){this.call('copyToChannel',[channel,start??0],bytes);}
}
