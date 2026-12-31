/** Portable finite-window playback state. The caller supplies one monotonic
 * clock (audio rendering clock when available); integer microseconds only.
 * No decoder, audio or display API dependencies.
 */
export type PlaybackState='paused'|'playing'|'ended'|'disposed';
export type PlaybackSnapshot=Readonly<{state:PlaybackState;positionUs:number;durationUs:number}>;
function checked(value:number,description:string){if(!Number.isSafeInteger(value)||value<0)throw new RangeError('Playback '+description);return value;}
export class PortablePlaybackClock{
 private state:PlaybackState='paused';
 private position=0;private anchorTime=0;private anchorPosition=0;private lastTime=-1;
 readonly durationUs:number;private readonly now:()=>number;
 constructor(durationUs:number,now:()=>number){this.now=now;this.durationUs=checked(durationUs,'duration');if(!durationUs)throw new RangeError('Empty playback window');}
 private sampleTime(){const t=checked(this.now(),'clock time');if(t<this.lastTime)throw new RangeError('Playback clock moved backwards');this.lastTime=t;return t;}
 private alive(){if(this.state==='disposed')throw new Error('Playback disposed');}
 private update(t:number){if(this.state==='playing'){
   this.position=Math.min(this.durationUs,this.anchorPosition+Math.max(0,t-this.anchorTime));
   if(this.position===this.durationUs)this.state='ended';
 }}
 snapshot():PlaybackSnapshot{
   if(this.state!=='disposed')this.update(this.sampleTime());
   return {state:this.state,positionUs:this.position,durationUs:this.durationUs};
 }
 play(startUs?:number):PlaybackSnapshot{
   this.alive();const now=this.sampleTime();this.update(now);
   if(this.state==='playing')return this.snapshot();
   const start=checked(startUs??now,'start time');if(start<now)throw new RangeError('Playback start is in the past');
   if(this.state==='ended')this.position=0;
   this.anchorPosition=this.position;this.anchorTime=start;this.state='playing';return this.snapshot();
 }
 pause():PlaybackSnapshot{
   this.alive();this.update(this.sampleTime());if(this.state==='playing')this.state='paused';return this.snapshot();
 }
 seek(positionUs:number,startUs?:number):PlaybackSnapshot{
   this.alive();if(!Number.isSafeInteger(positionUs))throw new RangeError('Playback seek position');
   const now=this.sampleTime();this.update(now);const resume=this.state==='playing';
   const start=checked(startUs??now,'seek start time');if(resume&&start<now)throw new RangeError('Playback seek start is in the past');
   this.position=Math.max(0,Math.min(this.durationUs,positionUs));
   this.anchorPosition=this.position;this.anchorTime=start;
   this.state=this.position===this.durationUs?'ended':resume?'playing':'paused';
   return this.snapshot();
 }
 dispose(){if(this.state!=='disposed'){this.update(this.sampleTime());this.state='disposed';}}
}
/** Last presentation timestamp at or before current media time (or -1).
 * The list is validated when a decoded window is admitted, not per frame.
 */
export function presentationIndex(timestamps:readonly number[],positionUs:number):number{
 let lo=0,hi=timestamps.length;while(lo<hi){const mid=lo+((hi-lo)>>1);if(timestamps[mid]<=positionUs)lo=mid+1;else hi=mid;}return lo-1;
}
