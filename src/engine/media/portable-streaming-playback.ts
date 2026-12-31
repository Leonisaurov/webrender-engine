/** Forward-only bounded incremental fMP4 streaming prototype. Production
 * MediaSource path unchanged. Each independently random-access video fragment
 * has its own AVC configuration; AAC stays in one decoder epoch through end.
 * AudioContext clock and integer audio sample indices drive scheduling/frame
 * selection. Buffering holds the sample clock at the last admitted A/V edge.
 */
import {FragmentedMediaTimeline} from './fragmented-media-timeline.ts';
import {mediaTimeUs,planAvcDecode} from './fragmented-avc-decode.ts';
import {planAacDecode,type AacDecodePlan} from './fragmented-aac-decode.ts';
import type {DecodedAudioData} from './webcodecs-aac-adapter.ts';
import {decodeAvcBatches} from './webcodecs-avc-adapter.ts';
import {abortable,delay} from './webcodecs-decode-window.ts';
type AudioConfig={codec:string;description:Uint8Array;sampleRate:number;numberOfChannels:number};
type Decoder={state:string;decodeQueueSize:number;configure(config:AudioConfig):void;decode(chunk:unknown):void;flush():Promise<void>;close():void};
type DecoderConstructor={new(init:{output:(data:DecodedAudioData)=>void;error:(error:DOMException)=>void}):Decoder;isConfigSupported(config:AudioConfig):Promise<{supported?:boolean}>};
type ChunkConstructor={new(init:{type:'key';timestamp:number;duration:number;data:Uint8Array}):unknown};
type PCM={start:number;end:number;channels:Float32Array[]};
type Frame={frame:VideoFrame;generation:number;timestamp:number;pixels:number};
type State='paused'|'playing'|'waiting'|'ended'|'failed'|'disposed';
export type StreamingDiagnostics={audio?:(start:number,channels:readonly Float32Array[])=>void;video?:(frame:VideoFrame,generation:number)=>void};
export type StreamingStart=Readonly<{audioTick:number;videoUs:number;targetTick:number}>;
const MAX_ENCODED_BYTES=4*1024*1024,MAX_PACKETS=512,MAX_FRAMES=120,MAX_PIXELS=8_000_000;
const eq=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const assert=(ok:unknown,message:string)=>{if(!ok)throw new RangeError('Portable streaming: '+message);};
export class PortableStreamingPlayback{
 private readonly ctx:CanvasRenderingContext2D;
 private readonly controller=new AbortController();
 private audio?:AudioContext;private analyser?:AnalyserNode;private decoder?:Decoder;
 private config?:AudioConfig;private chunks?:ChunkConstructor;
 private pcm:PCM[]=[];private frames:Frame[]=[];private sources=new Map<AudioBufferSourceNode,number>();
 private state:State='paused';private wanted=false;private busy=false;private final=false;
 private rate=0;private generation=0;private nextAudioTick=0;private decodedTicks=0;
 private readonly audioOriginTick:number;
 private videoEndUs=0;private available=0;private position=0;private scheduled=0;
 private anchorTick=0;private anchorTime=0;private animation:number|null=null;
 private failure:unknown;private lastFrame:{timestampUs:number;generation:number;width:number;height:number;clockUs:number}|null=null;
 private highFrames=0;private highPixels=0;private highPcmTicks=0;private evictedFrames=0;private evictedPcmTicks=0;
 private encodedPeak=0;private decoderEpochs=0;private peakQueue=0;
 private totalAudioPackets=0;private totalVideoFrames=0;private totalScheduledTicks=0;private waits=0;private resumes=0;
 private lastDecoderDelta=0;private presented=0;private maxFrameAgeUs=0;
 constructor(canvas:HTMLCanvasElement,private readonly diagnostics:StreamingDiagnostics={},start:StreamingStart={audioTick:0,videoUs:0,targetTick:0}){
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas 2D unavailable');this.ctx=ctx;
  assert(Number.isSafeInteger(start.audioTick)&&start.audioTick>=0&&Number.isSafeInteger(start.videoUs)&&start.videoUs>=0&&Number.isSafeInteger(start.targetTick)&&start.targetTick>=start.audioTick,'invalid stream seek origin');
  this.audioOriginTick=start.audioTick;this.nextAudioTick=start.audioTick;this.decodedTicks=start.audioTick;this.videoEndUs=start.videoUs;this.position=start.targetTick;this.available=start.audioTick;
 }
 private check(){this.controller.signal.throwIfAborted();if(this.failure!==undefined)throw this.failure;}
 private alive(){if(this.state==='failed'||this.state==='disposed'||this.state==='ended')throw new Error('Streaming playback '+this.state);}
 private fail(error:unknown){if(this.state==='disposed')return;this.failure=error;this.state='failed';this.wanted=false;this.controller.abort(error);this.release();}
 private async initialize(plan:AacDecodePlan,signal:AbortSignal){
  const {AudioDecoder,EncodedAudioChunk}=globalThis as unknown as {AudioDecoder?:DecoderConstructor;EncodedAudioChunk?:ChunkConstructor};
  if(!AudioDecoder||!EncodedAudioChunk)throw Error('WebCodecs AAC unavailable');
  const cfg={codec:plan.codec,description:new Uint8Array(plan.description),sampleRate:plan.sampleRate,numberOfChannels:plan.numberOfChannels};
  if(!(await abortable(AudioDecoder.isConfigSupported(cfg),signal)).supported)throw Error('AAC stream configuration unsupported');
  signal.throwIfAborted();this.rate=cfg.sampleRate;this.config=cfg;this.chunks=EncodedAudioChunk;
  this.audio=new AudioContext({sampleRate:this.rate});this.analyser=this.audio.createAnalyser();this.analyser.fftSize=2048;this.analyser.connect(this.audio.destination);
  this.decoder=new AudioDecoder({output:data=>{
   try{
    if(this.controller.signal.aborted||this.failure!==undefined)return;
    assert(data.sampleRate===this.rate&&data.numberOfChannels===cfg.numberOfChannels&&data.numberOfFrames>0&&data.numberOfFrames<=4096,'invalid AAC output');
    const start=this.decodedTicks,end=start+data.numberOfFrames;
    assert(end<=this.audioOriginTick+this.totalAudioPackets*1024,'unexpected decoded audio output');
    const delta=Math.abs(data.timestamp-mediaTimeUs(start,this.rate));assert(delta<=1,'AAC clock mismatch');this.lastDecoderDelta=Math.max(this.lastDecoderDelta,delta);
    const channels:Float32Array[]=[];for(let c=0;c<cfg.numberOfChannels;c++){const samples=new Float32Array(data.numberOfFrames);data.copyTo(samples,{planeIndex:c,format:'f32-planar'});channels.push(samples);}
    assert(this.retainedPcm()+data.numberOfFrames<=this.rate*4,'PCM storage budget');
    this.diagnostics.audio?.(start,channels);this.pcm.push({start,end,channels});this.decodedTicks=end;this.highPcmTicks=Math.max(this.highPcmTicks,this.retainedPcm());
   }catch(error){this.failure=error;}finally{data.close();}
  },error:error=>{this.failure=error;}});
  this.decoder.configure(cfg);this.decoderEpochs++;
 }
 private retainedPcm(){return this.pcm.reduce((n,p)=>n+p.end-p.start,0);}
 private updatePosition(){
  if(this.state==='playing'&&this.audio){
   const target=this.anchorTick+Math.max(0,Math.floor((this.audio.currentTime-this.anchorTime)*this.rate));
   this.position=Math.min(this.scheduled,Math.max(this.position,target));
  }
 }
 private evict(){
  while(this.frames.length>1&&this.frames[1].timestamp<=mediaTimeUs(this.position,this.rate)){const f=this.frames.shift()!;f.frame.close();this.evictedFrames++;}
  while(this.pcm.length&&this.pcm[0].end<=this.position){const p=this.pcm.shift()!;this.evictedPcmTicks+=p.end-p.start;}
 }
 private render(){
  if(!this.rate||this.available<this.position)return;const clockUs=mediaTimeUs(this.position,this.rate);
  let frame:Frame|undefined;for(const f of this.frames){if(f.timestamp>clockUs)break;frame=f;}
  if(frame&&frame.timestamp!==this.lastFrame?.timestampUs){
   const v=frame.frame;this.ctx.drawImage(v,0,0,this.ctx.canvas.width,this.ctx.canvas.height);
   this.lastFrame={timestampUs:frame.timestamp,width:v.displayWidth,height:v.displayHeight,generation:frame.generation,clockUs};this.presented++;
   if(this.state==='playing')this.maxFrameAgeUs=Math.max(this.maxFrameAgeUs,clockUs-frame.timestamp);
  }
 }
 private cancelAnimation(){if(this.animation!==null){cancelAnimationFrame(this.animation);this.animation=null;}}
 private stopSources(){for(const s of this.sources.keys()){s.onended=null;try{s.stop();}catch{}s.disconnect();}this.sources.clear();}
 private release(){this.cancelAnimation();this.stopSources();for(const f of this.frames)f.frame.close();this.frames=[];this.pcm=[];if(this.decoder&&this.decoder.state!=='closed')this.decoder.close();this.analyser?.disconnect();}
 private tick(){
  if(this.state!=='playing')return;this.updatePosition();this.render();this.evict();
  if(this.position>=this.available){
   this.stopSources();this.cancelAnimation();
   if(this.final){this.state='ended';this.wanted=false;for(const f of this.frames)f.frame.close();this.frames=[];this.pcm=[];}
   else{this.state='waiting';this.waits++;}
  }
 }
 private animate(){
  if(this.animation!==null||this.state!=='playing')return;
  this.animation=requestAnimationFrame(()=>{this.animation=null;try{this.tick();this.animate();}catch(e){this.fail(e);}});
 }
 /** Schedule only admitted common A/V samples. One origin per continuous run;
  * if network underruns, resume starts a new wall-clock origin at same tick.
  */
 private schedule(){
  if(!this.audio||!this.analyser||this.state!=='playing')return;
  let start=this.scheduled;
  if(start>=this.available)return;
  const count=this.available-start,buffer=this.audio.createBuffer(this.config!.numberOfChannels,count,this.rate);
  for(const block of this.pcm){
   const lo=Math.max(start,block.start),hi=Math.min(this.available,block.end);if(hi<=lo)continue;
   for(let c=0;c<block.channels.length;c++)buffer.getChannelData(c).set(block.channels[c].subarray(lo-block.start,hi-block.start),lo-start);
  }
  // Guard against absent PCM rather than scheduling silent holes.
  let covered=start;for(const block of this.pcm){if(block.end<=covered)continue;if(block.start>covered)break;covered=Math.max(covered,block.end);if(covered>=this.available)break;}
  assert(covered>=this.available,'PCM gap in schedule');
  const when=this.anchorTime+(start-this.anchorTick)/this.rate;
  // If append missed the scheduled edge, the previous audio has already
  // stopped. Re-anchor without skipping source ticks.
  if(when<this.audio.currentTime){this.updatePosition();this.stopSources();this.anchorTick=this.position;this.anchorTime=this.audio.currentTime+.04;this.scheduled=this.position;return this.schedule();}
  const s=this.audio.createBufferSource();s.buffer=buffer;s.connect(this.analyser);
  s.onended=()=>{this.sources.delete(s);s.disconnect();};
  try{s.start(when);this.sources.set(s,this.available);}catch(e){s.disconnect();throw e;}
  this.scheduled=this.available;this.totalScheduledTicks+=count;
 }
 private start(){
  if(!this.wanted||!this.audio||this.audio.state!=='running'||this.available<=this.position)return;
  const waiting=this.state==='waiting';this.state='playing';if(waiting)this.resumes++;
  this.anchorTick=this.position;this.anchorTime=this.audio.currentTime+.04;this.scheduled=this.position;this.schedule();this.render();this.animate();
 }
 async play(){
  this.alive();if(!this.audio)throw Error('Append first fragment before play');this.wanted=true;await this.audio.resume();this.check();
  if(this.state!=='playing'&&this.wanted)this.start();
 }
 pause(){
  this.alive();this.wanted=false;this.updatePosition();this.stopSources();this.cancelAnimation();this.state='paused';this.render();this.evict();
 }
 /** Retained-window seek never changes the decoder epoch. Outside the
  * retained window the owner must reconstruct from a checked manifest.
  */
 canSeekRetained(tick:number){
  if(this.state==='playing')this.tick();
  if(!Number.isSafeInteger(tick)||!this.rate||this.busy||this.state==='failed'||this.state==='ended'||this.state==='disposed'||tick<0||tick>=this.available)return false;
  const first=this.frames[0],pcm=this.pcm[0];return !!first&&!!pcm&&tick>=pcm.start&&mediaTimeUs(tick,this.rate)>=first.timestamp;
 }
 seekRetained(tick:number){
  if(!this.canSeekRetained(tick))throw new RangeError('Seek outside retained A/V window');
  this.stopSources();this.cancelAnimation();this.position=tick;this.scheduled=tick;this.state='paused';this.render();this.evict();
  if(this.wanted)this.start();
  return this.status;
 }
 get status(){
  if(this.state==='playing')this.tick();
  return {state:this.state,positionUs:this.rate?mediaTimeUs(this.position,this.rate):0,availableUs:this.rate?mediaTimeUs(this.available,this.rate):0,positionTick:this.position,availableTick:this.available,frame:this.lastFrame,
   generations:this.generation,sampleRate:this.rate,audioOriginTick:this.audioOriginTick,videoEndUs:this.videoEndUs,decodedTicks:this.decodedTicks,validAudioTicks:this.nextAudioTick,decoderEpochs:this.decoderEpochs,totalAudioPackets:this.totalAudioPackets,totalVideoFrames:this.totalVideoFrames,totalScheduledTicks:this.totalScheduledTicks,
   waits:this.waits,resumes:this.resumes,framesHeld:this.frames.length,pcmTicksHeld:this.retainedPcm(),sources:this.sources.size,highFrames:this.highFrames,highPixels:this.highPixels,highPcmTicks:this.highPcmTicks,encodedPeak:this.encodedPeak,evictedFrames:this.evictedFrames,evictedPcmTicks:this.evictedPcmTicks,peakQueue:this.peakQueue,maxTimestampDeltaUs:this.lastDecoderDelta,presented:this.presented,maxFrameAgeUs:this.maxFrameAgeUs,audioState:this.audio?.state??'absent',decoderState:this.decoder?.state??'absent'};
 }
 audioRms(){if(!this.analyser)return 0;const data=new Float32Array(this.analyser.fftSize);this.analyser.getFloatTimeDomainData(data);return Math.sqrt(data.reduce((s,x)=>s+x*x,0)/data.length);}
 /** A single fragment is admitted and decoded at a time. Do not fetch another
  * until capacity is available; rejection for high water is retryable. A
  * codec failure after admission is terminal (cannot roll back AAC state).
  */
 async append(init:Uint8Array,bytes:Uint8Array,final=false){
  this.alive();if(this.busy||this.final)throw Error('Streaming append not allowed');this.updatePosition();this.evict();
  if(this.rate&&this.available-this.position>this.rate*.9)throw new RangeError('Streaming backpressure: play buffered data before append');
  assert(init.byteLength+bytes.byteLength<=MAX_ENCODED_BYTES,'encoded fragment budget');
  this.busy=true;const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(20000)]);
  const timeline=new FragmentedMediaTimeline(MAX_ENCODED_BYTES,MAX_PACKETS);const newFrames:Frame[]=[];
  try{
   timeline.setInit(init);timeline.append(bytes);
   this.encodedPeak=Math.max(this.encodedPeak,init.byteLength+bytes.byteLength+timeline.stats.bytes);
   const batches=planAvcDecode(timeline,1),audioPlan=planAacDecode(timeline,2);
   const samples=timeline.samples(2,0,512),validTicks=samples.reduce((n,s)=>n+s.duration,0);
   assert(audioPlan.startTick===this.nextAudioTick,'AAC discontinuity');
   assert(final||samples.every(s=>s.duration===1024),'partial AAC packet before end');
   const packetList=batches.flatMap(b=>b.packets);
   const videoStart=Math.min(...packetList.map(p=>p.timestamp)),videoEnd=Math.max(...packetList.map(p=>p.timestamp+p.duration));
   assert(videoStart===this.videoEndUs&&videoEnd>videoStart,'video discontinuity');
   assert(videoEnd-videoStart<=2_000_000,'fragment duration budget');
   if(!this.decoder)await this.initialize(audioPlan,signal);
   else assert(audioPlan.sampleRate===this.rate&&audioPlan.numberOfChannels===this.config!.numberOfChannels&&eq(audioPlan.description,this.config!.description),'AAC configuration change requires new stream');
   const generation=this.generation+1;
   await decodeAvcBatches(batches,(frame)=>{
    const pixels=frame.codedWidth*frame.codedHeight;
    assert(this.frames.length+newFrames.length<MAX_FRAMES&&this.frames.reduce((s,f)=>s+f.pixels,0)+newFrames.reduce((s,f)=>s+f.pixels,0)+pixels<=MAX_PIXELS,'frame storage budget');
    this.diagnostics.video?.(frame,generation);
    newFrames.push({frame:frame.clone(),generation,timestamp:frame.timestamp,pixels});
   },signal);
   newFrames.sort((a,b)=>a.timestamp-b.timestamp);
   assert(newFrames.length===packetList.length&&newFrames.every((f,i)=>i===0?f.timestamp===videoStart:f.timestamp>newFrames[i-1].timestamp),'incomplete or unordered video output');
   const decoder=this.decoder!,EncodedAudioChunk=this.chunks!;
   for(const packet of audioPlan.packets){
    this.check();signal.throwIfAborted();
    while(decoder.decodeQueueSize>=8){await delay(signal);this.check();}
    this.totalAudioPackets++;decoder.decode(new EncodedAudioChunk({type:'key',timestamp:packet.timestamp,duration:packet.duration,data:packet.data}));
    this.peakQueue=Math.max(this.peakQueue,decoder.decodeQueueSize);
   }
   if(final){await abortable(decoder.flush(),signal);this.check();decoder.close();}
   const target=this.audioOriginTick+this.totalAudioPackets*1024;
   // This bounded prototype requires all packets in an independent fragment
   // to produce output without flush. Delayed-output codecs fail explicitly.
   while(this.decodedTicks<target){await delay(signal);this.check();}
   assert(this.decodedTicks===target,'AAC output count mismatch');
   this.check();signal.throwIfAborted();this.tick();this.generation=generation;this.totalVideoFrames+=newFrames.length;
   this.frames.push(...newFrames);newFrames.length=0;this.highFrames=Math.max(this.highFrames,this.frames.length);
   this.highPixels=Math.max(this.highPixels,this.frames.reduce((n,f)=>n+f.pixels,0));
   this.videoEndUs=videoEnd;this.nextAudioTick+=validTicks;
   this.available=Math.min(this.nextAudioTick,Math.floor(videoEnd*this.rate/1e6));this.final=final;
   if(this.position>this.available&&final)throw new RangeError('Seek beyond final A/V edge');
   if(this.state==='playing')this.schedule();else if(this.wanted)this.start();else this.render();
   return this.status;
  }catch(e){for(const f of newFrames)f.frame.close();this.fail(e);throw e;}
  finally{timeline.clear();this.busy=false;}
 }
 async dispose(){
  if(this.state==='disposed')return;this.state='disposed';this.wanted=false;this.controller.abort();this.release();if(this.audio&&this.audio.state!=='closed')await this.audio.close();
 }
}
