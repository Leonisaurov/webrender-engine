import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten-core';
import type { MediaStreamRegistry } from './streams';
const encode = (v:unknown) => JSON.stringify(v,(_,x)=>typeof x==='number'&&!Number.isFinite(x)?{$number:String(x)}:x);
const decode = (s:string) => JSON.parse(s,(_,x)=>x&&typeof x==='object'&&'$number' in x?Number(x.$number):x);
export function installStreamBindings(ctx:QuickJSContext,registry:MediaStreamRegistry,call:(fn:QuickJSHandle,args:QuickJSHandle[])=>unknown):()=>void {
  if(!registry.available)return ()=>{};
  const host=ctx.newFunction('__auroraMediaStreamCall',(id,method,packed,raw)=>{
    try {
      const argString=ctx.getString(packed);
      if(argString.length>16384)throw new RangeError('Media arguments too large');
      const args=decode(argString);
      if(!Array.isArray(args))throw new TypeError('Invalid media arguments');
      let bytes:Uint8Array<ArrayBuffer>|undefined;
      if(ctx.getString(method)==='appendBuffer'){
        if(!raw)throw new TypeError('Missing media bytes');
        const view=ctx.getArrayBuffer(raw);
        try{
          if(view.value.byteLength>8*1024*1024)throw new DOMException('Append limit','QuotaExceededError');
          bytes=new Uint8Array(view.value);
        }finally{view.dispose();}
      }
      return ctx.newString(encode({ok:true,value:registry.invoke(ctx.getNumber(id),ctx.getString(method),args,bytes)}));
    }catch(e:any){return ctx.newString(encode({ok:false,name:e?.name||'Error',message:e?.message||String(e)}));}
  });
  ctx.setProp(ctx.global,'__auroraMediaStreamCall',host);host.dispose();
  const emit=ctx.unwrapResult(ctx.evalCode(GUEST_STREAM_SOURCE,'<aurora-media-source>'));
  registry.setSink((id,type)=>{
    if(!ctx.alive||!emit.alive)return;
    const a=ctx.newNumber(id),b=ctx.newString(type);
    try{call(emit,[a,b]);}finally{a.dispose();b.dispose();}
  });
  return ()=>{registry.setSink(null);if(emit.alive)emit.dispose();};
}
// The guest owns JS identity, event targets, and TimeRanges snapshots. Host
// resources are addressed only through the document-scoped registry.
const GUEST_STREAM_SOURCE=String.raw`(()=>{
  const host=globalThis.__auroraMediaStreamCall;
  delete globalThis.__auroraMediaStreamCall;
  const ids=new WeakMap(), objects=new Map();
  const pack=x=>JSON.stringify(x,(_,v)=>typeof v==='number'&&!Number.isFinite(v)?{$number:String(v)}:v);
  const unpack=x=>JSON.parse(x,(_,v)=>v&&typeof v==='object'&&'$number' in v?Number(v.$number):v);
  function invoke(id,method,args=[],bytes){
    const r=unpack(host(id,method,pack(args),bytes));
    if(!r.ok){const e=new Error(r.message);e.name=r.name;throw e;}
    return r.value;
  }
  function idOf(o){const id=ids.get(o);if(id===undefined)throw new TypeError('Illegal invocation');return id;}
  function read(o,p){return invoke(idOf(o),p)}
  function write(o,p,v){invoke(idOf(o),p,[v])}
  class MediaEventTarget {
    constructor(){Object.defineProperty(this,'_listeners',{value:new Map()});}
    addEventListener(type,fn,options){
      if(fn==null)return;type=String(type);
      let list=this._listeners.get(type);if(!list)this._listeners.set(type,list=[]);
      if(!list.some(x=>x.fn===fn))list.push({fn,once:!!(options&&options.once)});
    }
    removeEventListener(type,fn){const list=this._listeners.get(String(type));if(list){const i=list.findIndex(x=>x.fn===fn);if(i>=0)list.splice(i,1)}}
    dispatchEvent(ev){
      if(!ev||typeof ev.type!=='string')throw new TypeError('Expected Event');
      ev.target=this;ev.currentTarget=this;ev.eventPhase=2;
      for(const entry of (this._listeners.get(ev.type)||[]).slice()){
        if(!(this._listeners.get(ev.type)||[]).includes(entry))continue;
        if(entry.once)this.removeEventListener(ev.type,entry.fn);
        try{if(typeof entry.fn==='function')entry.fn.call(this,ev);else entry.fn.handleEvent?.(ev);}catch(e){console.error(e);}
        if(ev.__auroraImmediateStopped)break;
      }
      if(!ev.__auroraImmediateStopped){try{if(typeof this['on'+ev.type]==='function')this['on'+ev.type](ev);}catch(e){console.error(e);}}
      ev.currentTarget=null;ev.eventPhase=0;return !ev.defaultPrevented;
    }
  }
  function timeRanges(r){
    function at(i,k){i=Number(i)>>>0;if(i>=r.length){const e=new Error('TimeRanges index');e.name='IndexSizeError';throw e;}return r[i][k]}
    return Object.freeze({length:r.length,start:i=>at(i,0),end:i=>at(i,1)});
  }
  class SourceBuffer extends MediaEventTarget {
    constructor(token,id){super();if(token!==secret)throw new TypeError('Illegal constructor');ids.set(this,id);objects.set(id,this)}
    appendBuffer(input){
      let view;
      if(input instanceof ArrayBuffer)view=new Uint8Array(input);
      else if(ArrayBuffer.isView(input))view=new Uint8Array(input.buffer,input.byteOffset,input.byteLength);
      else throw new TypeError('Expected BufferSource');
      if(view.byteLength>8*1024*1024){const e=new Error('Append limit');e.name='QuotaExceededError';throw e}
      invoke(idOf(this),'appendBuffer',[],new Uint8Array(view).buffer);
    }
    remove(start,end){invoke(idOf(this),'remove',[Number(start),Number(end)])}
    abort(){invoke(idOf(this),'abort')}
    changeType(type){invoke(idOf(this),'changeType',[String(type)])}
    get buffered(){return timeRanges(read(this,'buffered'))}
    get updating(){return read(this,'updating')}
    get mode(){return read(this,'mode')}set mode(v){write(this,'setMode',String(v))}
    get timestampOffset(){return read(this,'timestampOffset')}set timestampOffset(v){write(this,'setTimestampOffset',Number(v))}
    get appendWindowStart(){return read(this,'appendWindowStart')}set appendWindowStart(v){write(this,'setAppendWindowStart',Number(v))}
    get appendWindowEnd(){return read(this,'appendWindowEnd')}set appendWindowEnd(v){write(this,'setAppendWindowEnd',Number(v))}
  }
  const secret={};
  const buffer=id=>objects.get(id)||new SourceBuffer(secret,id);
  class SourceBufferList extends MediaEventTarget {
    constructor(owner,prop){
      super();this._owner=owner;this._prop=prop;
      return new Proxy(this,{get:(o,k,r)=>typeof k==='string'&&/^\d+$/.test(k)?o.item(Number(k))??undefined:Reflect.get(o,k,r)});
    }
    get length(){return read(this._owner,this._prop).length}
    item(i){const id=read(this._owner,this._prop)[Number(i)];return id===undefined?null:buffer(id)}
    *[Symbol.iterator](){for(let i=0;i<this.length;i++)yield this.item(i)}
  }
  class MediaSource extends MediaEventTarget {
    constructor(){super();const id=invoke(0,'create');ids.set(this,id);objects.set(id,this);Object.defineProperties(this,{sourceBuffers:{value:new SourceBufferList(this,'sourceBuffers')},activeSourceBuffers:{value:new SourceBufferList(this,'activeSourceBuffers')}})}
    static isTypeSupported(type){return invoke(0,'isTypeSupported',[String(type)])}
    get readyState(){return read(this,'readyState')}
    get duration(){return read(this,'duration')}set duration(v){write(this,'setDuration',Number(v))}
    addSourceBuffer(type){return buffer(invoke(idOf(this),'addSourceBuffer',[String(type)]))}
    removeSourceBuffer(b){invoke(idOf(this),'removeSourceBuffer',[idOf(b)])}
    endOfStream(error){invoke(idOf(this),'endOfStream',error===undefined?[]:[String(error)])}
    setLiveSeekableRange(start,end){invoke(idOf(this),'setLiveSeekableRange',[Number(start),Number(end)])}
    clearLiveSeekableRange(){invoke(idOf(this),'clearLiveSeekableRange')}
  }
  globalThis.MediaSource=MediaSource;globalThis.SourceBuffer=SourceBuffer;globalThis.SourceBufferList=SourceBufferList;
  URL.createObjectURL=o=>{if(!(o instanceof MediaSource))throw new TypeError('Only MediaSource URLs are supported');return invoke(idOf(o),'createURL')};
  URL.revokeObjectURL=u=>invoke(0,'revokeURL',[String(u)]);
  return function(id,type){
    if(type==='reset'){objects.clear();return}
    const o=objects.get(id);if(!o)return;
    if(type.startsWith('all:'))o.sourceBuffers.dispatchEvent(new Event(type.slice(4)));
    else if(type.startsWith('active:'))o.activeSourceBuffers.dispatchEvent(new Event(type.slice(7)));
    else o.dispatchEvent(new Event(type));
  };
})()`;
