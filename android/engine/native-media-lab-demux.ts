/** Private bundled native media demux entry. Exact shared demux/timeline/decode/clock
 * modules, no MediaExtractor, platform media parser or browser decoder. */
import {FragmentedMediaTimeline} from '../../src/engine/media/fragmented-media-timeline.ts';
import {planAvcDecode,mediaTimeUs} from '../../src/engine/media/fragmented-avc-decode.ts';
import {planAacDecode} from '../../src/engine/media/fragmented-aac-decode.ts';
import {PortablePlaybackClock,presentationIndex} from '../../src/engine/media/portable-playback-clock.ts';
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
(globalThis as any).nativeMediaClock=(duration:number)=>{now=0;clock=new PortablePlaybackClock(duration,()=>now);return JSON.stringify(clock.snapshot());};
(globalThis as any).nativeMediaTick=(operation:string,us:number,target:number,timestamps:number[])=>{
 now=us;let s;
 if(operation==='play')s=clock!.play();else if(operation==='pause')s=clock!.pause();else if(operation==='seek')s=clock!.seek(target);else if(operation==='dispose'){clock!.dispose();s=clock!.snapshot();}else s=clock!.snapshot();
 return JSON.stringify({...s,index:presentationIndex(timestamps,s.positionUs)});
};

import {validatePortableStreamIndex,streamEndTick,locatePortableSeek} from '../../src/engine/media/portable-stream-index.ts';
(globalThis as any).nativeIndexValidate=(raw:string)=>{const index=validatePortableStreamIndex(JSON.parse(raw));return JSON.stringify({index,endTick:streamEndTick(index)});};
(globalThis as any).nativeIndexSeek=(raw:string,target:number)=>JSON.stringify(locatePortableSeek(validatePortableStreamIndex(JSON.parse(raw)),target));

/* Existing shared manifest parser; URL resolution is intentionally narrowed
 * to the four immutable lab assets in this separate native demux runtime.
 * No browser/HTTP request API exists here. */
import {parseHlsMaster,parseHlsMedia,parseDashManifest,validateManifestAlignment,type ManifestRendition} from '../../src/engine/media/portable-adaptive-manifest.ts';
import {parseFragmentedInit,parseFragmentedMedia} from '../../src/engine/media/fragmented-iso-bmff.ts';
import {avcCodecString} from '../../src/engine/media/fragmented-avc-decode.ts';
const labOrigin='https://aurora.local',labDir=labOrigin+'/media-lab/',loopOrigin='http://127.0.0.1:4187',loopDir=loopOrigin+'/media/';
const labNames=new Set(['master.m3u8','media.m3u8','manifest.mpd','program.mp4','adaptive-master.m3u8','adaptive-low.m3u8','adaptive-high.m3u8','adaptive.mpd','adaptive-low.mp4','adaptive-high.mp4']);
class LabManifestURL {
 readonly origin:string;readonly protocol:string;readonly username='';readonly password='';readonly hash='';readonly href:string;
 constructor(input:string,base?:LabManifestURL){
  const dir=base===undefined?(input.startsWith(labDir)?labDir:input.startsWith(loopDir)?loopDir:''):base instanceof LabManifestURL?(base.origin===labOrigin?labDir:base.origin===loopOrigin?loopDir:''):'';
  const name=base===undefined?input.slice(dir.length):input;
  if(!dir||!labNames.has(name))throw Error('Unadmitted fixed media lab URL');
  this.origin=dir===labDir?labOrigin:loopOrigin;this.protocol=dir===labDir?'https:':'http:';this.href=dir+name;
 }
}
(globalThis as any).URL=LabManifestURL;
const check=(ok:unknown,why:string)=>{if(!ok)throw Error('Native manifest: '+why);};
function onlyLab(r:ManifestRendition[]){
 check(r.length===1,'single bundled rendition only');const x=r[0];
 check(x.width===160&&x.height===96&&x.segments.length===6&&(x.init===labDir+'program.mp4'||x.init===loopDir+'program.mp4')&&!!x.initRange&&x.segments.every(s=>s.uri===x.init&&!!s.range),'fixed lab topology/ranges');
 return x;
}
(globalThis as any).nativeManifestRoot=(kind:string,raw:string)=>{
 const dir=kind.startsWith('http-')?loopDir:labDir;
 if(kind==='hls'||kind==='http-hls'){const m=parseHlsMaster(raw,dir+'master.m3u8');check(m.length===1&&m[0].playlist===dir+'media.m3u8','single lab playlist');return JSON.stringify(m[0]);}
 if(kind==='dash'||kind==='http-dash')return JSON.stringify(onlyLab(parseDashManifest(raw,dir+'manifest.mpd')));
 throw Error('Unsupported bundled manifest kind');
};
(globalThis as any).nativeManifestMedia=(raw:string,master:string)=>JSON.stringify(onlyLab(validateManifestAlignment([parseHlsMedia(raw,JSON.parse(master))])));
(globalThis as any).nativeManifestObserve=(raw:string,i:number,initHex:string,fragmentHex:string)=>{
 const r=onlyLab([JSON.parse(raw)]),entry=r.segments[i];check(!!entry,'segment index');
 const info=parseFragmentedInit(bytes(initHex)),v=info.tracks.get(1),a=info.tracks.get(2);
 if(info.tracks.size!==2||v?.handler!=='vide'||a?.handler!=='soun'||!v.configuration||!a.configuration||avcCodecString(v.configuration)!==r.codec||a.configuration[0]>>3!==2||a.timescale!==44100)throw Error('Advertised AVC/AAC-LC codec mismatch');
 const samples=parseFragmentedMedia(bytes(fragmentHex),info),vs=samples.filter(s=>s.trackId===1),audios=samples.filter(s=>s.trackId===2);
 check(vs.length>0&&vs.length<=20&&audios.length>0&&audios.length<=50&&vs[0].keyframe,'bounded independent muxed segment');
 const videoStartUs=Math.min(...vs.map(s=>mediaTimeUs(s.pts,v.timescale))),videoEndUs=Math.max(...vs.map(s=>mediaTimeUs(s.pts+s.duration,v.timescale))),audioStartTick=audios[0].dts,audioEndTick=audios.at(-1)!.dts+audios.at(-1)!.duration;
 const begin=r.segments.slice(0,i).reduce((n,s)=>n+s.durationUs,0),end=begin+entry.durationUs;
 check(Math.abs(videoStartUs-begin)<=100000&&Math.abs(videoEndUs-end)<=100000&&Math.abs(mediaTimeUs(audioStartTick,a.timescale)-begin)<=100000&&Math.abs(mediaTimeUs(audioEndTick,a.timescale)-end)<=100000,'advertised/actual timeline mismatch');
 return JSON.stringify({init:r.init,uri:entry.uri,initRange:r.initRange,range:entry.range,videoStartUs,videoEndUs,audioStartTick,audioEndTick});
};

function align(r:ManifestRendition[]){const a=validateManifestAlignment(r);check(a.length===2&&a.every((x,i)=>x.width===160&&x.height===96&&x.init===loopDir+'adaptive-'+(i?'high':'low')+'.mp4'&&!!x.initRange&&x.segments.length===6&&x.segments.every(s=>s.uri===x.init&&!!s.range)),'two fixed aligned same-size renditions');return a;}
(globalThis as any).nativeAdaptiveRoot=(kind:string,raw:string)=>JSON.stringify(kind==='hls'?parseHlsMaster(raw,loopDir+'adaptive-master.m3u8'):kind==='dash'?align(parseDashManifest(raw,loopDir+'adaptive.mpd')):(()=>{throw Error('unknown manifest')})());
(globalThis as any).nativeAdaptiveMedia=(raw:string,master:string)=>JSON.stringify(parseHlsMedia(raw,JSON.parse(master)));
(globalThis as any).nativeAdaptiveAlign=(raw:string)=>JSON.stringify(align(JSON.parse(raw)));
(globalThis as any).nativeAdaptiveObserve=(raw:string,i:number,initHex:string,fragmentHex:string)=>{
 const r:ManifestRendition=JSON.parse(raw),entry=r.segments[i];check(!!entry,'segment index');
 const info=parseFragmentedInit(bytes(initHex)),v=info.tracks.get(1),a=info.tracks.get(2);
 if(info.tracks.size!==2||v?.handler!=='vide'||a?.handler!=='soun'||!v.configuration||!a.configuration||avcCodecString(v.configuration)!==r.codec||a.configuration[0]>>3!==2||a.timescale!==44100)throw Error('adaptive advertised codec mismatch');
 const ss=parseFragmentedMedia(bytes(fragmentHex),info),vs=ss.filter(s=>s.trackId===1),audios=ss.filter(s=>s.trackId===2);
 check(vs.length>0&&vs.length<=20&&audios.length>0&&audios.length<=50&&vs[0].keyframe,'verified independent random access');
 const videoStartUs=Math.min(...vs.map(s=>mediaTimeUs(s.pts,v.timescale))),videoEndUs=Math.max(...vs.map(s=>mediaTimeUs(s.pts+s.duration,v.timescale))),audioStartTick=audios[0].dts,audioEndTick=audios.at(-1)!.dts+audios.at(-1)!.duration;
 const begin=r.segments.slice(0,i).reduce((n,s)=>n+s.durationUs,0),end=begin+entry.durationUs;
 check(Math.abs(videoStartUs-begin)<=100000&&Math.abs(videoEndUs-end)<=100000&&Math.abs(mediaTimeUs(audioStartTick,a.timescale)-begin)<=100000&&Math.abs(mediaTimeUs(audioEndTick,a.timescale)-end)<=100000,'actual advertised timing mismatch');
 return JSON.stringify({videoStartUs,videoEndUs,audioStartTick,audioEndTick});
};
