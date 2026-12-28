import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten-core';
import type { AudioRegistry } from './audio';
const encode=(v:unknown)=>JSON.stringify(v,(_,x)=>typeof x==='number'&&!Number.isFinite(x)?{$number:String(x)}:x);
const decode=(s:string)=>JSON.parse(s,(_,x)=>x&&typeof x==='object'&&'$number'in x?Number(x.$number):x);
function failure(e:any){return {ok:false,name:e?.name||'Error',message:e?.message||String(e)}}
export function installAudioBindings(ctx:QuickJSContext,registry:AudioRegistry,call:(fn:QuickJSHandle,args:QuickJSHandle[])=>unknown,pump:()=>void):()=>void{
  if(!registry.available)return()=>{};
  const parse=(id:QuickJSHandle,m:QuickJSHandle,args:QuickJSHandle,raw?:QuickJSHandle)=>{
    const str=ctx.getString(args);if(str.length>16384)throw new RangeError('Audio arguments too large');
    const a=decode(str);if(!Array.isArray(a))throw new TypeError('Expected audio argument list');
    let bytes:Uint8Array<ArrayBuffer>|undefined;
    if(raw&&ctx.typeof(raw)!=='undefined'){
      const view=ctx.getArrayBuffer(raw);try{if(view.value.byteLength>32*1024*1024)throw new DOMException('Audio transfer limit','QuotaExceededError');bytes=new Uint8Array(view.value)}finally{view.dispose()}
    }
    return {id:ctx.getNumber(id),method:ctx.getString(m),args:a,bytes};
  };
  const sync=ctx.newFunction('__auroraAudioCall',(id,m,args,raw)=>{
    try{const p=parse(id,m,args,raw);return ctx.newString(encode({ok:true,value:registry.invoke(p.id,p.method,p.args,p.bytes)}))}
    catch(e){return ctx.newString(encode(failure(e)))}
  });
  const array=ctx.newFunction('__auroraAudioArray',(id,m,args)=>{
    try{const p=parse(id,m,args);return ctx.newArrayBuffer(registry.array(p.id,p.method,p.args).buffer)}
    catch(e:any){const h=ctx.newError(e?.message||String(e));const n=ctx.newString(e?.name||'Error');ctx.setProp(h,'name',n);n.dispose();return{error:h}}
  });
  const async=ctx.newFunction('__auroraAudioAsync',(id,m,args,raw)=>{
    const promise=ctx.newPromise();
    let task:Promise<unknown>;
    try{const p=parse(id,m,args,raw);task=registry.asyncInvoke(p.id,p.method,p.args,p.bytes)}
    catch(e){task=Promise.reject(e)}
    void task.then(value=>({ok:true,value}),failure).then(result=>{
      if(!ctx.alive)return;
      const h=ctx.newString(encode(result));promise.resolve(h);h.dispose();pump();
    });
    return promise.handle;
  });
  for(const [name,h] of [['__auroraAudioCall',sync],['__auroraAudioArray',array],['__auroraAudioAsync',async]]as const){ctx.setProp(ctx.global,name,h);h.dispose()}
  const emit=ctx.unwrapResult(ctx.evalCode(GUEST_AUDIO_SOURCE,'<aurora-web-audio>'));
  registry.setSink((id,event)=>{if(!ctx.alive||!emit.alive)return;const a=ctx.newNumber(id),b=ctx.newString(event);try{call(emit,[a,b])}finally{a.dispose();b.dispose()}});
  return()=>{registry.setSink(null);if(emit.alive)emit.dispose()};
}
const GUEST_AUDIO_SOURCE=String.raw`(()=>{
 const host=globalThis.__auroraAudioCall,hostArray=globalThis.__auroraAudioArray,hostAsync=globalThis.__auroraAudioAsync;
 delete globalThis.__auroraAudioCall;delete globalThis.__auroraAudioArray;delete globalThis.__auroraAudioAsync;
 const objects=new Map(),ids=new WeakMap(),secret={};
 const pack=x=>JSON.stringify(x,(_,v)=>typeof v==='number'&&!Number.isFinite(v)?{$number:String(v)}:v);
 function unwrap(s){const r=JSON.parse(s,(_,v)=>v&&typeof v==='object'&&'$number'in v?Number(v.$number):v);if(!r.ok){const e=new Error(r.message);e.name=r.name;throw e}return r.value}
 const invoke=(id,m,args=[],bytes)=>unwrap(host(id,m,pack(args),bytes));
 const request=(id,m,args=[],bytes)=>hostAsync(id,m,pack(args),bytes).then(unwrap);
 function id(o){const n=ids.get(o);if(n===undefined)throw new TypeError('Illegal audio invocation');return n}
 function save(o,n){ids.set(o,n);objects.set(n,o)}
 const read=(o,p)=>invoke(id(o),p),write=(o,p,v)=>invoke(id(o),p,[v]);
 function floatBytes(a){if(!(a instanceof Float32Array))throw new TypeError('Expected Float32Array');if(a.byteLength>32*1024*1024)throw RangeError('Audio transfer limit');return new Float32Array(a).buffer}
 class AudioEvents{
   constructor(){Object.defineProperty(this,'_events',{value:new Map()})}
   addEventListener(t,f,o){if(f==null)return;t=String(t);let a=this._events.get(t);if(!a)this._events.set(t,a=[]);if(!a.some(x=>x.f===f))a.push({f,once:!!(o&&o.once)})}
   removeEventListener(t,f){const a=this._events.get(String(t));if(a){const i=a.findIndex(x=>x.f===f);if(i>=0)a.splice(i,1)}}
   dispatchEvent(e){e.target=this;e.currentTarget=this;e.eventPhase=2;for(const x of(this._events.get(e.type)||[]).slice()){if(x.once)this.removeEventListener(e.type,x.f);try{if(typeof x.f==='function')x.f.call(this,e);else x.f.handleEvent?.(e)}catch(err){console.error(err)}if(e.__auroraImmediateStopped)break}if(!e.__auroraImmediateStopped&&typeof this['on'+e.type]==='function')try{this['on'+e.type](e)}catch(err){console.error(err)}e.currentTarget=null;e.eventPhase=0;return!e.defaultPrevented}
 }
 class AudioBuffer{
   constructor(options,n){save(this,options===secret?n:invoke(0,'createBuffer',[options||{}]));Object.defineProperty(this,'_channels',{value:new Map()})}
   get length(){return read(this,'length')}get duration(){return read(this,'duration')}get sampleRate(){return read(this,'sampleRate')}get numberOfChannels(){return read(this,'numberOfChannels')}
   getChannelData(channel){channel=Number(channel)>>>0;if(!this._channels.has(channel))this._channels.set(channel,new Float32Array(hostArray(id(this),'getChannelData',pack([channel]))));return this._channels.get(channel)}
   copyFromChannel(destination,channel,start=0){if(!(destination instanceof Float32Array))throw TypeError('Expected Float32Array');const a=this.getChannelData(channel);start=Number(start)>>>0;if(start>=a.length&&a.length){const e=new Error('Channel index');e.name='IndexSizeError';throw e}destination.set(a.subarray(start,start+destination.length))}
   copyToChannel(source,channel,start=0){if(!(source instanceof Float32Array))throw TypeError('Expected Float32Array');channel=Number(channel)>>>0;start=Number(start)>>>0;invoke(id(this),'copyToChannel',[channel,start],floatBytes(source));const a=this._channels.get(channel);if(a&&start<a.length)a.set(source.subarray(0,a.length-start),start)}
   _sync(){for(const [ch,a]of this._channels)invoke(id(this),'copyToChannel',[ch,0],floatBytes(a))}
 }
 const wrapBuffer=n=>n===null?null:objects.get(n)||new AudioBuffer(secret,n);
 class AudioParam{
   constructor(token,n){if(token!==secret)throw TypeError('Illegal constructor');save(this,n)}
   get value(){return read(this,'value')}set value(v){write(this,'setValue',Number(v))}
   get defaultValue(){return read(this,'defaultValue')}get minValue(){return read(this,'minValue')}get maxValue(){return read(this,'maxValue')}
   get automationRate(){return read(this,'automationRate')}set automationRate(v){write(this,'setAutomationRate',String(v))}
   setValueAtTime(v,t){invoke(id(this),'setValueAtTime',[Number(v),Number(t)]);return this}
   linearRampToValueAtTime(v,t){invoke(id(this),'linearRampToValueAtTime',[Number(v),Number(t)]);return this}
   exponentialRampToValueAtTime(v,t){invoke(id(this),'exponentialRampToValueAtTime',[Number(v),Number(t)]);return this}
   setTargetAtTime(v,t,c){invoke(id(this),'setTargetAtTime',[Number(v),Number(t),Number(c)]);return this}
   cancelScheduledValues(t){invoke(id(this),'cancelScheduledValues',[Number(t)]);return this}
   cancelAndHoldAtTime(t){invoke(id(this),'cancelAndHoldAtTime',[Number(t)]);return this}
   setValueCurveAtTime(a,t,d){invoke(id(this),'setValueCurveAtTime',[Number(t),Number(d)],floatBytes(a));return this}
 }
 const param=n=>objects.get(n)||new AudioParam(secret,n);
 class AudioNode extends AudioEvents{
   constructor(token,n){super();if(token!==secret)throw TypeError('Illegal constructor');save(this,n)}
   get context(){return objects.get(read(this,'context'))}
   connect(dst,output=0,input=0){invoke(id(this),'connect',[id(dst),Number(output),Number(input)]);return dst instanceof AudioParam?undefined:dst}
   disconnect(...a){if(!a.length)invoke(id(this),'disconnect',['all']);else if(typeof a[0]==='number')invoke(id(this),'disconnect',['output',a[0]]);else invoke(id(this),'disconnect',['destination',id(a[0]),...a.slice(1).map(Number)])}
   get numberOfInputs(){return read(this,'numberOfInputs')}get numberOfOutputs(){return read(this,'numberOfOutputs')}
   get channelCount(){return read(this,'channelCount')}set channelCount(v){write(this,'set:channelCount',Number(v))}
   get channelCountMode(){return read(this,'channelCountMode')}set channelCountMode(v){write(this,'set:channelCountMode',String(v))}
   get channelInterpretation(){return read(this,'channelInterpretation')}set channelInterpretation(v){write(this,'set:channelInterpretation',String(v))}
 }
 class AudioDestinationNode extends AudioNode{get maxChannelCount(){return read(this,'maxChannelCount')}}
 class GainNode extends AudioNode{get gain(){return param(read(this,'gain'))}}
 class AudioScheduledSourceNode extends AudioNode{start(when=0){invoke(id(this),'start',[Number(when)])}stop(when=0){invoke(id(this),'stop',[Number(when)])}}
 class OscillatorNode extends AudioScheduledSourceNode{
   get frequency(){return param(read(this,'frequency'))}get detune(){return param(read(this,'detune'))}
   get type(){return read(this,'type')}set type(v){write(this,'set:type',String(v))}
 }
 class AudioBufferSourceNode extends AudioScheduledSourceNode{
   get buffer(){return wrapBuffer(read(this,'buffer'))}set buffer(v){if(v!==null&&!(v instanceof AudioBuffer))throw TypeError('Expected AudioBuffer');if(v)v._sync();write(this,'setBuffer',v===null?null:id(v))}
   get playbackRate(){return param(read(this,'playbackRate'))}get detune(){return param(read(this,'detune'))}
   get loop(){return read(this,'loop')}set loop(v){write(this,'set:loop',Boolean(v))}
   get loopStart(){return read(this,'loopStart')}set loopStart(v){write(this,'set:loopStart',Number(v))}
   get loopEnd(){return read(this,'loopEnd')}set loopEnd(v){write(this,'set:loopEnd',Number(v))}
   start(...args){this.buffer?._sync();invoke(id(this),'start',args.map(Number))}
 }
 class AnalyserNode extends AudioNode{
   get frequencyBinCount(){return read(this,'frequencyBinCount')}
   _fill(a,m,kind){if(!(a instanceof kind))throw TypeError('Wrong analyser array');a.set(new kind(hostArray(id(this),m,pack([Math.min(a.length,32768)]))))}
   getFloatFrequencyData(a){this._fill(a,'getFloatFrequencyData',Float32Array)}
   getByteFrequencyData(a){this._fill(a,'getByteFrequencyData',Uint8Array)}
   getFloatTimeDomainData(a){this._fill(a,'getFloatTimeDomainData',Float32Array)}
   getByteTimeDomainData(a){this._fill(a,'getByteTimeDomainData',Uint8Array)}
 }
 for(const name of ['fftSize','minDecibels','maxDecibels','smoothingTimeConstant'])Object.defineProperty(AnalyserNode.prototype,name,{get(){return read(this,name)},set(v){write(this,'set:'+name,Number(v))}});
 const classes={AudioDestinationNode,GainNode,OscillatorNode,AudioBufferSourceNode,AnalyserNode};
 const node=n=>objects.get(n)||new classes[invoke(n,'nodeType')](secret,n);
 class BaseAudioContext extends AudioEvents{
   constructor(token,n){super();if(token!==secret)throw TypeError('Illegal constructor');save(this,n)}
   get currentTime(){return read(this,'currentTime')}get sampleRate(){return read(this,'sampleRate')}get state(){return read(this,'state')}get destination(){return node(read(this,'destination'))}
   createGain(){return node(read(this,'createGain'))}createOscillator(){return node(read(this,'createOscillator'))}createBufferSource(){return node(read(this,'createBufferSource'))}createAnalyser(){return node(read(this,'createAnalyser'))}
   createBuffer(numberOfChannels,length,sampleRate){return new AudioBuffer({numberOfChannels,length,sampleRate})}
   decodeAudioData(bytes,success,error){if(!(bytes instanceof ArrayBuffer))return Promise.reject(TypeError('Expected ArrayBuffer'));if(bytes.byteLength>8*1024*1024)return Promise.reject(RangeError('Audio decode limit'));const p=request(id(this),'decodeAudioData',[],bytes).then(wrapBuffer);if(success||error)p.then(success,error);return p}
 }
 class AudioContext extends BaseAudioContext{
   constructor(options={}){super(secret,invoke(0,'createContext',[false,options]))}
   resume(){return request(id(this),'resume')}suspend(){return request(id(this),'suspend')}close(){return request(id(this),'close')}
   get baseLatency(){return read(this,'baseLatency')}get outputLatency(){return read(this,'outputLatency')}
 }
 class OfflineAudioContext extends BaseAudioContext{
   constructor(channels,length,sampleRate){super(secret,invoke(0,'createContext',[true,typeof channels==='object'?channels:{numberOfChannels:channels,length,sampleRate}]))}
   get length(){return read(this,'length')}
   startRendering(){return request(id(this),'startRendering').then(n=>{const b=wrapBuffer(n);const e=new Event('complete');e.renderedBuffer=b;this.dispatchEvent(e);return b})}
 }
 Object.assign(globalThis,{AudioContext,OfflineAudioContext,BaseAudioContext,AudioBuffer,AudioNode,AudioParam,AudioDestinationNode,AudioScheduledSourceNode,GainNode,OscillatorNode,AudioBufferSourceNode,AnalyserNode});
 return function(n,t){if(t==='reset'){objects.clear();return}const o=objects.get(n);if(o)o.dispatchEvent(new Event(t))};
})()`;
