/* Native normal-page experimental adapter. Admission is supplied by the
 * privileged C owner, not page markup, and no guest API is granted. */
import type { MediaBackend, MediaBackendFactory, MediaPlayback, MediaFrame } from '../../src/engine/media/backend';
import { androidHttpOrigin, resolveAndroidResourceUrl } from '../../android/engine/http-origin';
export type NativeMediaAdmission={document:string,source:string,origin:string,kind:'audio'|'video'};
export type NativeHost = (op:string, argument?:number|string)=>string;
type Snapshot = {state:'paused'|'playing'|'ended',positionUs:number,durationUs:number,index:number,waiting?:boolean,final?:boolean};
const IMAGE_ID='aurora-native-media-fixture';
class NativeBoundedMediaBackend implements MediaBackend {
  private snap:Snapshot|null=null;
  private dead=false;
  private volumePpm=1000000;
  private mutedState=false;
  private readonly listeners=new Map<string,Set<EventListener>>();
  readonly media:MediaPlayback;
  constructor(private readonly native:NativeHost, private readonly kind:'audio'|'video',private readonly approved?:NativeMediaAdmission){
    const self=this;
    const media={
      src:'', playbackRate:1, defaultPlaybackRate:1,
      seeking:false, defaultMuted:false,loop:false,autoplay:false,
      get volume(){return self.volumePpm/1e6},
      set volume(value:number){if(!Number.isFinite(value)||value<0||value>1)throw new RangeError('Volume outside [0,1]');const ppm=Math.round(value*1e6);if(ppm===self.volumePpm)return;if(self.snap)self.apply('volume',ppm);self.volumePpm=ppm;self.emit('volumechange');},
      get muted(){return self.mutedState},
      set muted(value:boolean){const flag=!!value;if(flag===self.mutedState)return;if(self.snap)self.apply('muted',flag?1:0);self.mutedState=flag;self.emit('volumechange');},
      get currentTime(){self.sync();return (self.snap?.positionUs??0)/1e6},
      set currentTime(t:number){if(self.snap&&Number.isFinite(t)){self.emit('seeking');self.apply('seek',Math.round(Math.max(0,Math.min(t,self.snap.durationUs/1e6))*1e6));self.emit('seeked');self.emit('timeupdate');}},
      get duration(){return self.snap?self.snap.durationUs/1e6:NaN},
      get paused(){return self.snap?.state!=='playing'},
      get ended(){return self.snap?.state==='ended'},
      get readyState(){return self.snap?(self.snap.waiting?2:self.snap.final===false?3:4):0},
      get networkState(){return self.snap?(self.snap.final===false?2:1):0},
      get buffered(){return self.ranges()},get seekable(){return self.ranges()},get played(){return self.ranges(false)},
      async play(){if(!self.snap||self.dead)throw new Error('Native media not ready');const old=self.snap.state;self.apply('play');if(old!=='playing'){self.emit('play');self.emit('playing');}},
      pause(){if(self.snap?.state==='playing'){self.apply('pause');self.emit('pause');}},
      canPlayType(type:string){return (self.kind==='video'?/^video\/mp4(?:;|$)/i:/^audio\/mp4(?:;|$)/i).test(type)?'probably':''},
      addEventListener(name:string,listener:EventListener){let group=self.listeners.get(name);if(!group)self.listeners.set(name,group=new Set());group.add(listener)},
      removeEventListener(name:string,listener:EventListener){self.listeners.get(name)?.delete(listener)}
    };
    // Playback-rate conversion is still unsupported; no fabricated rate.
    for(const [name,value] of [['playbackRate',1],['defaultPlaybackRate',1]] as const)
      Object.defineProperty(media,name,{enumerable:true,get:()=>value,set:(v:unknown)=>{if(v!==value)self.native('unsupported',name)}});
    this.media=media;
  }
  private ranges(valid=true):TimeRanges{
    const duration=this.snap?.durationUs;
    return {length:valid&&duration!==undefined?1:0,start(i){if(i!==0||!valid||duration===undefined)throw new RangeError();return 0},end(i){if(i!==0||!valid||duration===undefined)throw new RangeError();return duration/1e6}};
  }
  private emit(name:string){
    if(this.dead)return;
    for(const listener of this.listeners.get(name)??[])listener({type:name} as Event);
  }
  private apply(op:string,target=0){
    if(this.dead)throw new Error('Native media disposed');
    const old=this.snap;
    const next=JSON.parse(this.native(op,target)) as Snapshot;
    if(!next||!Number.isSafeInteger(next.positionUs)||!Number.isSafeInteger(next.durationUs)||next.durationUs<=0||(this.kind==='audio'?next.index!==-1:next.index<0))throw new Error('Invalid native media state');
    this.snap=next;
    if(old&&old.durationUs!==next.durationUs)this.emit('durationchange');
    if(old&&!old.waiting&&next.waiting)this.emit('waiting');
    if(old?.waiting&&!next.waiting&&next.state==='playing')this.emit('playing');
    if(old?.final===false&&next.final)this.emit('canplaythrough');
    if(old?.state==='playing'&&next.state==='ended')this.emit('ended');
  }
  sync(){if(this.snap&&(this.snap.state==='playing'||this.snap.final===false))this.apply('snapshot')}
  async load(url:string,signal:AbortSignal){
    if(this.dead||signal.aborted||(!this.approved||url!==this.approved.source||this.kind!==this.approved.kind))throw new Error('Native media source refused');
    if(!this.snap){this.emit('loadstart');this.snap=JSON.parse(this.native('load',url));this.media.src=url;
      if(this.volumePpm!==1000000)this.apply('volume',this.volumePpm);
      if(this.mutedState)this.apply('muted',1);
      for(const event of ['loadedmetadata','durationchange','loadeddata','canplay'])this.emit(event);if(this.snap?.final!==false)this.emit('canplaythrough');}
  }
  get width(){return this.snap&&this.kind==='video'?96:0}get height(){return this.snap&&this.kind==='video'?64:0}
  get frame():MediaFrame|null{
    if(!this.snap||this.kind==='audio')return null;
    this.sync();
    return {width:96,height:64,paint:(ctx,x,y,w,h)=>{ctx.save();ctx.imageSmoothingEnabled=false;ctx.drawImage({__auroraAndroidImageId:IMAGE_ID,width:96,height:64} as unknown as CanvasImageSource,x,y,w,h);ctx.restore();}};
  }
  dispose(){if(this.dead)return;this.dead=true;if(this.snap)this.native('dispose');this.snap=null;this.listeners.clear();}
}
export const nativeBoundedMediaFactory=(native:NativeHost,approved?:NativeMediaAdmission):MediaBackendFactory=>{
  // Backend objects can be constructed for other markup, but load refuses
  // every non-approved source; C admits at most one actual decoder owner.
  return kind=>new NativeBoundedMediaBackend(native,kind,approved);
};

// The native QuickJS renderer is not a browser global realm. Supply just the
// cancellation and fixed-origin primitives required by the shared MediaSession,
// only when the authenticated fixture hook was installed. The guest runtime
// and normal Linux engine are deliberately unaffected.
export function installNativeMediaHostPrimitives(approved?:NativeMediaAdmission){
  const host=globalThis as any;
  if(typeof host.AbortController!=='function'){
    class FixtureSignal {
      aborted=false;
      private listeners=new Set<()=>void>();
      addEventListener(name:string,fn:()=>void){if(name==='abort')this.listeners.add(fn);}
      removeEventListener(name:string,fn:()=>void){if(name==='abort')this.listeners.delete(fn);}
      abort(){if(this.aborted)return;this.aborted=true;const callbacks=[...this.listeners];this.listeners.clear();for(const cb of callbacks)cb();}
    }
    host.AbortController=class {readonly signal=new FixtureSignal();abort(){this.signal.abort();}};
  }
  if(typeof host.DOMException!=='function')host.DOMException=class extends Error {constructor(message:string,name='Error'){super(message);this.name=name;}};
  if(!approved)return;
  if(typeof host.location==='undefined')host.location=Object.freeze({href:approved.document,origin:approved.origin,protocol:approved.origin.split(':')[0]+':'});
  if(typeof host.URL!=='function')host.URL=class {
    readonly origin:string;readonly protocol:string;readonly hostname:string;readonly host:string;readonly port:string;
    readonly href:string;readonly pathname:string;readonly search='';readonly hash='';readonly username='';readonly password='';
    constructor(raw:string,base?:string){
      const url=base===undefined?String(raw):resolveAndroidResourceUrl(String(raw),String(base));
      if(url!==approved.document&&url!==approved.source)throw new TypeError('Only explicitly admitted media URLs are available here');
      const origin=androidHttpOrigin(url);
      if(!origin||origin!==approved.origin)throw new TypeError('Native media origin mismatch');
      this.href=url;this.origin=origin;this.protocol=origin.split(':')[0]+':';
      this.host=origin.slice(this.protocol.length+2);
      const m=/^([^:]+)(?::(\d+))?$/.exec(this.host);
      this.hostname=m?.[1]??this.host;this.port=m?.[2]??'';
      this.pathname=url.slice(origin.length)||'/';
    }
    toString(){return this.href;}
  };
}
