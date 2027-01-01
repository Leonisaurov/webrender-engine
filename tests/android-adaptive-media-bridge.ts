import './android-portable-media-bridge.ts';
import {parseHlsMaster,parseHlsMedia,parseDashManifest,validateManifestAlignment,type ManifestRendition} from '../src/engine/media/portable-adaptive-manifest.ts';
import {parseFragmentedInit,parseFragmentedMedia} from '../src/engine/media/fragmented-iso-bmff.ts';
import {avcCodecString,mediaTimeUs} from '../src/engine/media/fragmented-avc-decode.ts';
const dir='http://127.0.0.1:4187/media/',names=new Set(['adaptive-master.m3u8','adaptive-low.m3u8','adaptive-high.m3u8','adaptive.mpd','adaptive-low.mp4','adaptive-high.mp4']);
class FixedURL{
 readonly origin='http://127.0.0.1:4187';readonly protocol='http:';readonly username='';readonly password='';readonly hash='';readonly href:string;
 constructor(input:string,base?:FixedURL){const name=base===undefined?(input.startsWith(dir)?input.slice(dir.length):''):input;if((base!==undefined&&!(base instanceof FixedURL))||!names.has(name))throw Error('fixed adaptive fixture URL');this.href=dir+name;}
}
(globalThis as any).URL=FixedURL;
const check=(ok:unknown,why:string)=>{if(!ok)throw Error('Native adaptive qualification: '+why);};
const bytes=(s:string)=>{check(s.length>0&&s.length<=2*1024*1024&&s.length%2===0&&/^[0-9a-f]+$/.test(s),'encoded range cap');return Uint8Array.from(s.match(/../g)!,x=>parseInt(x,16));};
function align(r:ManifestRendition[]){const a=validateManifestAlignment(r);check(a.length===2&&a.every((x,i)=>x.width===160&&x.height===96&&x.init===dir+'adaptive-'+(i?'high':'low')+'.mp4'&&!!x.initRange&&x.segments.length===6&&x.segments.every(s=>s.uri===x.init&&!!s.range)),'two fixed aligned same-size renditions');return a;}
(globalThis as any).nativeAdaptiveRoot=(kind:string,raw:string)=>JSON.stringify(kind==='hls'?parseHlsMaster(raw,dir+'adaptive-master.m3u8'):kind==='dash'?align(parseDashManifest(raw,dir+'adaptive.mpd')):(()=>{throw Error('unknown manifest')})());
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
