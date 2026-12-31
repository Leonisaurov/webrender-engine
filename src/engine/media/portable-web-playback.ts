/** Experimental finite, predecoded fMP4 playback on a platform audio clock.
 * No MediaSource/HTMLMediaElement. Timeline and decode semantics belong to
 * Aurora. This adapter uses Web Audio only for PCM output and Canvas for
 * presentation. Strict small-window budgets; not a live/long-stream player.
 */
import type {FragmentedMediaTimeline} from './fragmented-media-timeline.ts';
import {mediaTimeUs,planAvcDecode} from './fragmented-avc-decode.ts';
import {planAacDecode} from './fragmented-aac-decode.ts';
import {decodeAvcBatches} from './webcodecs-avc-adapter.ts';
import {decodeAacPlan} from './webcodecs-aac-adapter.ts';
import {PortablePlaybackClock,presentationIndex} from './portable-playback-clock.ts';
const MAX_WINDOW_US=10_000_000,MAX_FRAMES=180,MAX_DECODED_PIXELS=16_000_000;
type FrameRecord={frame:VideoFrame;generation:number;timestamp:number};
type Presentation={timestampUs:number;generation:number;width:number;height:number;clockUs:number};
export class PortableWebPlayback {
 private readonly clock:PortablePlaybackClock;
 private readonly timestamps:number[];
 private readonly audio:AudioContext;
 private readonly analyser:AnalyserNode;
 private buffer:AudioBuffer|null;
 private frames:FrameRecord[];
 private ctx:CanvasRenderingContext2D;
 private source:AudioBufferSourceNode|null=null;
 private animation:number|null=null;
 private lastIndex=-1;private lastPresentation:Presentation|null=null;private presented=0;private maxPresentationDelayUs=0;
 private disposed=false;
 private constructor(audio:AudioContext,buffer:AudioBuffer,frames:FrameRecord[],canvas:HTMLCanvasElement,durationUs:number,readonly decodedAudioSamples:number,readonly validAudioSamples:number){
   const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas 2D unavailable');
   this.audio=audio;this.buffer=buffer;this.frames=frames;this.ctx=ctx;this.timestamps=frames.map(f=>f.timestamp);
   this.clock=new PortablePlaybackClock(durationUs,()=>Math.round(audio.currentTime*1e6));
   this.analyser=audio.createAnalyser();this.analyser.fftSize=2048;this.analyser.connect(audio.destination);
   this.render();
 }
 static async prepare(timeline:FragmentedMediaTimeline,canvas:HTMLCanvasElement,videoId=1,audioId=2,signal?:AbortSignal){
   const video=planAvcDecode(timeline,videoId),audioPlan=planAacDecode(timeline,audioId);
   const packets=video.flatMap(b=>b.packets),videoEnd=Math.max(...packets.map(p=>p.timestamp+p.duration));
   const ranges=timeline.buffered();
   const audioSamples=timeline.samples(audioId,0,512);
   const validAudioSamples=audioSamples.reduce((n,s)=>n+s.duration,0);
   if(audioPlan.startTick!==0||packets[0].timestamp!==0||ranges.length!==1||ranges[0][0]!==0||packets.length>MAX_FRAMES)throw new RangeError('Playback requires one zero-based finite A/V window');
   // Decode timeline already validated audio ticks in sample-rate units.
   // Quantize the shared presentation end down to complete PCM samples and
   // discard the padded last AAC packet tail, never extend the media window.
   const requestedUs=Math.min(Math.round(ranges[0][1]*1e6),videoEnd,mediaTimeUs(validAudioSamples,audioPlan.sampleRate));
   if(requestedUs<1||requestedUs>MAX_WINDOW_US)throw new RangeError('Playback duration budget exceeded');
   const outputSamples=Math.min(validAudioSamples,Math.floor(requestedUs*audioPlan.sampleRate/1e6));
   if(outputSamples<1)throw new RangeError('Empty playback PCM');
   const durationUs=mediaTimeUs(outputSamples,audioPlan.sampleRate);
   const frames:FrameRecord[]=[];let pixels=0,context:AudioContext|undefined;
   try{
     await decodeAvcBatches(video,(frame,generation)=>{
       pixels+=frame.codedWidth*frame.codedHeight;
       if(frames.length>=MAX_FRAMES||pixels>MAX_DECODED_PIXELS)throw new RangeError('Predecoded frame budget exceeded');
       frames.push({frame:frame.clone(),generation,timestamp:frame.timestamp});
     },signal);
     if(!frames.length)throw new Error('No decoded video frames');
     frames.sort((a,b)=>a.timestamp-b.timestamp);
     if(frames[0].timestamp!==0||frames.some((f,i)=>i>0&&f.timestamp<=frames[i-1].timestamp))throw new RangeError('Invalid presentation timestamps');
     signal?.throwIfAborted();
     context=new AudioContext({sampleRate:audioPlan.sampleRate});
     const buffer=context.createBuffer(audioPlan.numberOfChannels,outputSamples,audioPlan.sampleRate);
     let offset=0;
     const audioStats=await decodeAacPlan(audioPlan,(data)=>{
       const count=Math.min(data.numberOfFrames,outputSamples-offset);
       if(count<=0)return;
       for(let channel=0;channel<audioPlan.numberOfChannels;channel++){
         const scratch=new Float32Array(data.numberOfFrames);data.copyTo(scratch,{planeIndex:channel,format:'f32-planar'});
         buffer.getChannelData(channel).set(scratch.subarray(0,count),offset);
       }
       offset+=count;
     },signal);
     if(offset!==outputSamples||audioStats.samples<validAudioSamples)throw new Error('Incomplete decoded PCM window');
     signal?.throwIfAborted();
     return new PortableWebPlayback(context,buffer,frames,canvas,durationUs,audioStats.samples,validAudioSamples);
   }catch(e){for(const record of frames)record.frame.close();if(context&&context.state!=='closed')await context.close();throw e;}
 }
 private alive(){if(this.disposed)throw new Error('Playback disposed');}
 async resumeAudio(){this.alive();await this.audio.resume();this.alive();}
 get status(){return {...this.clock.snapshot(),frame:this.lastPresentation,framesHeld:this.frames.length,pcmSamples:this.buffer?.length??0,decodedAudioSamples:this.decodedAudioSamples,validAudioSamples:this.validAudioSamples,presented:this.presented,maxPresentationDelayUs:this.maxPresentationDelayUs,audioState:this.audio.state,sourceActive:this.source!==null};}
 /** A copy for diagnostic verification, not the mutable playback buffer. */
 copyPcm(channel=0){this.alive();if(!this.buffer)throw new Error('No PCM');return new Float32Array(this.buffer.getChannelData(channel));}
 audioRms(){this.alive();const data=new Float32Array(this.analyser.fftSize);this.analyser.getFloatTimeDomainData(data);return Math.sqrt(data.reduce((v,x)=>v+x*x,0)/data.length);}
 private stopSource(){const s=this.source;this.source=null;if(s){s.onended=null;try{s.stop();}catch{}s.disconnect();}}
 private cancelAnimation(){if(this.animation!==null){cancelAnimationFrame(this.animation);this.animation=null;}}
 private render(){
   const state=this.clock.snapshot(),index=presentationIndex(this.timestamps,state.positionUs);
   if(index>=0&&index!==this.lastIndex){
     const rec=this.frames[index];this.ctx.drawImage(rec.frame,0,0,this.ctx.canvas.width,this.ctx.canvas.height);
     this.lastIndex=index;this.lastPresentation={timestampUs:rec.timestamp,generation:rec.generation,width:rec.frame.displayWidth,height:rec.frame.displayHeight,clockUs:state.positionUs};
     this.presented++;if(state.state==='playing')this.maxPresentationDelayUs=Math.max(this.maxPresentationDelayUs,state.positionUs-rec.timestamp);
   }
   if(state.state==='ended'){this.stopSource();this.cancelAnimation();}
 }
 private animate(){
   if(this.animation!==null||this.clock.snapshot().state!=='playing')return;
   this.animation=requestAnimationFrame(()=>{this.animation=null;if(this.disposed)return;this.render();this.animate();});
 }
 private schedule(positionUs:number,whenUs:number){
   if(!this.buffer)throw new Error('No PCM');
   const s=this.audio.createBufferSource();s.buffer=this.buffer;s.connect(this.analyser);
   s.onended=()=>{if(this.source===s){this.source=null;s.disconnect();this.render();}};
   try{s.start(whenUs/1e6,positionUs/1e6);this.source=s;}catch(e){s.disconnect();throw e;}
 }
 private futureTime(){return Math.round(this.audio.currentTime*1e6)+40_000;}
 play(){
   this.alive();if(this.audio.state!=='running')throw new Error('Resume the audio context from a user gesture first');
   const before=this.clock.snapshot();if(before.state==='playing')return;
   this.stopSource();const when=this.futureTime();const state=this.clock.play(when);
   try{this.schedule(state.positionUs,when);}catch(e){this.clock.pause();throw e;}
   this.render();this.animate();
 }
 pause(){
   this.alive();this.clock.pause();this.stopSource();this.cancelAnimation();this.render();
 }
 seek(positionUs:number){
   this.alive();if(!Number.isSafeInteger(positionUs))throw new RangeError('Playback seek position');
   const when=this.futureTime(),state=this.clock.seek(positionUs,when);
   this.stopSource();this.cancelAnimation();
   if(state.state==='playing'){try{this.schedule(state.positionUs,when);}catch(e){this.clock.pause();throw e;}}
   this.render();this.animate();
 }
 async dispose(){
   if(this.disposed)return;this.disposed=true;this.clock.dispose();this.cancelAnimation();this.stopSource();this.analyser.disconnect();
   for(const record of this.frames)record.frame.close();this.frames=[];this.timestamps.length=0;this.buffer=null;
   if(this.audio.state!=='closed')await this.audio.close();
 }
}
