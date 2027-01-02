import {parseFragmentedInit,parseFragmentedMedia} from '../../../src/engine/media/fragmented-iso-bmff.ts';
import {PortablePlaybackClock,presentationIndex} from '../../../src/engine/media/portable-playback-clock.ts';

declare const __auroraLabMonotonicUs:()=>number;
let clock:PortablePlaybackClock|undefined;
let pts:number[]=[];
let rate=0;
let progressive=false, finalWindow=false, desiredPlaying=false;
let feedInit:ReturnType<typeof parseFragmentedInit>|undefined;
const trackEnd=new Map<number,number>();let totalSamples=0;
const requireLab=(ok:unknown,msg:string)=>{if(!ok)throw new Error('Native media lab: '+msg)};
const us=(ticks:number,scale:number)=>{
 requireLab(Number.isSafeInteger(ticks)&&ticks>=0&&ticks<=10_000_000&&Number.isSafeInteger(scale)&&scale>=1&&scale<=1_000_000,'timestamp outside bounded clip');
 return Math.round(ticks*1_000_000/scale);
};
const planFragment=(bytes:Uint8Array,init:ReturnType<typeof parseFragmentedInit>,final:boolean)=>{
 requireLab((!clock||progressive&&!finalWindow)&&bytes.length>0&&bytes.length<=1048576,'encoded limit');
 const samples=parseFragmentedMedia(bytes,init);totalSamples+=samples.length;
 requireLab((init.tracks.size===1||init.tracks.size===2)&&totalSamples<=512,'track/sample limit');
 const tracks=Array.from(init.tracks.values());
 requireLab(tracks.filter(t=>t.handler==='vide').length===tracks.length-1&&tracks.filter(t=>t.handler==='soun').length===1,'one AAC track and optional AVC track');
 const ends:number[]=[];
 const planned=tracks.map(t=>{
   requireLab(!!t.configuration&&t.configuration.length>0&&t.configuration.length<=4096,'codec config');
   const selected=samples.filter(s=>s.trackId===t.id);
   let end=trackEnd.get(t.id)??0;
   requireLab(selected.length>0&&selected[0].dts===end&&(end!==0||selected[0].keyframe),'contiguous random access start');
   const rows=selected.map(s=>{
     requireLab(s.dts===end&&s.pts===s.dts&&s.size<=65536&&s.offset+s.size<=bytes.length,'noncontiguous/bounded baseline sample');
     end=s.dts+s.duration;
     return {...s,ptsUs:us(s.pts,t.timescale)};
   });
   trackEnd.set(t.id,end);ends.push(us(end,t.timescale));
   if(t.handler==='vide'){
     requireLab(pts.length+rows.length<=48,'video frame limit');
     pts.push(...rows.map(s=>s.ptsUs));
   }else{
     requireLab(t.timescale===44100,'audio sample rate');
     rate=t.timescale;
   }
   return {id:t.id,handler:t.handler,timescale:t.timescale,description:Array.from(t.configuration!),samples:rows};
 });
 const durationUs=Math.min(...ends);
 requireLab(durationUs>0&&durationUs<=4_000_000,'finite playback duration');
 if(final||progressive){
   const previous=clock?.snapshot();
   clock=new PortablePlaybackClock(durationUs,__auroraLabMonotonicUs);
   if(previous){clock.seek(previous.positionUs);if(desiredPlaying)clock.play();}
   finalWindow=final;
 }
 return JSON.stringify({tracks:planned,durationUs});
};
Object.defineProperty(globalThis,'__auroraMediaPlan',{value:(input:ArrayBuffer)=>{const bytes=new Uint8Array(input);return planFragment(bytes,parseFragmentedInit(bytes),true);}});
Object.defineProperty(globalThis,'__auroraMediaFeedInit',{value:(input:ArrayBuffer,streaming=false)=>{requireLab(!feedInit&&!clock,'single feed initialization');progressive=streaming;feedInit=parseFragmentedInit(new Uint8Array(input));return JSON.stringify({tracks:feedInit.tracks.size});}});
Object.defineProperty(globalThis,'__auroraMediaFeedFragment',{value:(input:ArrayBuffer,final:boolean)=>{requireLab(feedInit,'missing initialization');return planFragment(new Uint8Array(input),feedInit!,final);}});
Object.defineProperty(globalThis,'__auroraMediaClock',{value:(op:string,target=0)=>{
 requireLab(clock,'not loaded');
 if(op==='play'){desiredPlaying=true;if(!progressive||finalWindow||clock!.snapshot().state!=='ended')clock!.play();}
 else if(op==='pause'){desiredPlaying=false;clock!.pause();}
 else if(op==='seek')clock!.seek(target);
 else if(op==='dispose'){desiredPlaying=false;clock!.dispose();}
 else requireLab(op==='snapshot','unknown operation');
 const snap=clock!.snapshot();
 const waiting=progressive&&!finalWindow&&desiredPlaying&&snap.state==='ended';
 const state=progressive&&!finalWindow&&snap.state==='ended'?(desiredPlaying?'playing':'paused'):snap.state;
 return JSON.stringify({...snap,state,waiting,final:!progressive||finalWindow,index:pts.length?presentationIndex(pts,snap.positionUs):-1,audioTick:Math.floor(snap.positionUs*rate/1_000_000)});
}});
