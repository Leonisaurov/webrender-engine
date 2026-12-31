/** Manifest-driven portable playback with a lazily qualified exact seek index. Fetches manifest
 * metadata up front, then at most one selected muxed segment at a time.
 * Exact clock information is derived from actual fragment bytes, not EXTINF
 * or DASH SegmentTimeline. Retained seeks use the current buffer; refetched
 * seeks require all selected fragment timing records to have been admitted.
 * No up-front media preflight or speculative timestamp extrapolation.
 */
import {parseHlsMaster,parseHlsMedia,parseDashManifest,validateManifestAlignment,type ManifestRendition} from './portable-adaptive-manifest.ts';
import {fetchBoundedStreamResource,IndexedPortableStreamingPlayback} from './indexed-portable-streaming-playback.ts';
import {parseFragmentedInit,parseFragmentedMedia} from './fragmented-iso-bmff.ts';
import {avcCodecString,mediaTimeUs} from './fragmented-avc-decode.ts';
import {validatePortableStreamIndex,locatePortableSeek,type PortableSegment,type PortableStreamIndex} from './portable-stream-index.ts';
import {PortableStreamingPlayback,type StreamingDiagnostics} from './portable-streaming-playback.ts';
type Fetcher=(uri:string,signal:AbortSignal)=>Promise<Uint8Array>;
const fail=(s:string):never=>{throw new RangeError('Portable manifest stream: '+s);};
const digest=async(b:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(b))),n=>n.toString(16).padStart(2,'0')).join('');
const toleranceUs=100000; // bounded fixture profile permits one frame + AAC rounding
export class ManifestPortableStreamingPlayback {
 private readonly controller:AbortController;
 private readonly player:PortableStreamingPlayback;
 private indexed?:IndexedPortableStreamingPlayback;
 private verified:PortableSegment[]=[];private hashes=new Map<string,string>();private transitioning=false;private selected:number[]=[];private rate=0;private retainedSeeks=0;private wanted=false;
 private next=0;private pending=false;private closed=false;private declaredEnd=0;
 private expected?:ManifestRendition;
 readonly admitted:{uri:string;declaredEndUs:number;videoEndUs:number;audioEndUs:number}[]=[];
 private constructor(private readonly canvas:HTMLCanvasElement,readonly renditions:readonly ManifestRendition[],controller:AbortController,private readonly fetcher:Fetcher,private readonly diagnostics:(epoch:number)=>StreamingDiagnostics){
  this.controller=controller;
  const d=diagnostics(1);
  this.player=new PortableStreamingPlayback(canvas,{audio:d.audio,video:(frame,generation)=>{
   const r=this.expected;if(!r||frame.displayWidth!==r.width||frame.displayHeight!==r.height)fail('advertised resolution mismatch');
   d.video?.(frame,generation);
  }});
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
 get verifiedIndex():PortableStreamIndex|null{return this.next===this.renditions[0].segments.length?validatePortableStreamIndex({sampleRate:this.rate,segments:this.verified}):null;}
 get status(){if(this.indexed){const s=this.indexed.status;return {...s,epoch:s.epoch,retainedSeeks:s.retainedSeeks+this.retainedSeeks,admitted:s.admitted+this.verified.length};}return {...this.player.status,epoch:1,nextIndex:this.next,refetches:0,retainedSeeks:this.retainedSeeks,staleLoads:0,admitted:this.verified.length};}
 audioRms(){return (this.indexed??this.player).audioRms();}
 play(){this.wanted=true;return (this.indexed??this.player).play();}
 pause(){this.wanted=false;(this.indexed??this.player).pause();}
 async seek(targetUs:number,resume=this.wanted){
  if(this.closed||this.transitioning)throw Error('Manifest stream disposed or switching seek backend');
  if(this.indexed){const s=await this.indexed.seek(targetUs,resume);this.wanted=resume;return {kind:s.kind,...this.status};}
  if(!Number.isSafeInteger(targetUs)||targetUs<0)fail('invalid seek target');
  const tick=Math.floor(targetUs*this.rate/1e6);
  if(!this.pending&&this.player.canSeekRetained(tick)){if(!resume&&this.player.status.state==='playing')this.player.pause();this.player.seekRetained(tick);this.retainedSeeks++;if(resume)await this.player.play();this.wanted=resume;return {kind:'retained' as const,...this.status};}
  const index=this.verifiedIndex;if(!index||this.pending)fail('refetched seek requires completed timing index; continue forward playback');
  locatePortableSeek(index,targetUs); // reject invalid target before replacing current playback
  this.transitioning=true;try{await this.player.dispose();if(this.closed)throw Error('Manifest stream disposed');
  // Indexed player begins epoch 1 empty, then first seek creates epoch 2.
  // Suppress empty epoch callback to keep diagnostics generation monotonic.
  this.indexed=new IndexedPortableStreamingPlayback(this.canvas,index,epoch=>{
   if(epoch===1)return {};return this.diagnostics(epoch);
  },async(uri,signal)=>{const data=await this.fetcher(uri,signal);const hash=await digest(data);signal.throwIfAborted();if(hash!==this.hashes.get(uri))fail('refetched resource differs from verified VOD bytes');return data;});
  }finally{this.transitioning=false;}
  const s=await this.indexed!.seek(targetUs,resume);this.wanted=resume;return {kind:s.kind,...this.status};
 }
 async loadNext(rendition?:number){
  if(this.transitioning||this.closed)throw Error('Manifest load closed or switching seek backend');
  if(this.indexed){const i=this.indexed.status.nextIndex;if(rendition!==undefined&&i<this.selected.length&&rendition!==this.selected[i])fail('refetched seek uses the verified selected rendition sequence');return this.indexed.loadNext();}
  rendition??=0;
  if(this.closed||this.pending)throw Error('Manifest load closed or pending');
  const r=this.renditions[rendition];if(!r)throw RangeError('Invalid manifest rendition');
  if(this.next>=r.segments.length)return null;
  const status=this.player.status;if(status.sampleRate&&status.availableTick-status.positionTick>status.sampleRate*.9)fail('Streaming backpressure: play buffered data before fetch');
  this.pending=true;const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(20000)]);
  try{
   const entry=r.segments[this.next],last=this.next===r.segments.length-1;
   const [init,bytes]=await Promise.all([this.fetcher(r.init,signal),this.fetcher(entry.uri,signal)]);signal.throwIfAborted();
   const info=parseFragmentedInit(init),video=info.tracks.get(1),audio=info.tracks.get(2);
   if(info.tracks.size!==2||video?.handler!=='vide'||audio?.handler!=='soun'||!video.configuration||!audio.configuration||avcCodecString(video.configuration)!==r.codec||audio.configuration[0]>>3!==2)throw RangeError('Advertised AVC/AAC-LC codec mismatch');
   const samples=parseFragmentedMedia(bytes,info),v=samples.filter(s=>s.trackId===1),a=samples.filter(s=>s.trackId===2);
   if(!v.length||!a.length||v.length>512||a.length>512||!v[0].keyframe)fail('missing independent muxed random access');
   const videoStart=Math.min(...v.map(s=>mediaTimeUs(s.pts,video.timescale))),videoEnd=Math.max(...v.map(s=>mediaTimeUs(s.pts+s.duration,video.timescale)));
   const audioStart=mediaTimeUs(a[0].dts,audio.timescale),audioEnd=mediaTimeUs(a.at(-1)!.dts+a.at(-1)!.duration,audio.timescale);
   const declared=this.declaredEnd+entry.durationUs;
   if(Math.abs(videoStart-this.declaredEnd)>toleranceUs||Math.abs(audioStart-this.declaredEnd)>toleranceUs||Math.abs(videoEnd-declared)>toleranceUs||Math.abs(audioEnd-declared)>toleranceUs)fail('advertised timeline disagrees with actual fragment timestamps');
   const [ih,bh]=await Promise.all([digest(init),digest(bytes)]);signal.throwIfAborted();
   if(this.hashes.has(r.init)&&this.hashes.get(r.init)!==ih)fail('initialization resource changed during VOD playback');
   this.expected=r;
   const result=await this.player.append(init,bytes,last);
   signal.throwIfAborted();
   this.rate=result.sampleRate; if(audio.timescale!==this.rate)fail('AAC timescale does not equal playback sample rate');
   const observed={init:r.init,uri:entry.uri,videoStartUs:videoStart,videoEndUs:videoEnd,audioStartTick:a[0].dts,audioEndTick:a.at(-1)!.dts+a.at(-1)!.duration};
   if(last)validatePortableStreamIndex({sampleRate:this.rate,segments:[...this.verified,observed]});
   this.hashes.set(r.init,ih);this.hashes.set(entry.uri,bh);
   this.verified.push(observed);this.selected.push(rendition);this.declaredEnd=declared;this.next++;
   this.admitted.push({uri:entry.uri,declaredEndUs:declared,videoEndUs:videoEnd,audioEndUs:audioEnd});
   return result;
  }catch(e){await this.dispose();throw e;}finally{this.pending=false;}
 }
 async dispose(){if(this.closed)return;this.closed=true;this.controller.abort();await (this.indexed??this.player).dispose();}
}
