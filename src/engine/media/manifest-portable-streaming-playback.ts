/** Explicit forward-only manifest-driven portable playback. Fetches manifest
 * metadata up front, then at most one selected muxed segment at a time.
 * Exact clock information is derived from actual fragment bytes, not EXTINF
 * or DASH SegmentTimeline. Indexed seek is not exposed by this adapter.
 */
import {parseHlsMaster,parseHlsMedia,parseDashManifest,validateManifestAlignment,type ManifestRendition} from './portable-adaptive-manifest.ts';
import {fetchBoundedStreamResource} from './indexed-portable-streaming-playback.ts';
import {parseFragmentedInit,parseFragmentedMedia} from './fragmented-iso-bmff.ts';
import {avcCodecString,mediaTimeUs} from './fragmented-avc-decode.ts';
import {PortableStreamingPlayback,type StreamingDiagnostics} from './portable-streaming-playback.ts';
type Fetcher=(uri:string,signal:AbortSignal)=>Promise<Uint8Array>;
const fail=(s:string):never=>{throw new RangeError('Portable manifest stream: '+s);};
const toleranceUs=100000; // bounded fixture profile permits one frame + AAC rounding
export class ManifestPortableStreamingPlayback {
 private readonly controller:AbortController;
 private readonly player:PortableStreamingPlayback;
 private next=0;private pending=false;private closed=false;private declaredEnd=0;
 private expected?:ManifestRendition;
 readonly admitted:{uri:string;declaredEndUs:number;videoEndUs:number;audioEndUs:number}[]=[];
 private constructor(canvas:HTMLCanvasElement,readonly renditions:readonly ManifestRendition[],controller:AbortController,private readonly fetcher:Fetcher,diagnostics:StreamingDiagnostics){
  this.controller=controller;
  this.player=new PortableStreamingPlayback(canvas,{audio:diagnostics.audio,video:(frame,generation)=>{
   const r=this.expected;if(!r||frame.displayWidth!==r.width||frame.displayHeight!==r.height)fail('advertised resolution mismatch');
   diagnostics.video?.(frame,generation);
  }});
 }
 static async open(canvas:HTMLCanvasElement,uri:string,kind:'hls'|'dash',diagnostics:StreamingDiagnostics={},fetcher:Fetcher=fetchBoundedStreamResource){
  const controller=new AbortController(),signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
  const base=new URL(uri,location.href).href;
  const read=async(u:string)=>{const b=await fetcher(u,signal);if(b.length>256*1024)fail('manifest byte budget');return new TextDecoder('utf-8',{fatal:true}).decode(b);};
  try{
   const root=await read(base);let renditions:ManifestRendition[];
   if(kind==='hls'){renditions=[];for(const master of parseHlsMaster(root,base))renditions.push(parseHlsMedia(await read(master.playlist),master));renditions=validateManifestAlignment(renditions);}
   else if(kind==='dash')renditions=parseDashManifest(root,base);else return fail('unknown manifest kind');
   return new ManifestPortableStreamingPlayback(canvas,renditions,controller,fetcher,diagnostics);
  }catch(e){controller.abort(e);throw e;}
 }
 get status(){return this.player.status;}
 audioRms(){return this.player.audioRms();}
 play(){return this.player.play();}
 pause(){this.player.pause();}
 async loadNext(rendition=0){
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
   this.expected=r;
   const result=await this.player.append(init,bytes,last);
   signal.throwIfAborted();this.declaredEnd=declared;this.next++;
   this.admitted.push({uri:entry.uri,declaredEndUs:declared,videoEndUs:videoEnd,audioEndUs:audioEnd});
   return result;
  }catch(e){await this.dispose();throw e;}finally{this.pending=false;}
 }
 async dispose(){if(this.closed)return;this.closed=true;this.controller.abort();await this.player.dispose();}
}
