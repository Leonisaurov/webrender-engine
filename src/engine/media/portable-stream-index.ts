/** Strict finite contiguous segment index, independent of host APIs. */
import {validateByteRange,type HttpByteRange} from './portable-media-byte-range.ts';
import {mediaTimeUs} from './fragmented-avc-decode.ts';
export type PortableSegment=Readonly<{init:string;uri:string;videoStartUs:number;videoEndUs:number;audioStartTick:number;audioEndTick:number;initRange?:HttpByteRange;range?:HttpByteRange}>;
export type PortableStreamIndex=Readonly<{sampleRate:number;segments:readonly PortableSegment[]}>;
const MAX_INDEX=16384;
const check=(ok:unknown,message:string)=>{if(!ok)throw new RangeError('Portable stream index: '+message);};
export function validatePortableStreamIndex(raw:PortableStreamIndex):PortableStreamIndex{
 check(Number.isSafeInteger(raw.sampleRate)&&raw.sampleRate>=7350&&raw.sampleRate<=96000,'invalid sample rate');
 check(Array.isArray(raw.segments)&&raw.segments.length>0&&raw.segments.length<=MAX_INDEX,'invalid segment count');
 let v=0,a=0;
 const segments=raw.segments.map((s,i)=>{
  check(typeof s.init==='string'&&s.init.length>0&&s.init.length<=2048&&typeof s.uri==='string'&&s.uri.length>0&&s.uri.length<=2048,'invalid URL');
  check(Number.isSafeInteger(s.videoStartUs)&&Number.isSafeInteger(s.videoEndUs)&&s.videoStartUs===v&&s.videoEndUs>v&&s.videoEndUs-v<=2_000_000,'noncontiguous video range');
  check(Number.isSafeInteger(s.audioStartTick)&&Number.isSafeInteger(s.audioEndTick)&&s.audioStartTick===a&&s.audioEndTick>a&&s.audioEndTick-a<=raw.sampleRate*3,'noncontiguous audio range');
  // To seek using one preceding fragment, require enough audio lead-in,
  // and bounded skew between the audio and video fragment boundaries.
  check(Math.abs(s.videoStartUs-mediaTimeUs(s.audioStartTick,raw.sampleRate))<=250000&&Math.abs(s.videoEndUs-mediaTimeUs(s.audioEndTick,raw.sampleRate))<=250000,'fragment clocks too far apart');
  check(i===raw.segments.length-1||(s.audioEndTick-a)%1024===0,'partial AAC before final segment');
  v=s.videoEndUs;a=s.audioEndTick;return Object.freeze({...s,...(s.initRange?{initRange:validateByteRange(s.initRange)}:{}),...(s.range?{range:validateByteRange(s.range)}:{})});
 });
 return Object.freeze({sampleRate:raw.sampleRate,segments:Object.freeze(segments)});
}
export function streamEndTick(index:PortableStreamIndex){const last=index.segments.at(-1)!;return Math.min(last.audioEndTick,Math.floor(last.videoEndUs*index.sampleRate/1e6));}
export function locatePortableSeek(index:PortableStreamIndex,targetUs:number){
 check(Number.isSafeInteger(targetUs)&&targetUs>=0,'invalid seek time');
 const targetTick=Math.floor(targetUs*index.sampleRate/1e6);check(Number.isSafeInteger(targetTick)&&targetTick<streamEndTick(index),'seek outside common presentation');
 const clockUs=mediaTimeUs(targetTick,index.sampleRate);
 let lo=0,hi=index.segments.length;while(lo<hi){const mid=(lo+hi)>>>1;if(index.segments[mid].videoEndUs<=clockUs)lo=mid+1;else hi=mid;}
 check(lo<index.segments.length&&index.segments[lo].videoStartUs<=clockUs,'no indexed video boundary');
 // Audio may cross the next video boundary by one packet. Include segments
 // until the target lies in the actual common admitted window.
 const videoIndex=lo;while(lo<index.segments.length&&Math.min(index.segments[lo].audioEndTick,Math.floor(index.segments[lo].videoEndUs*index.sampleRate/1e6))<=targetTick)lo++;
 check(lo<index.segments.length,'target outside common range');
 const first=Math.max(0,videoIndex-1),start=index.segments[first];
 check(start.audioStartTick<=targetTick&&(first===0||targetTick-start.audioStartTick>=2048),'insufficient AAC preroll');
 return {first,last:lo,targetTick,clockUs};
}
