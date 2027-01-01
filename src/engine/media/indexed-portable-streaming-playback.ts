/** Indexed seek pilot over the bounded forward-only fMP4 player.
 * Explicit contiguous segment index, independent AVC random access, one AAC
 * config per decode epoch. Evicted seeks reset/abort the old generation and
 * refetch one complete preceding fragment for AAC-LC decoder preroll. Cannot
 * infer unindexed timelines; seeks outside the declared common end fail.
 */
import {mediaTimeUs} from './fragmented-avc-decode.ts';
import {PortableStreamingPlayback,type StreamingDiagnostics} from './portable-streaming-playback.ts';
import {validatePortableStreamIndex,locatePortableSeek,type PortableStreamIndex} from './portable-stream-index.ts';
import {MAX_PORTABLE_RESOURCE as MAX_RESOURCE,validateByteRange,validateContentRange,type HttpByteRange} from './portable-media-byte-range.ts';
// Only retry explicit temporary gateway/server responses before any accepted body
// enters the demuxer. All requests are same-origin GET; redirects, rejected
// ranges, body failures, codec errors and server Retry-After are never retried.
const TEMPORARY_MEDIA_STATUS=new Set([502,503,504]);
function retryDelay(ms:number,signal:AbortSignal):Promise<void>{
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const finish=()=>{signal.removeEventListener('abort',abort);resolve();};
  const timer=setTimeout(finish,ms);
  const abort=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(signal.reason);};
  signal.addEventListener('abort',abort,{once:true});
 });
}
export async function fetchBoundedStreamResource(uri:string,signal:AbortSignal,range?:HttpByteRange):Promise<Uint8Array>{
 const url=new URL(uri,location.href);if(url.origin!==location.origin||!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('Cross-origin or non-HTTP stream resource');
 const requested=range?validateByteRange(range):undefined;
 let r:Response;
 for(let attempt=0;;attempt++){
  signal.throwIfAborted();
  try{r=await fetch(url,{signal,redirect:'error',credentials:'same-origin',...(requested?{headers:{Range:'bytes='+requested.start+'-'+requested.end}}:{})});}catch(e){signal.throwIfAborted();if(requested&&e instanceof TypeError)throw new Error('HTTP byte-range request failed before response',{cause:e});throw e;}
  signal.throwIfAborted();
  if(!TEMPORARY_MEDIA_STATUS.has(r.status)||r.headers.has('Retry-After')||attempt>=2)break;
  await r.body?.cancel().catch(()=>{});await retryDelay(250*2**attempt,signal);
 }
 if(!r.body||r.status!==(requested?206:200)){await r.body?.cancel().catch(()=>{});throw Error('Stream resource fetch failed: expected '+(requested?206:200)+', got '+r.status);}
 let expected:number|undefined;try{if(requested){const encoding=r.headers.get('Content-Encoding');if(encoding&&encoding!=='identity')throw new RangeError('Encoded range response refused');expected=validateContentRange(r.headers.get('Content-Range'),requested);}
 const len=r.headers.get('Content-Length');if(len!==null&&(!/^\d+$/.test(len)||Number(len)>MAX_RESOURCE||(expected!==undefined&&Number(len)!==expected)))throw new RangeError('Stream resource length mismatch or too large');}catch(e){await r.body.cancel().catch(()=>{});throw e;}
 const reader=r.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{
  for(;;){signal.throwIfAborted();const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESOURCE||(expected!==undefined&&size>expected))throw new RangeError('Stream resource too large');parts.push(value);}
 }catch(e){await reader.cancel(e).catch(()=>{});signal.throwIfAborted();if(requested&&e instanceof TypeError)throw new Error('HTTP byte-range body read failed',{cause:e});throw e;}finally{reader.releaseLock();}
 if(expected!==undefined&&size!==expected)throw new RangeError('Truncated stream byte range');
 const out=new Uint8Array(size);let off=0;for(const part of parts){out.set(part,off);off+=part.length;}return out;
}
type Fetcher=(uri:string,signal:AbortSignal,range?:HttpByteRange)=>Promise<Uint8Array>;
const stale=()=>new DOMException('Superseded stream seek','AbortError');
export class IndexedPortableStreamingPlayback{
 readonly index:PortableStreamIndex;
 private controller=new AbortController();
 private player:PortableStreamingPlayback;private cursor=0;private epoch=1;private pending=false;private closed=false;private wanted=false;
 private refetches=0;private retainedSeeks=0;private staleLoads=0;private admitted=0;
 constructor(private readonly canvas:HTMLCanvasElement,index:PortableStreamIndex,private readonly diagnostics:(epoch:number)=>StreamingDiagnostics=()=>({}),private readonly fetcher:Fetcher=fetchBoundedStreamResource){
  this.index=validatePortableStreamIndex(index);this.player=new PortableStreamingPlayback(canvas,diagnostics(this.epoch));
 }
 private verify(epoch:number){if(this.closed||epoch!==this.epoch||this.controller.signal.aborted)throw stale();}
 get status(){return {...this.player.status,epoch:this.epoch,nextIndex:this.cursor,refetches:this.refetches,retainedSeeks:this.retainedSeeks,staleLoads:this.staleLoads,admitted:this.admitted};}
 audioRms(){return this.player.audioRms();}
 async play(){this.wanted=true;await this.player.play();}
 pause(){this.wanted=false;this.player.pause();}
 private async loadAt(i:number,epoch:number){
  this.verify(epoch);const entry=this.index.segments[i],player=this.player,signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(20000)]);
  try{
   const [init,segment]=await Promise.all([this.fetcher(entry.init,signal,entry.initRange),this.fetcher(entry.uri,signal,entry.range)]);this.verify(epoch);
   const status=await player.append(init,segment,i===this.index.segments.length-1);this.verify(epoch);
   if(status.validAudioTicks!==entry.audioEndTick||status.videoEndUs!==entry.videoEndUs||status.sampleRate!==this.index.sampleRate){await player.dispose();throw new RangeError('Manifest does not match decoded index');}
   this.cursor=i+1;this.admitted++;return status;
  }catch(e){if(epoch!==this.epoch||this.closed){this.staleLoads++;throw stale();}throw e;}
 }
 async loadNext(){
  if(this.closed||this.pending)throw new Error('Stream index load already active or closed');
  if(this.cursor>=this.index.segments.length)return null;
  const status=this.player.status;if(status.sampleRate&&status.availableTick-status.positionTick>status.sampleRate*.9)throw new RangeError('Streaming backpressure: play buffered data before fetch');
  const epoch=this.epoch;this.pending=true;try{return await this.loadAt(this.cursor,epoch);}finally{if(epoch===this.epoch)this.pending=false;}
 }
 async seek(targetUs:number,resume=this.wanted){
  if(this.closed)throw new Error('Stream index disposed');
  const pos=locatePortableSeek(this.index,targetUs);this.wanted=resume;
  if(!this.pending&&this.player.canSeekRetained(pos.targetTick)){
   if(!resume&&this.player.status.state==='playing')this.player.pause();
   this.player.seekRetained(pos.targetTick);this.retainedSeeks++;if(resume)await this.player.play();return {kind:'retained' as const,...this.status};
  }
  const old=this.player;this.controller.abort(stale());const epoch=++this.epoch;this.controller=new AbortController();this.pending=true;this.refetches++;
  try{
   await old.dispose();this.verify(epoch);
   const first=this.index.segments[pos.first];
   this.player=new PortableStreamingPlayback(this.canvas,this.diagnostics(epoch),{audioTick:first.audioStartTick,videoUs:first.videoStartUs,targetTick:pos.targetTick});
   this.cursor=pos.first;
   for(let i=pos.first;i<=pos.last;i++)await this.loadAt(i,epoch);
   this.verify(epoch);
   if(!this.player.canSeekRetained(pos.targetTick))throw new Error('Refetched seek target not decoded');
   if(resume)await this.player.play();this.verify(epoch);return {kind:'refetched' as const,...this.status};
  }catch(e){if(epoch===this.epoch){await this.player.dispose();}throw e;}finally{if(epoch===this.epoch)this.pending=false;}
 }
 async dispose(){if(this.closed)return;this.closed=true;this.epoch++;this.controller.abort(stale());await this.player.dispose();}
}
