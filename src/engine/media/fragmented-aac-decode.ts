/** AAC-LC input plan for Aurora's owned fMP4 timeline, independent of
 * platform decoder. Unchanged audio config across video quality switches
 * remains a single continuous decoder session. No gapless trimming yet.
 */
import type {FragmentedMediaTimeline} from './fragmented-media-timeline.ts';
import {mediaTimeUs} from './fragmented-avc-decode.ts';
const rates=[96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350] as const;
const MAX_PACKETS=512;
function invalid(reason:string):never{throw new RangeError('Portable AAC decode: '+reason);}
export type AacDecodePlan=Readonly<{codec:'mp4a.40.2';description:Uint8Array;sampleRate:number;numberOfChannels:number;startTick:number;packets:readonly Readonly<{timestamp:number;duration:number;data:Uint8Array}>[]}>;
export function aacLcConfiguration(description:Uint8Array){
 if(description.length<2)invalid('truncated AudioSpecificConfig');
 const objectType=description[0]>>3,frequencyIndex=((description[0]&7)<<1)|(description[1]>>7),channels=(description[1]>>3)&15;
 // Restrict to regular AAC LC, indexed frequencies, mono/stereo; no PCE,
 // explicit sample rate, 960-sample frame, or extension audio object.
 if(objectType!==2||frequencyIndex>=rates.length||channels<1||channels>2||(description[1]&7)!==0)invalid('unsupported AAC-LC configuration');
 return {codec:'mp4a.40.2' as const,sampleRate:rates[frequencyIndex],numberOfChannels:channels};
}
export function planAacDecode(timeline:FragmentedMediaTimeline,trackId:number):AacDecodePlan{
 if(!Number.isSafeInteger(trackId)||trackId<1)invalid('invalid track ID');
 const samples=timeline.samples(trackId,0,MAX_PACKETS);
 if(!samples.length||timeline.samples(trackId,MAX_PACKETS,1).length)invalid('invalid audio packet window');
 const initial=timeline.configuration(samples[0].generation,trackId);
 if(!initial||initial.handler!=='soun'||initial.codec!=='mp4a'||!initial.configuration)invalid('AAC configuration required');
 const config=aacLcConfiguration(initial.configuration);
 let previousEnd:number|undefined;
 const packets=samples.map((sample,index)=>{
   const track=timeline.configuration(sample.generation,trackId),desc=track?.configuration;
   if(!track||track.codec!=='mp4a'||track.handler!=='soun'||!desc||desc.length!==initial.configuration!.length||!desc.every((b,i)=>b===initial.configuration![i]))invalid('audio configuration switch requires a new decoder epoch');
   if(track.timescale!==config.sampleRate||sample.pts!==sample.dts||sample.duration>1024||sample.duration<1||(index<samples.length-1&&sample.duration!==1024))invalid('unsupported AAC sample clock or duration');
   if(previousEnd!==undefined&&sample.dts!==previousEnd)invalid('noncontiguous AAC decode window');
   previousEnd=sample.dts+sample.duration;
   const timestamp=mediaTimeUs(sample.pts,track.timescale),duration=mediaTimeUs(sample.pts+sample.duration,track.timescale)-timestamp;
   if(!Number.isSafeInteger(duration)||duration<1)invalid('invalid packet duration');
   return {timestamp,duration,data:sample.payload};
 });
 return {...config,description:initial.configuration,startTick:samples[0].pts,packets};
}
