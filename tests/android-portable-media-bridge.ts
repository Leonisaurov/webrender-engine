/** Test-only native QuickJS entry. Exact shared demux/timeline/decode/clock
 * modules, no MediaExtractor, platform media parser or browser decoder. */
import {FragmentedMediaTimeline} from '../src/engine/media/fragmented-media-timeline.ts';
import {planAvcDecode,mediaTimeUs} from '../src/engine/media/fragmented-avc-decode.ts';
import {planAacDecode,aacLcConfiguration} from '../src/engine/media/fragmented-aac-decode.ts';
import {PortablePlaybackClock,presentationIndex} from '../src/engine/media/portable-playback-clock.ts';
const hex=(b:Uint8Array)=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const bytes=(s:string)=>{if(s.length>2*1024*1024||s.length%2||!/^[0-9a-f]+$/.test(s))throw Error('bounded hex fixture');return Uint8Array.from(s.match(/../g)!,x=>parseInt(x,16));};
let timeline:FragmentedMediaTimeline|undefined;
let clock:PortablePlaybackClock|undefined,now=0;
(globalThis as any).nativeMediaInit=(s:string)=>{timeline=new FragmentedMediaTimeline(2*1024*1024,512);timeline.setInit(bytes(s));};
(globalThis as any).nativeMediaAppend=(s:string)=>JSON.stringify(timeline!.append(bytes(s)));
(globalThis as any).nativeMediaPlan=()=>{
 const video=planAvcDecode(timeline!,1),audio=planAacDecode(timeline!,2);
 if(video.length!==1||audio.numberOfChannels!==1||audio.sampleRate!==44100)throw Error('unsupported native pilot topology/configuration');
 const v=video[0],vp=v.packets,ap=audio.packets;
 const durationUs=Math.min(vp.at(-1)!.timestamp+vp.at(-1)!.duration,ap.at(-1)!.timestamp+ap.at(-1)!.duration);
 const encode=(p:{timestamp:number;duration:number;data:Uint8Array;type?:string})=>({timestamp:p.timestamp,duration:p.duration,key:p.type==='key',data:hex(p.data)});
 return JSON.stringify({video:{codec:v.codec,description:hex(v.description),packets:vp.map(encode)},audio:{codec:audio.codec,description:hex(audio.description),packets:ap.map(encode),rate:audio.sampleRate},durationUs,validPcm:Math.floor(durationUs*audio.sampleRate/1e6),stats:timeline!.stats});
};
(globalThis as any).nativeMediaRefusals=(s:string)=>{
 let unsupported=false,encrypted=false;
 try{aacLcConfiguration(Uint8Array.of(0x2a,0x08));}catch{unsupported=true;}
 const raw=bytes(s),tag=[0x61,0x76,0x63,0x31];
 // Replace only the actual sample-entry fourcc (last occurrence: compatible
 // brands may also contain avc1), leaving the box structure intact.
 for(let i=raw.length-4;i>=0;i--)if(tag.every((b,j)=>raw[i+j]===b)){raw.set([0x65,0x6e,0x63,0x76],i);break;}
 try{new FragmentedMediaTimeline().setInit(raw);}catch(e){encrypted=String(e).includes('unsupported or encrypted sample description');}
 return JSON.stringify({unsupported,encrypted});
};
(globalThis as any).nativeMediaClock=(duration:number)=>{now=0;clock=new PortablePlaybackClock(duration,()=>now);return JSON.stringify(clock.snapshot());};
(globalThis as any).nativeMediaTick=(operation:string,us:number,target:number,timestamps:number[])=>{
 now=us;let s;
 if(operation==='play')s=clock!.play();else if(operation==='pause')s=clock!.pause();else if(operation==='seek')s=clock!.seek(target);else if(operation==='dispose'){clock!.dispose();s=clock!.snapshot();}else s=clock!.snapshot();
 return JSON.stringify({...s,index:presentationIndex(timestamps,s.positionUs)});
};

import {validatePortableStreamIndex,streamEndTick,locatePortableSeek} from '../src/engine/media/portable-stream-index.ts';
(globalThis as any).nativeIndexValidate=(raw:string)=>{const index=validatePortableStreamIndex(JSON.parse(raw));return JSON.stringify({index,endTick:streamEndTick(index)});};
(globalThis as any).nativeIndexSeek=(raw:string,target:number)=>JSON.stringify(locatePortableSeek(validatePortableStreamIndex(JSON.parse(raw)),target));
