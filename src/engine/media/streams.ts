// Document-owned Media Source adapter. Native objects and Blob URLs never
// cross the QuickJS boundary. Only registry-owned opaque URLs can attach.
type SourceRecord = { source: MediaSource; bytes: number; buffers: Set<number>; cleanup: (()=>void)[] };
type BufferRecord = { parent: number; buffer: SourceBuffer; cleanup: (()=>void)[] };
const sourceEvents = ['sourceopen','sourceended','sourceclose'];
const bufferEvents = ['updatestart','update','updateend','error','abort'];
const MAX_APPEND = 8 * 1024 * 1024;
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
function invalid(message: string): never { throw new DOMException(message,'InvalidStateError'); }
function quota(message: string): never { throw new DOMException(message,'QuotaExceededError'); }
function ranges(r: TimeRanges) { return Array.from({length:r.length},(_,i)=>[r.start(i),r.end(i)]); }
export class MediaStreamRegistry {
  private sources = new Map<number,SourceRecord>();
  private buffers = new Map<number,BufferRecord>();
  private urls = new Map<string,{id:number; native:string}>();
  private sequence = 0;
  private nonce = Math.random().toString(36).slice(2);
  private sink: ((id:number,type:string)=>void) | null = null;
  private readonly subscribers=new Set<(id:number,type:string)=>void>();
  get available() { return typeof MediaSource !== 'undefined'; }
  get stats() { return {sources:this.sources.size,buffers:this.buffers.size,urls:this.urls.size,appendedBytes:[...this.sources.values()].reduce((s,r)=>s+r.bytes,0)}; }
  setSink(sink: ((id:number,type:string)=>void) | null) { this.sink=sink; }
  subscribe(s:(id:number,type:string)=>void){this.subscribers.add(s);return ()=>{this.subscribers.delete(s);}}
  private deliver(id:number,type:string){try{this.sink?.(id,type);}finally{for(const s of [...this.subscribers])if(this.subscribers.has(s))s(id,type);}}
  resolve(token: string): string | null { return this.urls.get(token)?.native ?? null; }
  private listen(target: EventTarget, types: string[], id: number, cleanup: (()=>void)[], prefix='') {
    for(const type of types) {
      const handler=()=>{ if(this.sources.has(id)||this.buffers.has(id))this.deliver(id,prefix+type); };
      target.addEventListener(type,handler);
      cleanup.push(()=>target.removeEventListener(type,handler));
    }
  }
  private create() {
    if(!this.available) invalid('MediaSource is unavailable');
    if(this.sources.size>=4)quota('At most four MediaSource objects per document');
    const id=++this.sequence, source=new MediaSource(), rec:SourceRecord={source,bytes:0,buffers:new Set(),cleanup:[]};
    this.sources.set(id,rec);
    this.listen(source,sourceEvents,id,rec.cleanup);
    this.listen(source.sourceBuffers,['addsourcebuffer','removesourcebuffer'],id,rec.cleanup,'all:');
    this.listen(source.activeSourceBuffers,['addsourcebuffer','removesourcebuffer'],id,rec.cleanup,'active:');
    return id;
  }
  private createURL(id:number) {
    const rec=this.sources.get(id); if(!rec)invalid('Unknown MediaSource');
    if(this.urls.size>=16)quota('MediaSource URL limit');
    const token='blob:aurora-media/'+this.nonce+'/'+(++this.sequence);
    this.urls.set(token,{id,native:URL.createObjectURL(rec.source)});
    return token;
  }
  private revoke(token:string) {
    const url=this.urls.get(token);
    if(url){URL.revokeObjectURL(url.native);this.urls.delete(token);}
  }
  private addBuffer(id:number, type:string) {
    const rec=this.sources.get(id);if(!rec)invalid('Unknown MediaSource');
    if(rec.buffers.size>=4||this.buffers.size>=16)quota('SourceBuffer limit');
    const buffer=rec.source.addSourceBuffer(type), bid=++this.sequence;
    const entry:BufferRecord={parent:id,buffer,cleanup:[]};
    rec.buffers.add(bid);this.buffers.set(bid,entry);
    this.listen(buffer,bufferEvents,bid,entry.cleanup);
    return bid;
  }
  private removeBuffer(id:number,bid:number) {
    const rec=this.sources.get(id), entry=this.buffers.get(bid);
    if(!rec||!entry||entry.parent!==id)throw new DOMException('Unknown SourceBuffer','NotFoundError');
    rec.source.removeSourceBuffer(entry.buffer);
    for(const fn of entry.cleanup)fn();
    rec.buffers.delete(bid);this.buffers.delete(bid);
  }
  private list(rec:SourceRecord,active:boolean) {
    const list=active?rec.source.activeSourceBuffers:rec.source.sourceBuffers;
    return Array.from(list).map(b=>[...rec.buffers].find(id=>this.buffers.get(id)?.buffer===b)).filter(id=>id!==undefined);
  }
  invoke(id:number,method:string,args:any[],bytes?:Uint8Array<ArrayBuffer>):unknown {
    if(method==='create')return this.create();
    if(method==='isTypeSupported')return this.available&&MediaSource.isTypeSupported(String(args[0]??''));
    if(method==='createURL')return this.createURL(id);
    if(method==='revokeURL'){this.revoke(String(args[0]));return;}
    const rec=this.sources.get(id);
    if(rec){
      const s=rec.source;
      switch(method){
        case 'readyState':return s.readyState;
        case 'duration':return s.duration;
        case 'setDuration':s.duration=Number(args[0]);return;
        case 'sourceBuffers':return this.list(rec,false);
        case 'activeSourceBuffers':return this.list(rec,true);
        case 'addSourceBuffer':return this.addBuffer(id,String(args[0]));
        case 'removeSourceBuffer':this.removeBuffer(id,Number(args[0]));return;
        case 'endOfStream':s.endOfStream(args[0]);return;
        case 'setLiveSeekableRange':s.setLiveSeekableRange(Number(args[0]),Number(args[1]));return;
        case 'clearLiveSeekableRange':s.clearLiveSeekableRange();return;
      }
    }
    const entry=this.buffers.get(id);
    if(entry){
      const b=entry.buffer, parent=this.sources.get(entry.parent)!;
      switch(method){
        case 'appendBuffer':
          if(!bytes)throw new TypeError('appendBuffer requires an ArrayBuffer');
          if(bytes.byteLength>MAX_APPEND||parent.bytes+bytes.byteLength>MAX_SOURCE_BYTES)quota('MediaSource append byte limit');
          b.appendBuffer(bytes);parent.bytes+=bytes.byteLength;return;
        case 'remove':b.remove(Number(args[0]),Number(args[1]));return;
        case 'abort':b.abort();return;
        case 'changeType':b.changeType(String(args[0]));return;
        case 'buffered':return ranges(b.buffered);
        case 'updating':return b.updating;
        case 'mode':return b.mode;
        case 'setMode':b.mode=args[0];return;
        case 'timestampOffset':return b.timestampOffset;
        case 'setTimestampOffset':b.timestampOffset=Number(args[0]);return;
        case 'appendWindowStart':return b.appendWindowStart;
        case 'setAppendWindowStart':b.appendWindowStart=Number(args[0]);return;
        case 'appendWindowEnd':return b.appendWindowEnd;
        case 'setAppendWindowEnd':b.appendWindowEnd=Number(args[0]);return;
      }
    }
    invalid('Invalid or detached multimedia object');
  }
  clear() {
    for(const rec of this.sources.values())for(const fn of rec.cleanup)fn();
    for(const entry of this.buffers.values())for(const fn of entry.cleanup)fn();
    for(const rec of this.sources.values())for(const id of rec.buffers) {
      const b=this.buffers.get(id)?.buffer;
      if(b&&rec.source.readyState!=='closed') {
        try{if(b.updating)b.abort();}catch{}
        try{rec.source.removeSourceBuffer(b);}catch{}
      }
    }
    for(const token of [...this.urls.keys()])this.revoke(token);
    this.sources.clear();this.buffers.clear();
    this.deliver(0,'reset');
  }
}
