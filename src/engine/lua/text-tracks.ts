// Native Lua read-only TextTrack objects; actual media state and cue changes
// come from the shared document registry, never host JS evaluated for the guest.
import { Element } from '../dom/nodes';
import { EngineEvent } from '../events/events';
import type { TextTrackRegistry } from '../media/text-tracks';
type CueRecord={key:number;id:string;startTime:number;endTime:number;text:string};
type TrackInfo={id:string;kind:string;label:string;language:string;mode:string};
export class LuaTextTrackState {
 private readonly document:object;
 private readonly lists=new WeakMap<Element,LuaTextTrackList>();
 private readonly tracks=new Map<number,LuaTextTrack>();
 private readonly cueCache=new Map<number,LuaTextTrackCue>();
 private disposed=false;private unsubscribe?:()=>void;
 constructor(private readonly engine:any){this.document=engine.document;}
 assertActive(){if(this.disposed||this.engine.document!==this.document)throw new Error('TextTrack belongs to an inactive Lua document');}
 private registry():TextTrackRegistry{this.assertActive();const registry=this.engine.media?.tracks;if(!registry)throw new Error('TextTrack is not available on this host');return registry;}
 list(owner:Element){if(!owner.isConnected||owner.ownerDocument!==this.document||!['audio','video'].includes(owner.tagName))throw new Error('TextTrack list requires active media element');const registry=this.registry();registry.list(owner);
  this.unsubscribe??=registry.subscribe((id,event)=>{if(this.disposed||this.engine.document!==this.document)return;if(event==='reset'){this.tracks.clear();this.cueCache.clear();return}if(event==='cuechange')this.tracks.get(id)?.emit();});
  let list=this.lists.get(owner);if(!list){list=new LuaTextTrackList(this,owner);this.lists.set(owner,list)}return list;
 }
 ids(owner:Element):number[]{const registry=this.registry();if(owner.ownerDocument!==this.document||!owner.isConnected)throw new Error('TextTrack list has expired');return registry.invoke(registry.list(owner),'list',[]) as number[];}
 track(id:number){this.info(id);let value=this.tracks.get(id);if(!value){value=new LuaTextTrack(this,id);this.tracks.set(id,value)}return value;}
 info(id:number):TrackInfo{return this.registry().invoke(id,'info',[]) as TrackInfo;}
 mode(id:number,mode:string){return this.registry().invoke(id,'mode',[mode]);}
 cues(id:number,active:boolean){const rows=this.registry().invoke(id,active?'activeCues':'cues',[]) as CueRecord[]|null;if(rows===null)return null;return new LuaTextTrackCueList(this,rows.map(row=>{let cue=this.cueCache.get(row.key);if(!cue){if(this.cueCache.size>=32768)throw new Error('Lua document TextTrack cue handle budget exceeded');cue=new LuaTextTrackCue(this,row);this.cueCache.set(row.key,cue)}return cue}));}
 dispose(){this.disposed=true;this.unsubscribe?.();this.unsubscribe=undefined;this.tracks.clear();this.cueCache.clear();}
}
export class LuaTextTrackList {
 constructor(private readonly state:LuaTextTrackState,private readonly owner:Element){}
 get length(){return this.state.ids(this.owner).length;}
 item(index:number){const ids=this.state.ids(this.owner);return ids[index]===undefined?null:this.state.track(ids[index]);}
}
export class LuaTextTrack {
 private readonly listeners=new Set<(event:EngineEvent)=>void>();
 constructor(private readonly state:LuaTextTrackState,private readonly id:number){}
 info(){return this.state.info(this.id);}
 setMode(value:string){return this.state.mode(this.id,value);}
 cues(active:boolean){return this.state.cues(this.id,active);}
 addEventListener(type:string,listener:(event:EngineEvent)=>void){this.info();if(type!=='cuechange')throw new Error('Only native cuechange listeners are supported by Lua TextTrack');this.listeners.add(listener);}
 removeEventListener(type:string,listener:(event:EngineEvent)=>void){if(type==='cuechange')this.listeners.delete(listener);}
 emit(){this.info();const event=new EngineEvent('cuechange',{bubbles:false,cancelable:false});event.target=this;event.currentTarget=this;event.eventPhase=2;try{for(const listener of [...this.listeners]){if(event.immediateStopped)break;if(this.listeners.has(listener))listener(event);}}finally{event.currentTarget=null;event.eventPhase=0;}}
}
export class LuaTextTrackCueList {
 constructor(private readonly state:LuaTextTrackState,private readonly rows:LuaTextTrackCue[]){}
 get length(){this.state.assertActive();return this.rows.length;}
 item(index:number){this.state.assertActive();return this.rows[index]??null;}
}
export class LuaTextTrackCue {
 constructor(private readonly state:LuaTextTrackState,private readonly row:CueRecord){}
 get id(){this.state.assertActive();return this.row.id;}
 get startTime(){this.state.assertActive();return this.row.startTime;}
 get endTime(){this.state.assertActive();return this.row.endTime;}
 get text(){this.state.assertActive();return this.row.text;}
}
