/** Native Lua facades over the same bounded AudioRegistry used by QuickJS.
 * Audio samples cross only via explicit raw binary transfer; no JS evaluation.
 * This initial slice covers offline render/decode, buffer identity, gain and
 * oscillator/buffer-source graph operations. It does not claim live events or
 * the complete Web Audio DOM interface. */
import type { AudioRegistry } from '../media/audio';
import { LuaRawMediaBytes } from './base64-loop';
export class LuaAudioAwait {
  constructor(readonly start:()=>Promise<unknown>){}
}
export class LuaAudioState {
  private readonly document:object;
  private disposed=false;
  private readonly contexts=new Map<number,LuaAudioContext>();
  private readonly nodes=new Map<number,LuaAudioNode>();
  private readonly params=new Map<number,LuaAudioParam>();
  private readonly buffers=new Map<number,LuaAudioBuffer>();
  constructor(private readonly engine:any){this.document=engine.document}
  assertActive(){if(this.disposed||this.engine.document!==this.document)throw new Error('Audio object belongs to an inactive Lua document');}
  private registry():AudioRegistry{
    this.assertActive();const r=this.engine.media?.audio as AudioRegistry|undefined;
    if(!r?.available)throw new Error('Web Audio unavailable on this platform');
    return r;
  }
  invoke(id:number,method:string,args:unknown[]=[],bytes?:Uint8Array<ArrayBuffer>){return this.registry().invoke(id,method,args,bytes);}
  array(id:number,method:string,args:unknown[]=[]){return this.registry().array(id,method,args);}
  asyncInvoke(id:number,method:string,args:unknown[]=[],bytes?:Uint8Array<ArrayBuffer>){return this.registry().asyncInvoke(id,method,args,bytes);}
  available(){this.assertActive();return !!this.engine.media?.audio?.available;}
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
  dispose(){this.disposed=true;this.contexts.clear();this.nodes.clear();this.params.clear();this.buffers.clear();}
}
abstract class LuaAudioObject {
  constructor(protected readonly state:LuaAudioState,protected readonly id:number){}
  identity(state:LuaAudioState){this.state.assertActive();if(state!==this.state)throw new Error('Audio object belongs to another Lua runtime');return this.id;}
  protected call(method:string,args:unknown[]=[],bytes?:Uint8Array<ArrayBuffer>){return this.state.invoke(this.id,method,args,bytes);}
}
export class LuaAudioContext extends LuaAudioObject {
  get currentTime(){return this.call('currentTime')}
  get sampleRate(){return this.call('sampleRate')}
  get stateName(){return this.call('state')}
  get contextType(){return this.call('contextType')}
  get destination(){return this.state.node(this.call('destination') as number)}
  createGain(){return this.state.node(this.call('createGain') as number)}
  createOscillator(){return this.state.node(this.call('createOscillator') as number)}
  createBufferSource(){return this.state.node(this.call('createBufferSource') as number)}
  createBuffer(channels:number,length:number,sampleRate:number){return this.state.createBuffer(channels,length,sampleRate)}
  startRendering(){return new LuaAudioAwait(async()=>this.state.buffer(await this.state.asyncInvoke(this.id,'startRendering') as number))}
  decodeAudioData(bytes:Uint8Array<ArrayBuffer>){return new LuaAudioAwait(async()=>this.state.buffer(await this.state.asyncInvoke(this.id,'decodeAudioData',[],bytes) as number))}
  lifecycle(method:'resume'|'suspend'|'close'){return new LuaAudioAwait(()=>this.state.asyncInvoke(this.id,method))}
}
export class LuaAudioNode extends LuaAudioObject {
  get context(){return this.state.context(this.call('context') as number)}
  get nodeType(){return this.call('nodeType')}
  get type():string{return this.call('type') as string}
  set type(v:string){this.call('set:type',[v])}
  get gain(){return this.state.param(this.call('gain') as number)}
  get frequency(){return this.state.param(this.call('frequency') as number)}
  get detune(){return this.state.param(this.call('detune') as number)}
  get playbackRate(){return this.state.param(this.call('playbackRate') as number)}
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
