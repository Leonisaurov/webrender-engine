import type {QuickJSContext,QuickJSHandle} from 'quickjs-emscripten-core';
import type {TextTrackRegistry} from './text-tracks';
export function installTrackBindings(ctx:QuickJSContext,registry:TextTrackRegistry,call:(fn:QuickJSHandle,args:QuickJSHandle[])=>unknown){
 const h=ctx.newFunction('__auroraTrackCall',(id,m,p)=>{try{const s=ctx.getString(p);if(s.length>32768)throw new RangeError('Track arguments');return ctx.newString(JSON.stringify({ok:true,value:registry.invoke(ctx.getNumber(id),ctx.getString(m),JSON.parse(s))}))}catch(e:any){return ctx.newString(JSON.stringify({ok:false,name:e.name,message:e.message}))}});
 ctx.setProp(ctx.global,'__auroraTrackCall',h);h.dispose();
 const api=ctx.unwrapResult(ctx.evalCode(SOURCE,'<aurora-text-tracks>'));
 const emit=ctx.getProp(api,'emit');
 registry.setSink((id,type)=>{if(!ctx.alive||!emit.alive)return;const a=ctx.newNumber(id),b=ctx.newString(type);try{call(emit,[a,b])}finally{a.dispose();b.dispose()}});
 return {wrap:(id:number,kind:string)=>{if(!id)return ctx.null;const f=ctx.getProp(api,kind),n=ctx.newNumber(id);try{return ctx.unwrapResult(ctx.callFunction(f,ctx.undefined,[n]))}finally{f.dispose();n.dispose()}},dispose:()=>{registry.setSink(null);if(emit.alive)emit.dispose();if(api.alive)api.dispose()}};
}
const SOURCE=String.raw`(()=>{
 const host=globalThis.__auroraTrackCall;delete globalThis.__auroraTrackCall;
 const tracks=new Map(),lists=new Map(),cues=new Map(),keys=new WeakMap(),ids=new WeakMap(),secret={};
 function invoke(id,m,args=[]){const r=JSON.parse(host(id,m,JSON.stringify(args)));if(!r.ok){const e=new Error(r.message);e.name=r.name;throw e}return r.value}
 class Target{
  constructor(){this._listeners=new Map()}
  addEventListener(type,fn,o){if(fn==null)return;let a=this._listeners.get(type);if(!a)this._listeners.set(type,a=[]);if(!a.some(x=>x.fn===fn))a.push({fn,once:!!o?.once})}
  removeEventListener(type,fn){let a=this._listeners.get(type);if(a)this._listeners.set(type,a.filter(x=>x.fn!==fn))}
  dispatchEvent(e){e.target=this;e.currentTarget=this;for(const x of [...(this._listeners.get(e.type)||[])]){if(x.once)this.removeEventListener(e.type,x.fn);try{if(typeof x.fn==='function')x.fn.call(this,e);else x.fn.handleEvent(e)}catch(err){console.error(err)}}try{this['on'+e.type]?.(e)}catch(err){console.error(err)}e.currentTarget=null;return !e.defaultPrevented}
 }
 class VTTCue extends Target{constructor(startTime,endTime,text){super();this.startTime=Number(startTime);this.endTime=Number(endTime);this.text=String(text);this.id='';if(!Number.isFinite(this.startTime)||!Number.isFinite(this.endTime))throw new TypeError('Invalid cue time')}}
 function cue(c){let o=cues.get(c.key);if(!o){o=new VTTCue(c.startTime,c.endTime,c.text);o.id=c.id;keys.set(o,c.key);cues.set(c.key,o)}return o}
 class TextTrackCueList{
  constructor(items){this._items=items;return new Proxy(this,{get:(o,k,r)=>typeof k==='string'&&/^\d+$/.test(k)?o._items[Number(k)]:Reflect.get(o,k,r)})}
  get length(){return this._items.length}getCueById(id){return this._items.find(c=>c.id===String(id))||null}*[Symbol.iterator](){yield* this._items}
 }
 class TextTrack extends Target{
  constructor(s,id){super();if(s!==secret)throw TypeError('Illegal constructor');ids.set(this,id)}
  get kind(){return invoke(ids.get(this),'info').kind}get id(){return invoke(ids.get(this),'info').id}get label(){return invoke(ids.get(this),'info').label}get language(){return invoke(ids.get(this),'info').language}
  get mode(){return invoke(ids.get(this),'info').mode}set mode(v){invoke(ids.get(this),'mode',[String(v)])}
  get cues(){const a=invoke(ids.get(this),'cues');return a===null?null:new TextTrackCueList(a.map(cue))}
  get activeCues(){const a=invoke(ids.get(this),'activeCues');return a===null?null:new TextTrackCueList(a.map(cue))}
  addCue(c){if(!(c instanceof VTTCue))throw TypeError('Expected VTTCue');const key=invoke(ids.get(this),'addCue',[{id:c.id,startTime:c.startTime,endTime:c.endTime,text:c.text}]);keys.set(c,key);cues.set(key,c)}
  removeCue(c){invoke(ids.get(this),'removeCue',[keys.get(c)])}
 }
 function track(id){if(!tracks.has(id))tracks.set(id,new TextTrack(secret,id));return tracks.get(id)}
 class TextTrackList extends Target{
  constructor(s,id){super();if(s!==secret)throw TypeError('Illegal constructor');this._id=id;return new Proxy(this,{get:(o,k,r)=>typeof k==='string'&&/^\d+$/.test(k)?o.item(Number(k))??undefined:Reflect.get(o,k,r)})}
  get length(){return invoke(this._id,'list').length}item(i){const id=invoke(this._id,'list')[Number(i)];return id===undefined?null:track(id)}
  getTrackById(id){return [...this].find(t=>t.id===String(id))||null}*[Symbol.iterator](){for(let i=0;i<this.length;i++)yield this.item(i)}
 }
 function list(id){if(!lists.has(id))lists.set(id,new TextTrackList(secret,id));return lists.get(id)}
 Object.assign(globalThis,{VTTCue,TextTrack,TextTrackList,TextTrackCueList});
 return {track,list,emit(id,type){if(type==='reset'){tracks.clear();lists.clear();cues.clear();return}const o=tracks.get(id)||lists.get(id);if(o)o.dispatchEvent(new Event(type))}};
})()`;
