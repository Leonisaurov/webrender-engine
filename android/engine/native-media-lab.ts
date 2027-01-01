/** Experimental Android-private bundled MediaBackend binding. Ordinary Android documents have no factory. Real MediaSession calls this interface; only Java host polls
 * command/snapshot channel. No raw native objects exposed to guest. */
import type {MediaBackend,MediaBackendFactory,MediaPlayback,MediaFrame} from '../../src/engine/media/backend.ts';
const PAGE='https://aurora.local/media-lab.html',INDEX='https://aurora.local/media-lab/index.json';
type Op='load'|'play'|'pause'|'seek'|'dispose';
type Command={id:number;document:number;seek:number;op:Op;url?:string;target?:number};
type Frame={handle:string;width:number;height:number;document:number;seek:number;ptsUs:number};
type State={id?:number;document:number;seek:number;position:number;duration:number;paused:boolean;ended:boolean;ready:boolean;frame?:Frame;events?:string[]};
let documentEpoch=0,serial=0,owned=false,activation=false,session:ProbeBackend|undefined,ownedSource=INDEX;
const commands:Command[]=[];
const events:string[]=[];
const emptyRanges={length:0,start(_i:number){throw new RangeError('empty TimeRanges');},end(_i:number){throw new RangeError('empty TimeRanges');}} as TimeRanges;
const check=(ok:unknown,reason:string)=>{if(!ok)throw new Error('Private media probe: '+reason);};
function queue(op:Op,document:number,seek:number,extra:Partial<Command>={}){
 check(commands.length<16,'command budget');const id=++serial;commands.push({id,document,seek,op,...extra});return id;
}
class ProbeBackend implements MediaBackend {
 readonly media:MediaPlayback; private listeners=new Map<string,Set<EventListener>>();
 private pending=new Map<number,{resolve:()=>void;reject:(e:Error)=>void}>();
 private disposed=false;private seekEpoch=1;private loadGrant=false;private source='';
 private state:State;
 private frameState?:Frame;
 constructor(private readonly document:number){
  this.state={document,seek:1,position:0,duration:NaN,paused:true,ended:false,ready:false};
  const b=this;
  this.media={
   get src(){return b.source;},set src(v){b.source=v;},
   get currentTime(){return b.state.position;},set currentTime(v){b.requestSeek(v);},
   get duration(){return b.state.duration;},playbackRate:1,defaultPlaybackRate:1,volume:1,
   get paused(){return b.state.paused;},get ended(){return b.state.ended;},get seeking(){return b.state.seek!==b.seekEpoch;},
   get readyState(){return b.state.ready?2:0;},get networkState(){return b.state.ready?1:0;},
   muted:false,defaultMuted:false,loop:false,autoplay:false,
   buffered:emptyRanges,seekable:emptyRanges,played:emptyRanges,error:null,
   play(){return b.play();},pause(){b.pause();},canPlayType(type){return type==='video/mp4'?'maybe':'';},
   addEventListener(name,listener){const s=b.listeners.get(name)??new Set();s.add(listener);b.listeners.set(name,s);},
   removeEventListener(name,listener){b.listeners.get(name)?.delete(listener);}
  };
 }
 private alive(){check(!this.disposed&&this.document===documentEpoch&&owned,'stale document');}
 private send(op:Op,extra:Partial<Command>={}){
  this.alive();check(this.pending.size<8,'pending command budget');const id=queue(op,this.document,this.seekEpoch,extra);
  return new Promise<void>((resolve,reject)=>{this.pending.set(id,{resolve,reject});});
 }
 private emit(name:string){if(this.disposed)return;if(events.length>=128)events.shift();events.push(name);for(const fn of this.listeners.get(name)??[])fn({type:name} as Event);}
 async load(url:string,signal:AbortSignal){
  this.alive();check(url===ownedSource&&!signal.aborted,'unadmitted source');this.source=url;
  this.loadGrant=activation;this.emit('loadstart');
  const abort=()=>this.dispose();signal.addEventListener('abort',abort,{once:true});
  try{await this.send('load',{url});}finally{signal.removeEventListener('abort',abort);}
 }
 private play(){
  this.alive();if(!activation&&!this.loadGrant)return Promise.reject(new Error('Trusted native activation required'));
  this.loadGrant=false;return this.send('play');
 }
 private pause(){this.alive();if(!activation)return;void this.send('pause').catch(()=>{});}
 private requestSeek(value:number){
  this.alive();if(!activation||!Number.isFinite(value)||value<0||value>=this.state.duration)return;
  this.seekEpoch++;this.frameState=undefined;this.emit('seeking');void this.send('seek',{target:Math.round(value*1e6)}).catch(()=>{});
 }
 get width(){return this.state.ready?160:0;}
 get height(){return this.state.ready?96:0;}
 get frame():MediaFrame|null{
  const f=this.frameState;if(!f||this.disposed||f.seek!==this.seekEpoch||f.document!==documentEpoch)return null;
  const privateSource=Object.freeze({__auroraAndroidImageId:f.handle,naturalWidth:f.width,naturalHeight:f.height});
  return {width:f.width,height:f.height,paint(ctx,x,y,w,h){ctx.drawImage(privateSource as any,x,y,w,h);}};
 }
 apply(s:State){
  if(this.disposed||s.document!==this.document||s.document!==documentEpoch||s.seek!==this.seekEpoch)return false;
  check(Number.isFinite(s.position)&&s.position>=0&&Number.isFinite(s.duration)&&s.duration>0&&s.position<=s.duration,'snapshot time');
  if(s.frame){
   const f=s.frame;check(/^aurora-media-lab:[0-9a-f]{60}$/.test(f.handle)&&f.document===this.document&&f.seek===this.seekEpoch&&f.width===160&&f.height===96&&Number.isSafeInteger(f.ptsUs)&&f.ptsUs>=0&&f.ptsUs<=Math.round(s.position*1e6)+1,'frame descriptor');
   this.frameState=Object.freeze({...f});
  }
  this.state=s;
  if(s.events)for(const name of s.events){check(['loadedmetadata','canplay','play','playing','pause','seeked','waiting','timeupdate','ended'].includes(name),'event type');this.emit(name);}
  if(s.id){const p=this.pending.get(s.id);if(p){this.pending.delete(s.id);p.resolve();}}
  return true;
 }
 applyWorker(s:State):'applied'|'superseded'|'foreign'{
  // An actual physical scrub can advance the renderer seek epoch while
  // an earlier worker pump is completing. Retire its reply without any
  // old state, event, frame or successful pending-command continuation.
  if(this.disposed||!owned||s.document!==this.document||s.document!==documentEpoch||!Number.isSafeInteger(s.seek)||s.seek<1)return 'foreign';
  if(s.seek<this.seekEpoch){if(s.id){const p=this.pending.get(s.id);if(p){this.pending.delete(s.id);p.reject(new Error('Superseded media seek epoch'));}}return 'superseded';}
  return this.apply(s)?'applied':'foreign';
 }
 dispose(){if(this.disposed)return;this.disposed=true;this.frameState=undefined;this.loadGrant=false;
  for(const p of this.pending.values())p.reject(new Error('Disposed native media generation'));this.pending.clear();this.listeners.clear();
  queue('dispose',this.document,this.seekEpoch);
 }
}
export function probeDocument(url:string,admitted=false,kind='indexed'){documentEpoch++;owned=admitted&&url===PAGE&&['indexed','hls','dash','http-hls','http-dash','http-adaptive-hls','http-adaptive-dash'].includes(kind);ownedSource=kind==='http-adaptive-hls'?'https://aurora.local/media-lab/adaptive-master.m3u8':kind==='http-adaptive-dash'?'https://aurora.local/media-lab/adaptive.mpd':kind==='http-hls'?'https://aurora.local/media-lab/http-master.m3u8':kind==='http-dash'?'https://aurora.local/media-lab/http-manifest.mpd':kind==='hls'?'https://aurora.local/media-lab/master.m3u8':kind==='dash'?'https://aurora.local/media-lab/manifest.mpd':INDEX;session=undefined;commands.length=0;events.length=0;return documentEpoch;}
export const probeFactory:MediaBackendFactory=kind=>{check(owned&&kind==='video'&&!session,'only one owned video');return session=new ProbeBackend(documentEpoch);};
export const probeChannel=Object.freeze({
 document:probeDocument,
 // Host wrapper only calls this around an actual native touch.
 gesture<T>(fn:()=>T):T{check(!activation,'nested activation');activation=true;try{return fn();}finally{activation=false;}},
 pull(){return JSON.stringify(commands.splice(0));},
 apply(raw:string){return session?.apply(JSON.parse(raw))??false;},
 applyWorker(raw:string){return session?.applyWorker(JSON.parse(raw))??"foreign";},
 state(){return JSON.stringify({document:documentEpoch,events:events.slice(),queued:commands.length,hasFrame:!!session?.frame,position:session?.media.currentTime??0,paused:session?.media.paused??true,ready:session?.media.readyState??0});},
 syntheticPlay(){if(!session)return Promise.resolve('no-session');return session.media.play().then(()=> 'accepted',()=> 'blocked');}
});
