import {parseFragmentedInit,parseFragmentedMedia} from '../../../src/engine/media/fragmented-iso-bmff.ts';
import {PortablePlaybackClock,presentationIndex} from '../../../src/engine/media/portable-playback-clock.ts';

declare const __auroraLabMonotonicUs:()=>number;
let clock:PortablePlaybackClock|undefined;
let pts:number[]=[];
let rate=0;
const requireLab=(ok:unknown,msg:string)=>{if(!ok)throw new Error('Native media lab: '+msg)};
const us=(ticks:number,scale:number)=>{
 requireLab(Number.isSafeInteger(ticks)&&ticks>=0&&ticks<=10_000_000&&Number.isSafeInteger(scale)&&scale>=1&&scale<=1_000_000,'timestamp outside bounded clip');
 return Math.round(ticks*1_000_000/scale);
};
Object.defineProperty(globalThis,'__auroraMediaPlan',{value:(input:ArrayBuffer)=>{
 requireLab(!clock,'only one admitted clip');
 const bytes=new Uint8Array(input);
 requireLab(bytes.length>0&&bytes.length<=1048576,'encoded limit');
 const init=parseFragmentedInit(bytes),samples=parseFragmentedMedia(bytes,init);
 requireLab((init.tracks.size===1||init.tracks.size===2)&&samples.length<=512,'track/sample limit');
 const tracks=Array.from(init.tracks.values());
 requireLab(tracks.filter(t=>t.handler==='vide').length===tracks.length-1&&tracks.filter(t=>t.handler==='soun').length===1,'one AAC track and optional AVC track');
 const ends:number[]=[];
 const planned=tracks.map(t=>{
   requireLab(!!t.configuration&&t.configuration.length>0&&t.configuration.length<=4096,'codec config');
   const selected=samples.filter(s=>s.trackId===t.id);
   requireLab(selected.length>0&&selected[0].dts===0&&selected[0].keyframe,'zero random access start');
   let end=0;
   const rows=selected.map(s=>{
     requireLab(s.dts===end&&s.pts===s.dts&&s.size<=65536&&s.offset+s.size<=bytes.length,'noncontiguous/bounded baseline sample');
     end=s.dts+s.duration;
     return {...s,ptsUs:us(s.pts,t.timescale)};
   });
   ends.push(us(end,t.timescale));
   if(t.handler==='vide'){
     requireLab(rows.length<=48,'video frame limit');
     pts=rows.map(s=>s.ptsUs);
   }else{
     requireLab(t.timescale===44100,'audio sample rate');
     rate=t.timescale;
   }
   return {id:t.id,handler:t.handler,timescale:t.timescale,description:Array.from(t.configuration!),samples:rows};
 });
 const durationUs=Math.min(...ends);
 requireLab(durationUs>0&&durationUs<=4_000_000,'finite playback duration');
 clock=new PortablePlaybackClock(durationUs,__auroraLabMonotonicUs);
 return JSON.stringify({tracks:planned,durationUs});
}});
Object.defineProperty(globalThis,'__auroraMediaClock',{value:(op:string,target=0)=>{
 requireLab(clock,'not loaded');
 if(op==='play')clock!.play();
 else if(op==='pause')clock!.pause();
 else if(op==='seek')clock!.seek(target);
 else if(op==='dispose')clock!.dispose();
 else requireLab(op==='snapshot','unknown operation');
 const snap=clock!.snapshot();
 return JSON.stringify({...snap,index:pts.length?presentationIndex(pts,snap.positionUs):-1,audioTick:Math.floor(snap.positionUs*rate/1_000_000)});
}});
