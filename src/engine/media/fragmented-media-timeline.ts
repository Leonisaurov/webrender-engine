/** Portable fragment sample store for a future source-buffer/decoder adapter.
 * No host MediaSource, Blob, HTTP, decoder or browser DOM. Bounded append
 * contract deliberately rejects decode overlap instead of guessing coded-frame
 * replacement. Samples own only their encoded payloads and codec config.
 */
import {parseFragmentedInit,parseFragmentedMedia,type FragmentedInit,type FragmentedSample,type FragmentedTrack} from './fragmented-iso-bmff.ts';
type RecordSample=FragmentedSample & {readonly payload:Uint8Array;readonly generation:number};
export type TimelineRange=readonly [number,number];
export type TimelineAppend=Readonly<{timestampOffset?:number;appendWindowStart?:number;appendWindowEnd?:number;streamOffset?:number}>;
const bytesEqual=(a?:Uint8Array,b?:Uint8Array)=>a===b||!!a&&!!b&&a.length===b.length&&a.every((v,i)=>v===b[i]);
function failure(reason:string):never{throw new RangeError('Portable media timeline: '+reason);}
const MAX_BYTES=64*1024*1024,MAX_SAMPLES=100000,MAX_CONFIGS=32;
function windows(start:number,end:number){if(!Number.isFinite(start)||start<0||!(end>start)||end!==Infinity&&!Number.isFinite(end))failure('invalid presentation window');}
function union(items:TimelineRange[]):TimelineRange[]{
 const out:TimelineRange[]=[];for(const it of [...items].sort((a,b)=>a[0]-b[0])){const last=out.at(-1);if(last&&it[0]<=last[1]+1e-9)out[out.length-1]=[last[0],Math.max(last[1],it[1])];else out.push(it);}return out;
}
function intersect(a:TimelineRange[],b:TimelineRange[]):TimelineRange[]{
 const out:TimelineRange[]=[];let i=0,j=0;while(i<a.length&&j<b.length){const start=Math.max(a[i][0],b[j][0]),end=Math.min(a[i][1],b[j][1]);if(end>start)out.push([start,end]);if(a[i][1]<=b[j][1])i++;else j++;}return out;
}
export class FragmentedMediaTimeline{
 private init?:FragmentedInit;private generation=0;private readonly configs=new Map<number,ReadonlyMap<number,FragmentedTrack>>();
 private tracks=new Map<number,RecordSample[]>();private requiresKeyframe=new Set<number>();private bytes=0;private count=0;
 readonly maxBytes:number;readonly maxSamples:number;
 constructor(maxBytes=MAX_BYTES,maxSamples=MAX_SAMPLES){if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX_BYTES||!Number.isSafeInteger(maxSamples)||maxSamples<1||maxSamples>MAX_SAMPLES)failure('invalid storage budget');this.maxBytes=maxBytes;this.maxSamples=maxSamples;}
 get stats(){return {samples:this.count,bytes:this.bytes,configurations:this.configs.size};}
 setInit(bytes:Uint8Array){
  const next=parseFragmentedInit(bytes);let changed=!this.init;
  if(this.init){if(next.tracks.size!==this.init.tracks.size)failure('track topology changed');
    for(const [id,t] of next.tracks){const prev=this.init.tracks.get(id);if(!prev||prev.timescale!==t.timescale||prev.handler!==t.handler||prev.codec!==t.codec)failure('incompatible initialization segment');if(!bytesEqual(prev.configuration,t.configuration))changed=true;}}
  if(changed){if(this.configs.size>=MAX_CONFIGS)failure('codec configuration budget');this.generation++;this.configs.set(this.generation,next.tracks);for(const [id,t] of next.tracks)if(t.handler==='vide')this.requiresKeyframe.add(id);}
  this.init=next;return this.generation;
 }
 append(bytes:Uint8Array,options:TimelineAppend={}){
  const init=this.init;if(!init)failure('initialization segment required');
  const windowStart=options.appendWindowStart??0,windowEnd=options.appendWindowEnd??Infinity,offset=options.timestampOffset??0,streamOffset=options.streamOffset??0;
  windows(windowStart,windowEnd);if(!Number.isFinite(offset)||Math.abs(offset)>1e6)failure('invalid timestamp offset');
  const parsed=parseFragmentedMedia(bytes,init,streamOffset),next=new Map<number,RecordSample[]>(this.tracks),gating=new Set(this.requiresKeyframe),staged=new Map<number,RecordSample[]>();let totalBytes=this.bytes,totalCount=this.count,discarded=0;
  for(const sample of parsed){
    const tr=init.tracks.get(sample.trackId)!;const shift=offset*tr.timescale;if(!Number.isSafeInteger(shift))failure('timestamp offset must align to every track tick');
    const dts=sample.dts+shift,pts=sample.pts+shift,decodeEnd=dts+sample.duration,presentationEnd=pts+sample.duration;
    if(!Number.isSafeInteger(dts)||!Number.isSafeInteger(pts)||!Number.isSafeInteger(decodeEnd)||!Number.isSafeInteger(presentationEnd))failure('timestamp overflow');
    if(pts/tr.timescale<windowStart||presentationEnd/tr.timescale>windowEnd){if(tr.handler==='vide')gating.add(tr.id);discarded++;continue;}
    if(tr.handler==='vide'&&gating.has(tr.id)){if(!sample.keyframe){discarded++;continue;}gating.delete(tr.id);}
    let list=staged.get(tr.id);if(!list){list=[];staged.set(tr.id,list);}
    const last=list.at(-1)??this.tracks.get(tr.id)?.at(-1);
    if(last&&dts<last.dts+last.duration)failure('decode overlap requires coded-frame replacement');
    if(last&&last.generation!==this.generation&&tr.handler==='vide'&&!sample.keyframe)failure('codec change requires random-access sample');
    if(totalCount+1>this.maxSamples||totalBytes+sample.size>this.maxBytes)failure('sample storage quota exceeded');
    const begin=sample.offset-streamOffset,end=begin+sample.size;if(!Number.isSafeInteger(begin)||begin<0||end>bytes.length)failure('sample payload out of range');
    const payload=new Uint8Array(bytes.subarray(begin,end));list.push(Object.freeze({...sample,dts,pts,generation:this.generation,payload}));totalCount++;totalBytes+=sample.size;
  }
  // Publish only after the complete append has been validated and allocated.
  for(const [id,list] of staged)next.set(id,[...(this.tracks.get(id)??[]),...list]);
  const added=totalCount-this.count;this.tracks=next;this.count=totalCount;this.bytes=totalBytes;this.requiresKeyframe=gating;return {added,discarded,bytes:this.bytes,buffered:this.buffered()};
 }
 trackRanges(id:number):TimelineRange[]{
  const track=this.init?.tracks.get(id);if(!track)return [];
  return union((this.tracks.get(id)??[]).map(s=>[s.pts/track.timescale,(s.pts+s.duration)/track.timescale]));
 }
 buffered():TimelineRange[]{
  const ids=[...(this.init?.tracks.keys()??[])];if(!ids.length)return [];
  return ids.slice(1).reduce((v,id)=>intersect(v,this.trackRanges(id)),this.trackRanges(ids[0]));
 }
 samples(id:number,from=0,limit=128):Array<FragmentedSample & {generation:number;payload:Uint8Array}>{
  if(!Number.isSafeInteger(from)||from<0||!Number.isSafeInteger(limit)||limit<0||limit>512)failure('invalid sample read window');
  return (this.tracks.get(id)??[]).slice(from,from+limit).map(s=>({...s,payload:new Uint8Array(s.payload)}));
 }
 configuration(generation:number,id:number):FragmentedTrack|undefined{
  const t=this.configs.get(generation)?.get(id);return t?{...t,configuration:t.configuration?new Uint8Array(t.configuration):undefined}:undefined;
 }
 remove(start:number,end:number){
  windows(start,end);const next=new Map<number,RecordSample[]>();let bytes=0,count=0;
  for(const [id,list] of this.tracks){const tr=this.init!.tracks.get(id)!,retained:RecordSample[]=[];let skipDependencies=false;
   for(const sample of list){
    const p=sample.pts/tr.timescale,q=(sample.pts+sample.duration)/tr.timescale,overlap=q>start&&p<end;
    if(overlap){if(tr.handler==='vide')skipDependencies=true;continue;}
    if(skipDependencies){if(!sample.keyframe)continue;skipDependencies=false;}
    retained.push(sample);bytes+=sample.size;count++;
   }
   next.set(id,retained);if(skipDependencies)this.requiresKeyframe.add(id);
  }
  this.tracks=next;this.bytes=bytes;this.count=count;return this.buffered();
 }
 clear(){this.init=undefined;this.generation=0;this.configs.clear();this.tracks.clear();this.requiresKeyframe.clear();this.bytes=0;this.count=0;}
}
