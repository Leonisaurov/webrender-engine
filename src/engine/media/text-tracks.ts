import type { Element } from '../dom/nodes';
import type { RenderEngine } from '../engine';
import { dispatchEvent, EngineEvent } from '../events/events';
import { readBoundedBody } from './transport';

type Cue={key:number;id:string;startTime:number;endTime:number;text:string};
type Mode='disabled'|'hidden'|'showing';
type Track={id:number;owner:Element;node:Element|null;src:string;kind:string;label:string;language:string;mode:Mode;readyState:number;cues:Cue[];active:number[];abort:AbortController|null};
const kinds=['subtitles','captions','descriptions','chapters','metadata'];
function timestamp(s:string){const m=/^(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{3})$/.exec(s);if(!m||+m[2]>59||+m[3]>59)return NaN;return +(m[1]||0)*3600+ +m[2]*60+ +m[3]+ +m[4]/1000}
export function parseWebVTT(input:string):Omit<Cue,'key'>[]{
 const lines=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split('\n');
 if(!/^WEBVTT(?:[ \t].*)?$/.test(lines.shift()||''))throw new Error('Invalid WebVTT header');
 while(lines.length&&lines[0].trim())lines.shift();
 const result:Omit<Cue,'key'>[]=[];
 for(const block of lines.join('\n').split(/\n[ \t]*\n/)){
  const a=block.trim().split('\n');if(!a[0]||/^(NOTE(?:\s|$)|STYLE$|REGION$)/.test(a[0]))continue;
  const id=a[0].includes('-->')?'':a.shift()!;
  const m=/^(\S+)[ \t]+-->[ \t]+(\S+)(?:[ \t].*)?$/.exec(a.shift()||'');
  if(!m)continue;
  const startTime=timestamp(m[1]),endTime=timestamp(m[2]);
  if(!Number.isFinite(startTime)||!Number.isFinite(endTime)||endTime<=startTime)continue;
  if(result.length>=512)throw new DOMException('Cue limit','QuotaExceededError');
  result.push({id:id.slice(0,256),startTime,endTime,text:a.join('\n').slice(0,4096)});
 }
 return result.sort((a,b)=>a.startTime-b.startTime||a.endTime-b.endTime);
}
function plain(s:string){return s.replace(/<[^>\n]*>/g,'').replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g,(_,x)=>({amp:'&',lt:'<',gt:'>',nbsp:' ',lrm:'\u200e',rlm:'\u200f'}[x as string]||''))}
export class TextTrackRegistry {
 private seq=0;private tracks=new Map<number,Track>();private owners=new Map<number,Element>();private byNode=new Map<Element,Track>();private sink:((id:number,event:string)=>void)|null=null;private readonly subscribers=new Set<(id:number,event:string)=>void>();
 constructor(private engine:RenderEngine){}
 get size(){return this.tracks.size}
 setSink(s:typeof this.sink){this.sink=s}
 subscribe(s:(id:number,event:string)=>void){this.subscribers.add(s);return ()=>{this.subscribers.delete(s)}}
 private deliver(id:number,event:string){this.sink?.(id,event);for(const subscriber of [...this.subscribers]){if(this.subscribers.has(subscriber))subscriber(id,event)}}
 private valid(n:Element){return n.isConnected&&n.ownerDocument===this.engine.document&&['audio','video'].includes(n.tagName)}
 private notify(id:number,event:string){queueMicrotask(()=>{if(this.tracks.has(id)||this.owners.has(id))this.deliver(id,event)})}
 private make(owner:Element,node:Element|null,kind:string,label:string,language:string):Track{
  if([...this.tracks.values()].filter(t=>t.owner===owner).length>=8||this.tracks.size>=64)throw new DOMException('Text track limit','QuotaExceededError');
  const t:Track={id:++this.seq+1000000000,owner,node,src:node?.getAttribute('src')||'',kind:kinds.includes(kind)?kind:'subtitles',label:label.slice(0,256),language:language.slice(0,64),mode:node?.hasAttribute('default')?'showing':'disabled',readyState:node?0:2,cues:[],active:[],abort:null};
  this.tracks.set(t.id,t);if(node)this.byNode.set(node,t);this.notify(owner.uid,'addtrack');return t;
 }
 private remove(t:Track){t.abort?.abort();this.tracks.delete(t.id);if(t.node)this.byNode.delete(t.node);this.notify(t.owner.uid,'removetrack')}
 sync(owner:Element){
  if(!this.valid(owner))return;
  this.owners.set(owner.uid,owner);
  const children=owner.children.filter(n=>n.tagName==='track');
  for(const t of this.tracks.values())if(t.owner===owner&&t.node&&!children.includes(t.node))this.remove(t);
  for(const n of children.slice(0,8)){
   let t=this.byNode.get(n);
   if(t&&(t.owner!==owner||t.src!==(n.getAttribute('src')||''))){this.remove(t);t=undefined}
   if(!t){try{t=this.make(owner,n,n.getAttribute('kind')||'subtitles',n.getAttribute('label')||'',n.getAttribute('srclang')||'')}catch{continue}}
   t.kind=kinds.includes(n.getAttribute('kind')||'')?n.getAttribute('kind')!:'subtitles';t.label=n.getAttribute('label')||'';t.language=n.getAttribute('srclang')||'';
   if(t.mode!=='disabled'&&t.readyState===0)this.load(t);
  }
 }
 private load(t:Track){
  if(!t.node||t.readyState!==0)return;
  t.readyState=1;const a=t.abort=new AbortController();
  void(async()=>{
   try{
    if(!t.src)throw Error('Missing track URL');
    const url=this.engine.resources.resolveUrl(t.src,this.engine.baseUrl);
    if(new URL(url).origin!==new URL(this.engine.baseUrl,location.href).origin||!/^https?:/.test(url))throw Error('Cross-origin track disabled');
    const response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.any([a.signal,AbortSignal.timeout(15000)])});
    if(!response.ok)throw Error('Track HTTP '+response.status);
    const cues=parseWebVTT(new TextDecoder().decode(await readBoundedBody(response,1024*1024)));
    if(!this.tracks.has(t.id)||a.signal.aborted||!this.valid(t.owner))return;
    t.cues=cues.map(c=>({...c,key:++this.seq}));t.readyState=2;this.engine.requestPaint();dispatchEvent(t.node!,new EngineEvent('load',{bubbles:false,cancelable:false}));
   }catch{if(!this.tracks.has(t.id)||a.signal.aborted||!this.valid(t.owner))return;t.readyState=3;dispatchEvent(t.node!,new EngineEvent('error',{bubbles:false,cancelable:false}))}
  })();
 }
 tick(owner:Element,time:number){
  this.sync(owner);
  for(const t of this.tracks.values())if(t.owner===owner){
   const active=t.mode==='disabled'?[]:t.cues.filter(c=>c.startTime<=time&&time<c.endTime).map(c=>c.key);
   if(active.join(',')!==t.active.join(',')){t.active=active;this.notify(t.id,'cuechange');this.engine.requestPaint()}
  }
 }
 prune(){for(const [id,owner] of this.owners)if(!this.valid(owner)){for(const t of this.tracks.values())if(t.owner===owner)this.remove(t);this.owners.delete(id)}}
 captions(owner:Element){return [...this.tracks.values()].filter(t=>t.owner===owner&&t.mode==='showing'&&['captions','subtitles'].includes(t.kind)).flatMap(t=>t.cues.filter(c=>t.active.includes(c.key)).map(c=>plain(c.text)))}
 list(owner:Element){this.sync(owner);return owner.uid}
 track(node:Element){if(node.parentElement)this.sync(node.parentElement);return this.byNode.get(node)?.id??0}
 ready(node:Element){return this.tracks.get(this.track(node))?.readyState??0}
 invoke(id:number,method:string,args:any[]){
  const owner=this.owners.get(id);
  if(owner&&this.valid(owner)){
   this.sync(owner);
   if(method==='list')return [...this.tracks.values()].filter(t=>t.owner===owner).map(t=>t.id);
   if(method==='add'){const t=this.make(owner,null,String(args[0]),String(args[1]||''),String(args[2]||''));t.mode='hidden';return t.id}
  }
  const t=this.tracks.get(id);if(!t||!this.valid(t.owner))throw new DOMException('Track unavailable','InvalidStateError');
  switch(method){
   case 'info':return {id:t.node?.getAttribute('id')||'',kind:t.kind,label:t.label,language:t.language,mode:t.mode};
   case 'mode':if(!['disabled','hidden','showing'].includes(args[0]))throw new TypeError('Invalid mode');t.mode=args[0];if(t.mode!=='disabled')this.load(t);this.notify(t.owner.uid,'change');this.engine.requestPaint();return;
   case 'cues':case 'activeCues':return t.mode==='disabled'?null:t.cues.filter(c=>method==='cues'||t.active.includes(c.key));
   case 'addCue':{const c=args[0];if(!c||!Number.isFinite(c.startTime)||!Number.isFinite(c.endTime)||c.endTime<c.startTime)throw new TypeError('Invalid cue time');if(t.cues.length>=512)throw new DOMException('Cue limit','QuotaExceededError');const cue={key:++this.seq,id:String(c.id||'').slice(0,256),startTime:c.startTime,endTime:c.endTime,text:String(c.text||'').slice(0,4096)};t.cues.push(cue);t.cues.sort((a,b)=>a.startTime-b.startTime);return cue.key}
   case 'removeCue':{const i=t.cues.findIndex(c=>c.key===args[0]);if(i<0)throw new DOMException('Cue not in track','NotFoundError');t.cues.splice(i,1);return}
   default:throw new TypeError('Unknown text track operation');
  }
 }
 clear(){for(const t of this.tracks.values())t.abort?.abort();this.tracks.clear();this.byNode.clear();this.owners.clear();this.deliver(0,'reset')}
}
