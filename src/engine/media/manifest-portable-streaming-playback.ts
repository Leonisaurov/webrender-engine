/** Bounded manifest-driven VOD playback. Manifest times are hints used only
 * to select an unambiguous segment and its preceding AAC preroll segment.
 * Actual demuxed timestamp ranges and codec checks determine playback timing.
 * All IO and decoder work are generation-scoped; skipped media is never fetched.
 */
import {parseHlsMaster,parseHlsMedia,parseDashManifest,validateManifestAlignment,type ManifestRendition} from './portable-adaptive-manifest.ts';
import {fetchBoundedStreamResource} from './indexed-portable-streaming-playback.ts';
import {parseFragmentedInit,parseFragmentedMedia} from './fragmented-iso-bmff.ts';
import {avcCodecString,mediaTimeUs} from './fragmented-avc-decode.ts';
import {validatePortableStreamIndex,locatePortableSeek,type PortableSegment,type PortableStreamIndex} from './portable-stream-index.ts';
import {PortableStreamingPlayback,type StreamingDiagnostics,type StreamingStart} from './portable-streaming-playback.ts';
import {rangeKey,type HttpByteRange} from './portable-media-byte-range.ts';
type Fetcher=(uri:string,signal:AbortSignal,range?:HttpByteRange)=>Promise<Uint8Array>;
function fail(s:string):never{throw new RangeError('Portable manifest stream: '+s);}
const digest=async(b:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(b))),n=>n.toString(16).padStart(2,'0')).join('');
const toleranceUs=100000;
const stale=()=>new DOMException('Superseded manifest seek','AbortError');
type Fetched={init:Uint8Array;bytes:Uint8Array;info:PortableSegment;rate:number;rendition:number;ih:string;bh:string};
export class ManifestPortableStreamingPlayback {
 private controller:AbortController;
 private player:PortableStreamingPlayback;
 private known=new Map<number,{info:PortableSegment;rendition:number}>();
 private hashes=new Map<string,string>();private rate=0;private retainedSeeks=0;private refetches=0;private staleLoads=0;private admittedCount=0;
 private next=0;private epoch=1;private pending=false;private closed=false;private wanted=false;private lastRendition=0;
 private readonly ends:number[];private expected?:ManifestRendition;
 readonly admitted:{uri:string;declaredEndUs:number;videoEndUs:number;audioEndUs:number}[]=[];
 private constructor(private readonly canvas:HTMLCanvasElement,readonly renditions:readonly ManifestRendition[],controller:AbortController,private readonly fetcher:Fetcher,private readonly diagnostics:(epoch:number)=>StreamingDiagnostics){
  this.controller=controller;
  let t=0;this.ends=renditions[0].segments.map(s=>t+=s.durationUs);
  this.player=this.newPlayer(1);
 }
 private newPlayer(epoch:number,start?:StreamingStart){
  const d=this.diagnostics(epoch);
  return new PortableStreamingPlayback(this.canvas,{audio:(at,channels)=>{this.verify(epoch);d.audio?.(at,channels);},video:(frame,generation)=>{
   this.verify(epoch);const r=this.expected;if(!r||frame.displayWidth!==r.width||frame.displayHeight!==r.height)fail('advertised resolution mismatch');
   d.video?.(frame,generation);
  }},start);
 }
 static async open(canvas:HTMLCanvasElement,uri:string,kind:'hls'|'dash',diagnostics:StreamingDiagnostics|((epoch:number)=>StreamingDiagnostics)={},fetcher:Fetcher=fetchBoundedStreamResource){
  const controller=new AbortController(),signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
  const base=new URL(uri,location.href).href;
  const read=async(u:string)=>{const b=await fetcher(u,signal);if(b.length>256*1024)fail('manifest byte budget');return new TextDecoder('utf-8',{fatal:true}).decode(b);};
  try{
   const root=await read(base);let renditions:ManifestRendition[];
   if(kind==='hls'){renditions=[];for(const master of parseHlsMaster(root,base))renditions.push(parseHlsMedia(await read(master.playlist),master));renditions=validateManifestAlignment(renditions);}
   else if(kind==='dash')renditions=parseDashManifest(root,base);else return fail('unknown manifest kind');
   return new ManifestPortableStreamingPlayback(canvas,renditions,controller,fetcher,typeof diagnostics==='function'?diagnostics:()=>diagnostics);
  }catch(e){controller.abort(e);throw e;}
 }
 private verify(epoch:number){if(this.closed||epoch!==this.epoch||this.controller.signal.aborted)throw stale();}
 get verifiedIndex():PortableStreamIndex|null{return this.known.size===this.ends.length?validatePortableStreamIndex({sampleRate:this.rate,segments:this.ends.map((_,i)=>this.known.get(i)!.info)}):null;}
 get status(){return {...this.player.status,epoch:this.epoch,nextIndex:this.next,refetches:this.refetches,retainedSeeks:this.retainedSeeks,staleLoads:this.staleLoads,admitted:this.admittedCount,knownSegments:this.known.size};}
 audioRms(){return this.player.audioRms();}
 async play(){this.wanted=true;await this.player.play();}
 pause(){this.wanted=false;this.player.pause();}
 private async fetchAt(i:number,rendition:number,epoch:number):Promise<Fetched>{
  this.verify(epoch);const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(20000)]),r=this.renditions[rendition],entry=r?.segments[i];
  if(!entry)fail('invalid segment or rendition');
  const [init,bytes]=await Promise.all([this.fetcher(r.init,signal,r.initRange),this.fetcher(entry.uri,signal,entry.range)]);signal.throwIfAborted();this.verify(epoch);
  if(init.length+bytes.length>4*1024*1024)fail('encoded fragment budget');
  const [ih,bh]=await Promise.all([digest(init),digest(bytes)]);signal.throwIfAborted();this.verify(epoch);
  const ik=rangeKey(r.init,r.initRange),bk=rangeKey(entry.uri,entry.range);
  if((this.hashes.has(ik)&&this.hashes.get(ik)!==ih)||(this.hashes.has(bk)&&this.hashes.get(bk)!==bh))fail('refetched resource differs from verified VOD bytes');
  const info=parseFragmentedInit(init),video=info.tracks.get(1),audio=info.tracks.get(2);
  if(info.tracks.size!==2||video?.handler!=='vide'||audio?.handler!=='soun'||!video.configuration||!audio.configuration||avcCodecString(video.configuration)!==r.codec||audio.configuration[0]>>3!==2)fail('Advertised AVC/AAC-LC codec mismatch');
  const samples=parseFragmentedMedia(bytes,info),v=samples.filter(s=>s.trackId===1),a=samples.filter(s=>s.trackId===2);
  if(!v.length||!a.length||v.length>512||a.length>512||!v[0].keyframe)fail('missing independent muxed random access');
  const videoStartUs=Math.min(...v.map(s=>mediaTimeUs(s.pts,video.timescale))),videoEndUs=Math.max(...v.map(s=>mediaTimeUs(s.pts+s.duration,video.timescale)));
  const audioStartTick=a[0].dts,audioEndTick=a.at(-1)!.dts+a.at(-1)!.duration,rate=audio.timescale;
  const audioStart=mediaTimeUs(audioStartTick,rate),audioEnd=mediaTimeUs(audioEndTick,rate),begin=i?this.ends[i-1]:0,end=this.ends[i];
  if(Math.abs(videoStartUs-begin)>toleranceUs||Math.abs(audioStart-begin)>toleranceUs||Math.abs(videoEndUs-end)>toleranceUs||Math.abs(audioEnd-end)>toleranceUs)fail('advertised timeline disagrees with actual fragment timestamps');
  if(videoEndUs<=videoStartUs||videoEndUs-videoStartUs>2e6||audioEndTick<=audioStartTick||audioEndTick-audioStartTick>rate*3||rate<7350||rate>96000||(this.rate&&rate!==this.rate))fail('unsupported fragment timing');
  const observed={init:r.init,uri:entry.uri,videoStartUs,videoEndUs,audioStartTick,audioEndTick,...(r.initRange?{initRange:r.initRange}:{}),...(entry.range?{range:entry.range}:{})};
  // Validate against any already known neighbours; do not fabricate skipped origins.
  const prev=this.known.get(i-1)?.info,next=this.known.get(i+1)?.info,existing=this.known.get(i)?.info;
  if((prev&&(prev.videoEndUs!==videoStartUs||prev.audioEndTick!==audioStartTick))||(next&&(next.videoStartUs!==videoEndUs||next.audioStartTick!==audioEndTick))||(existing&&(existing.videoStartUs!==videoStartUs||existing.videoEndUs!==videoEndUs||existing.audioStartTick!==audioStartTick||existing.audioEndTick!==audioEndTick)))fail('fragment discontinuity with observed timeline');
  if(i===0&&(videoStartUs!==0||audioStartTick!==0))fail('nonzero origin');
  return {init,bytes,info:observed,rate,rendition,ih,bh};
 }
 private async admit(i:number,f:Fetched,epoch:number){
  this.verify(epoch);this.expected=this.renditions[f.rendition];const p=this.player;
  const result=await p.append(f.init,f.bytes,i===this.ends.length-1);this.verify(epoch);
  if(result.sampleRate!==f.rate||result.videoEndUs!==f.info.videoEndUs||result.validAudioTicks!==f.info.audioEndTick)fail('decoded clock disagrees with fragment');
  this.rate=f.rate;const old=this.known.get(i);
  if(!old)this.known.set(i,{info:f.info,rendition:f.rendition});
  this.hashes.set(rangeKey(f.info.init,f.info.initRange),f.ih);this.hashes.set(rangeKey(f.info.uri,f.info.range),f.bh);
  this.lastRendition=f.rendition;this.next=i+1;this.admittedCount++;
  // Only forward first admissions are logged; metadata bounded by manifest.
  if(!old)this.admitted.push({uri:f.info.uri,declaredEndUs:this.ends[i],videoEndUs:f.info.videoEndUs,audioEndUs:mediaTimeUs(f.info.audioEndTick,f.rate)});
  if(this.known.size===this.ends.length)void this.verifiedIndex;
  return result;
 }
 private choice(i:number,rendition?:number){return rendition??this.known.get(i)?.rendition??this.lastRendition;}
 async loadNext(rendition?:number){
  if(this.closed||this.pending)throw Error('Manifest load closed or pending');
  if(this.next>=this.ends.length)return null;
  const i=this.next,r=this.choice(i,rendition);if(!this.renditions[r])fail('invalid rendition');
  const status=this.player.status;if(status.sampleRate&&status.availableTick-status.positionTick>status.sampleRate*.9)fail('Streaming backpressure: play buffered data before fetch');
  const epoch=this.epoch;this.pending=true;
  try{return await this.admit(i,await this.fetchAt(i,r,epoch),epoch);}
  catch(e){if(epoch!==this.epoch||this.closed){this.staleLoads++;throw stale();}await this.dispose();throw e;}
  finally{if(epoch===this.epoch)this.pending=false;}
 }
 async seek(targetUs:number,resume=this.wanted,rendition?:number){
  if(this.closed)throw Error('Manifest stream disposed');
  if(!Number.isSafeInteger(targetUs)||targetUs<0||targetUs>=this.ends.at(-1)!)fail('invalid seek target');
  if(rendition!==undefined&&!this.renditions[rendition])fail('invalid seek rendition');
  const tick=Math.floor(targetUs*this.rate/1e6);
  if(!this.pending&&this.player.canSeekRetained(tick)){if(!resume&&this.player.status.state==='playing')this.player.pause();this.player.seekRetained(tick);this.retainedSeeks++;if(resume)await this.player.play();this.wanted=resume;return {kind:'retained' as const,...this.status};}
  // Exact complete index, when available, supports boundary seeks; otherwise
  // require a declared interior target away from the 100ms uncertainty band.
  const index=this.verifiedIndex;let first:number,last:number;
  if(index){const pos=locatePortableSeek(index,targetUs);first=pos.first;last=pos.last;}
  else{
   const i=this.ends.findIndex(t=>t>targetUs),begin=i?this.ends[i-1]:0;
   if(i<0||(i>0&&targetUs-begin<=toleranceUs)||this.ends[i]-targetUs<=toleranceUs)fail('ambiguous declared segment boundary; exact index required');
   first=Math.max(0,i-1);last=i;
  }
  if(last-first>2)fail('seek preroll segment budget');
  const old=this.player;this.controller.abort(stale());this.controller=new AbortController();const epoch=++this.epoch;this.pending=true;this.refetches++;this.wanted=resume;
  try{
   await old.dispose();this.verify(epoch);
   this.player=new PortableStreamingPlayback(this.canvas); // no decoded state until actual origin is checked
   const f=await this.fetchAt(first,this.choice(first,rendition),epoch);this.verify(epoch);
   const targetTick=Math.floor(targetUs*f.rate/1e6),clock=mediaTimeUs(targetTick,f.rate);
   if(targetTick<f.info.audioStartTick||clock<f.info.videoStartUs||(first>0&&targetTick-f.info.audioStartTick<2048))fail('insufficient AAC preroll or target before actual origin');
   await this.player.dispose();this.verify(epoch);
   this.player=this.newPlayer(epoch,{audioTick:f.info.audioStartTick,videoUs:f.info.videoStartUs,targetTick});
   await this.admit(first,f,epoch);
   for(let i=first+1;i<=last;i++)await this.admit(i,await this.fetchAt(i,this.choice(i,rendition),epoch),epoch);
   this.verify(epoch);
   if(!this.player.canSeekRetained(targetTick))fail('target outside actual common decoded range');
   if(resume)await this.player.play();this.verify(epoch);
   return {kind:'refetched' as const,...this.status};
  }catch(e){if(epoch!==this.epoch||this.closed){this.staleLoads++;throw stale();}await this.player.dispose();throw e;}
  finally{if(epoch===this.epoch)this.pending=false;}
 }
 async dispose(){if(this.closed)return;this.closed=true;this.controller.abort();await this.player.dispose();}
}
