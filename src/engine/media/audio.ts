import {decodePcmWave,resamplePcm,PcmWaveError,type PcmAudio} from './pcm-wave';
// A document-owned, bounded Web Audio backend. Processing and PCM samples
// come from the native audio graph; the guest owns API objects and identity.
type Kind='context'|'buffer'|'node'|'param';
type RecordEntry={kind:Kind;value:BaseAudioContext|AudioBuffer|AudioNode|AudioParam;context?:number;type?:string;cleanup:(()=>void)[]};
const SAMPLE_LIMIT=8*1024*1024, OFFLINE_LIMIT=4*1024*1024;
const NODE_LIMIT=128, CONTEXT_LIMIT=4;
function invalid(message:string):never{throw new DOMException(message,'InvalidStateError')}
function quota(message:string):never{throw new DOMException(message,'QuotaExceededError')}
function integer(v:unknown,min:number,max:number){const n=Number(v);if(!Number.isInteger(n)||n<min||n>max)throw new RangeError('Audio numeric limit');return n}
const nodeTypes:Record<string,string>={createGain:'GainNode',createOscillator:'OscillatorNode',createBufferSource:'AudioBufferSourceNode',createAnalyser:'AnalyserNode'};
const nodeRead=new Set(['numberOfInputs','numberOfOutputs','channelCount','channelCountMode','channelInterpretation','type','loop','loopStart','loopEnd','fftSize','frequencyBinCount','minDecibels','maxDecibels','smoothingTimeConstant','maxChannelCount']);
const nodeWrite=new Set(['channelCount','channelCountMode','channelInterpretation','type','loop','loopStart','loopEnd','fftSize','minDecibels','maxDecibels','smoothingTimeConstant']);
const paramMethods=new Set(['setValueAtTime','linearRampToValueAtTime','exponentialRampToValueAtTime','setTargetAtTime','cancelScheduledValues','cancelAndHoldAtTime']);
export class AudioRegistry {
  private entries=new Map<number,RecordEntry>();
  private identity=new WeakMap<object,number>();
  private sequence=0; private generation=0;private reserved=0;private samples=0;
  private sink:((id:number,event:string)=>void)|null=null;
  private readonly subscribers=new Set<(id:number,event:string)=>void>();
  subscribe(listener:(id:number,event:string)=>void){this.subscribers.add(listener);return ()=>this.subscribers.delete(listener);}
  private notify(id:number,event:string){
    this.sink?.(id,event);
    for(const listener of [...this.subscribers])if(this.subscribers.has(listener))listener(id,event);
  }
  private portableWavDecodes=0;private platformDecodes=0;
  get decodeStats(){return {portableWav:this.portableWavDecodes,platform:this.platformDecodes};}
  get available(){return typeof AudioContext!=='undefined'&&typeof OfflineAudioContext!=='undefined'}
  get stats(){const list=[...this.entries.values()];return {contexts:list.filter(r=>r.kind==='context').length,nodes:list.filter(r=>r.kind==='node').length,buffers:list.filter(r=>r.kind==='buffer').length,params:list.filter(r=>r.kind==='param').length,samples:this.samples,reserved:this.reserved}}
  setSink(s:((id:number,event:string)=>void)|null){this.sink=s}
  private register(kind:Kind,value:RecordEntry['value'],context?:number,type?:string){
    const old=this.identity.get(value);if(old!==undefined&&this.entries.has(old))return old;
    const id=++this.sequence,rec:RecordEntry={kind,value,context,type,cleanup:[]};this.entries.set(id,rec);this.identity.set(value,id);
    const event=kind==='context'?'statechange':kind==='node'&&(type==='OscillatorNode'||type==='AudioBufferSourceNode')?'ended':null;
    if(event){const target=value as EventTarget;const fn=()=>{if(this.entries.has(id))this.notify(id,event)};target.addEventListener(event,fn);rec.cleanup.push(()=>target.removeEventListener(event,fn))}
    return id;
  }
  private buffer(value:AudioBuffer,reserved=0){
    const old=this.identity.get(value);if(old!==undefined&&this.entries.has(old))return old;
    const count=value.length*value.numberOfChannels;
    if(this.samples+this.reserved-reserved+count>SAMPLE_LIMIT)quota('AudioBuffer sample budget');
    this.samples+=count;return this.register('buffer',value);
  }
  private createContext(offline:boolean,options:any){
    if(!this.available)invalid('Web Audio unavailable');
    if(this.stats.contexts>=CONTEXT_LIMIT)quota('AudioContext limit');
    let c:BaseAudioContext, reserve=0;
    if(offline){
      const channels=integer(options.numberOfChannels??1,1,8),length=integer(options.length,1,OFFLINE_LIMIT),sampleRate=integer(options.sampleRate,8000,192000);
      reserve=channels*length;
      if(reserve>OFFLINE_LIMIT||this.samples+this.reserved+reserve>SAMPLE_LIMIT)quota('OfflineAudioContext sample budget');
      c=new OfflineAudioContext(channels,length,sampleRate);this.reserved+=reserve;
    }else{
      const opts:AudioContextOptions={};
      if(options.sampleRate!==undefined)opts.sampleRate=integer(options.sampleRate,8000,192000);
      if(options.latencyHint!==undefined)opts.latencyHint=options.latencyHint;
      c=new AudioContext(opts);
    }
    const id=this.register('context',c,undefined,offline?'OfflineAudioContext':'AudioContext');
    // Reserve native offline output allocation until rendered or navigation.
    (this.entries.get(id) as any).reserve=reserve;return id;
  }
  private createBuffer(options:any){
    const numberOfChannels=integer(options.numberOfChannels??1,1,8),length=integer(options.length,1,OFFLINE_LIMIT),sampleRate=integer(options.sampleRate,8000,192000);
    if(this.samples+this.reserved+numberOfChannels*length>SAMPLE_LIMIT)quota('AudioBuffer sample budget');
    return this.buffer(new AudioBuffer({numberOfChannels,length,sampleRate}));
  }
  invoke(id:number,method:string,args:any[],bytes?:Uint8Array<ArrayBuffer>):unknown{
    if(method==='createContext')return this.createContext(Boolean(args[0]),args[1]||{});
    if(method==='createBuffer')return this.createBuffer(args[0]||{});
    const rec=this.entries.get(id);if(!rec)invalid('Unknown or disposed audio object');
    if(rec.kind==='context'){
      const c=rec.value as BaseAudioContext;
      if(method==='destination'){
        const old=this.identity.get(c.destination);if(old!==undefined&&this.entries.has(old))return old;
        if(this.stats.nodes>=NODE_LIMIT)quota('AudioNode limit');
        return this.register('node',c.destination,id,'AudioDestinationNode');
      }
      if(['currentTime','sampleRate','state','length','baseLatency','outputLatency'].includes(method))return (c as any)[method];
      if(Object.hasOwn(nodeTypes,method)){
        if(this.stats.nodes>=NODE_LIMIT)quota('AudioNode limit');
        return this.register('node',(c as any)[method](),id,nodeTypes[method]);
      }
      if(method==='contextType')return rec.type;
    }
    if(rec.kind==='buffer'){
      const b=rec.value as AudioBuffer;
      if(['length','duration','sampleRate','numberOfChannels'].includes(method))return (b as any)[method];
      if(method==='copyToChannel'){
        if(!bytes||bytes.byteLength%4)throw new TypeError('Expected Float32Array');
        b.copyToChannel(new Float32Array(bytes.buffer),Number(args[0]),Number(args[1]??0));return;
      }
    }
    if(rec.kind==='param'){
      const p=rec.value as AudioParam;
      if(['value','defaultValue','minValue','maxValue','automationRate'].includes(method))return (p as any)[method];
      if(method==='setValue'){p.value=Number(args[0]);return}
      if(method==='setAutomationRate'){p.automationRate=args[0];return}
      if(paramMethods.has(method)){(p as any)[method](...args.map(Number));return}
      if(method==='setValueCurveAtTime'){
        if(!bytes||bytes.byteLength%4)throw new TypeError('Expected Float32Array');
        p.setValueCurveAtTime(new Float32Array(bytes.buffer),Number(args[0]),Number(args[1]));return;
      }
    }
    if(rec.kind==='node'){
      const n=rec.value as AudioNode;
      if(method==='context')return rec.context;
      if(method==='nodeType')return rec.type;
      if(method==='connect'){
        const dst=this.entries.get(Number(args[0]));
        if(!dst||!['node','param'].includes(dst.kind))throw new TypeError('Invalid audio destination');
        if(dst.kind==='param')(n as any).connect(dst.value,Number(args[1]??0));
        else(n as any).connect(dst.value,Number(args[1]??0),Number(args[2]??0));
        return;
      }
      if(method==='disconnect'){
        if(args[0]==='all')n.disconnect();
        else if(args[0]==='output')n.disconnect(Number(args[1]));
        else if(args[0]==='destination'){
          const dst=this.entries.get(Number(args[1]));if(!dst||!['node','param'].includes(dst.kind))throw new TypeError('Invalid audio destination');
          (n as any).disconnect(dst.value,...args.slice(2).map(Number));
        }else throw new TypeError('Invalid disconnect overload');
        return;
      }
      if(nodeRead.has(method)&&method in n)return (n as any)[method];
      if(method.startsWith('set:')&&nodeWrite.has(method.slice(4))&&method.slice(4) in n){(n as any)[method.slice(4)]=args[0];return}
      if(['gain','frequency','detune','playbackRate'].includes(method)&&method in n)return this.register('param',(n as any)[method],rec.context);
      if(method==='buffer'&&rec.type==='AudioBufferSourceNode'){const b=(n as AudioBufferSourceNode).buffer;return b?this.buffer(b):null}
      if(method==='setBuffer'&&rec.type==='AudioBufferSourceNode'){
        const b=args[0]===null?null:this.entries.get(Number(args[0]));
        if(args[0]!==null&&b?.kind!=='buffer')throw new TypeError('Expected AudioBuffer');
        (n as AudioBufferSourceNode).buffer=b?b.value as AudioBuffer:null;return;
      }
      if((method==='start'||method==='stop')&&(rec.type==='OscillatorNode'||rec.type==='AudioBufferSourceNode')){(n as any)[method](...args.map(Number));return}
    }
    invalid('Unsupported audio operation '+method);
  }
  array(id:number,method:string,args:any[]):Uint8Array<ArrayBuffer>{
    const rec=this.entries.get(id);if(!rec)invalid('Disposed audio object');
    if(rec.kind==='buffer'&&method==='getChannelData'){
      const data=(rec.value as AudioBuffer).getChannelData(Number(args[0]));
      return new Uint8Array(new Float32Array(data).buffer);
    }
    if(rec.kind==='node'&&rec.type==='AnalyserNode'){
      const a=rec.value as AnalyserNode;
      if(!['getByteFrequencyData','getFloatFrequencyData','getByteTimeDomainData','getFloatTimeDomainData'].includes(method))invalid('Unsupported analyser operation');
      const max=method.includes('Frequency')?a.frequencyBinCount:a.fftSize;
      const length=Math.min(integer(args[0],0,32768),max);
      const data=method.includes('Float')?new Float32Array(length):new Uint8Array(length);
      (a as any)[method](data);
      return new Uint8Array(data.buffer);
    }
    invalid('Unsupported audio array operation');
  }
  async asyncInvoke(id:number,method:string,args:any[],bytes?:Uint8Array<ArrayBuffer>):Promise<unknown>{
    const rec=this.entries.get(id),generation=this.generation;
    if(!rec||rec.kind!=='context')invalid('Disposed audio context');
    const c=rec.value as BaseAudioContext;
    let result:unknown;
    if(method==='startRendering'&&rec.type==='OfflineAudioContext'){
      const buffer=await(c as OfflineAudioContext).startRendering();
      if(generation!==this.generation)throw new DOMException('Document navigated','AbortError');
      const reserve=(rec as any).reserve||0;
      result=this.buffer(buffer,reserve);this.reserved-=reserve;(rec as any).reserve=0;
    }else if(method==='decodeAudioData'){
      if(!bytes)throw new TypeError('Expected ArrayBuffer');
      if(bytes.byteLength>8*1024*1024)quota('Audio decode byte limit');
      // Bounded, host-independent PCM decoding and sample-rate conversion.
      // The platform AudioBuffer remains a storage/output adapter; unsupported
      // encodings and inputs beyond the portable profile retain the existing
      // native compatibility decoder. A malformed admitted WAV is not retried.
      let pcm:PcmAudio|null=null;
      try {
        pcm=decodePcmWave(bytes);
        if(pcm){
          const targetFrames=Math.ceil(pcm.frames*c.sampleRate/pcm.sampleRate);
          if(this.samples+this.reserved+targetFrames*pcm.channels.length>SAMPLE_LIMIT)quota('AudioBuffer sample budget');
          pcm=resamplePcm(pcm,c.sampleRate);
        }
      }catch(error){
        if(error instanceof PcmWaveError&&error.code==='quota')pcm=null;
        else if(error instanceof PcmWaveError)throw new DOMException(error.message,'EncodingError');
        else throw error;
      }
      let buffer:AudioBuffer;
      if(pcm){
        buffer=new AudioBuffer({numberOfChannels:pcm.channels.length,length:pcm.frames,sampleRate:pcm.sampleRate});
        for(let channel=0;channel<pcm.channels.length;channel++)buffer.copyToChannel(pcm.channels[channel] as Float32Array<ArrayBuffer>,channel);
        if(generation!==this.generation)throw new DOMException('Document navigated','AbortError');
        result=this.buffer(buffer);this.portableWavDecodes++;
      }else{
        buffer=await c.decodeAudioData(bytes.buffer);
        if(generation!==this.generation)throw new DOMException('Document navigated','AbortError');
        result=this.buffer(buffer);this.platformDecodes++;
      }
    }else if(['resume','suspend','close'].includes(method)&&rec.type==='AudioContext')await(c as any)[method]();
    else invalid('Unsupported audio context operation');
    if(generation!==this.generation)throw new DOMException('Document navigated','AbortError');
    return result;
  }
  clear(){
    this.generation++;
    for(const rec of this.entries.values())for(const fn of rec.cleanup)fn();
    for(const rec of this.entries.values())if(rec.kind==='node'){
      const node=rec.value as AudioNode;
      if(rec.type==='OscillatorNode'||rec.type==='AudioBufferSourceNode'){try{(node as AudioScheduledSourceNode).stop()}catch{}}
      try{node.disconnect()}catch{}
    }
    for(const rec of this.entries.values())if(rec.kind==='context'&&rec.type==='AudioContext'){
      const c=rec.value as AudioContext;if(c.state!=='closed')void c.close().catch(()=>{});
    }
    this.entries.clear();this.identity=new WeakMap();this.samples=0;this.reserved=0;this.portableWavDecodes=0;this.platformDecodes=0;this.notify(0,'reset');
  }
}
