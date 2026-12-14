import {TileDamage,intersects,type Rect} from './damage.ts';
export type Affine=readonly [number,number,number,number,number,number];
export interface Layer { id:string; revision:number; source:CanvasImageSource; width:number;height:number;transform:Affine;opacity:number;clip?:Rect }
const finiteRect=(r:Rect)=>[r.x,r.y,r.w,r.h].every(Number.isFinite)&&r.w>=0&&r.h>=0;
function layerBounds(l:Layer):Rect{const [a,b,c,d,e,f]=l.transform,points=[[0,0],[l.width,0],[0,l.height],[l.width,l.height]].map(([x,y])=>[a*x+c*y+e,b*x+d*y+f]);let x=Math.min(...points.map(p=>p[0])),y=Math.min(...points.map(p=>p[1])),x2=Math.max(...points.map(p=>p[0])),y2=Math.max(...points.map(p=>p[1]));if(l.clip){x=Math.max(x,l.clip.x);y=Math.max(y,l.clip.y);x2=Math.min(x2,l.clip.x+l.clip.w);y2=Math.min(y2,l.clip.y+l.clip.h);}return{x,y,w:Math.max(0,x2-x),h:Math.max(0,y2-y)};}
function same(a:Layer,b:Layer){return a.source===b.source&&a.revision===b.revision&&a.width===b.width&&a.height===b.height&&a.opacity===b.opacity&&a.transform.every((v,i)=>v===b.transform[i])&&JSON.stringify(a.clip)===JSON.stringify(b.clip);}
function copy(l:Layer):Layer{return{...l,transform:[...l.transform] as unknown as Affine,clip:l.clip?{...l.clip}:undefined};}
/** Retained ordered surface display list. Does not own CSS layout decisions.
 * Output is retained across frames; dirty tiles are rebuilt in paint order,
 * including translucent overlapping layers. Complex effects must be flattened
 * by the authoritative CSS painter before entering this contract. */
export class RetainedCompositor{
 private prior:Layer[]=[];private dimensions='';private invalid=true;private background='';
 stats={tiles:0,dirtyPixels:0,layersDrawn:0,full:true,timeMs:0};
 private ctx:CanvasRenderingContext2D;private tile:number;private scratch?:HTMLCanvasElement;private allocate:()=>HTMLCanvasElement;
 constructor(ctx:CanvasRenderingContext2D,tile=64,allocate=()=>document.createElement('canvas')){this.ctx=ctx;this.tile=tile;this.allocate=allocate;}
 invalidate(){this.invalid=true;}
 dispose(){if(this.scratch){this.scratch.width=this.scratch.height=0;this.scratch=undefined;}this.prior=[];this.invalid=true;}
 compose(layers:readonly Layer[],background='#ffffff'){
  const started=performance.now();const ctx=this.ctx,w=ctx.canvas.width,h=ctx.canvas.height,grid=new TileDamage(w,h,this.tile),key=w+'x'+h;
  if(layers.length>4096)throw new RangeError('Layer count');const ids=new Set<string>();for(const l of layers){if(l.source===ctx.canvas||ids.has(l.id)||typeof l.id!=='string'||l.id.length>256||!Number.isSafeInteger(l.revision)||!Number.isFinite(l.width)||!Number.isFinite(l.height)||l.width<0||l.height<0||l.width>16384||l.height>16384||l.transform.length!==6||!l.transform.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e7)||!Number.isFinite(l.opacity)||l.opacity<0||l.opacity>1||l.clip&&!finiteRect(l.clip))throw new TypeError('Invalid layer');ids.add(l.id);}
  const old=new Map(this.prior.map(l=>[l.id,l])),current=new Map(layers.map(l=>[l.id,l]));let full=this.invalid||this.dimensions!==key||this.background!==background;
  const oldOrder=this.prior.filter(l=>current.has(l.id)).map(l=>l.id),newOrder=layers.filter(l=>old.has(l.id)).map(l=>l.id);if(oldOrder.some((id,i)=>id!==newOrder[i]))full=true;
  if(full)grid.full();else{for(const l of this.prior){const n=current.get(l.id);if(!n||!same(l,n))grid.mark(layerBounds(l),2);}for(const l of layers){const p=old.get(l.id);if(!p||!same(p,l))grid.mark(layerBounds(l),2);}}
  if(grid.area>w*h*.65){grid.full();full=true;}
  // No tile clips on the actual raster primitives. Rotated/antialiased
  // layers must be drawn exactly once in the global coordinate system.
  if(!full&&grid.count&&w*h>8_388_608){grid.full();full=true;}
  const rects=grid.rects();let draws=0;this.invalid=true;
  if(rects.length){let target=ctx;if(!full){const scratch=this.scratch??=this.allocate();if(scratch.width!==w||scratch.height!==h){scratch.width=w;scratch.height=h;}target=scratch.getContext('2d',ctx.getContextAttributes?.())!;}
    target.save();try{target.setTransform(1,0,0,1,0,0);target.globalAlpha=1;target.globalCompositeOperation='source-over';target.filter='none';target.shadowBlur=0;target.shadowColor='transparent';target.imageSmoothingEnabled=true;target.clearRect(0,0,w,h);target.fillStyle=background;target.fillRect(0,0,w,h);
      for(let i=0;i<layers.length;i++){const l=layers[i];if(!l.opacity||!l.width||!l.height||!rects.some(r=>intersects(layerBounds(l),r)))continue;target.save();try{if(l.clip){target.beginPath();target.rect(l.clip.x,l.clip.y,l.clip.w,l.clip.h);target.clip();}target.transform(...l.transform);target.globalAlpha=l.opacity;target.drawImage(l.source,0,0,l.width,l.height);draws++;}finally{target.restore();}}
    }finally{target.restore();}
    if(!full){ctx.save();try{ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.filter='none';ctx.shadowColor='transparent';ctx.imageSmoothingEnabled=false;for(const r of rects){ctx.clearRect(r.x,r.y,r.w,r.h);ctx.drawImage(this.scratch!,r.x,r.y,r.w,r.h,r.x,r.y,r.w,r.h);}}finally{ctx.restore();}}
  }
  this.prior=layers.map(copy);this.dimensions=key;this.background=background;this.invalid=false;this.stats={tiles:grid.count,dirtyPixels:grid.area,layersDrawn:draws,full,timeMs:performance.now()-started};return this.stats;
 }
}
/** Explicit LRU budget for retained raster surfaces. Eviction callback owns release. */
export class SurfaceBudget<T>{private entries=new Map<string,{value:T;bytes:number}>();private used=0;readonly maxBytes:number;private release:(value:T)=>void;
 constructor(maxBytes:number,release:(value:T)=>void){if(!Number.isSafeInteger(maxBytes)||maxBytes<1)throw new RangeError('Surface budget');this.maxBytes=maxBytes;this.release=release;}
 get bytes(){return this.used;}get count(){return this.entries.size;}
 get(key:string){const e=this.entries.get(key);if(!e)return;this.entries.delete(key);this.entries.set(key,e);return e.value;}
 put(key:string,value:T,bytes:number){if(!Number.isSafeInteger(bytes)||bytes<1||bytes>this.maxBytes)return false;const old=this.entries.get(key);if(old&&old.value===value){this.entries.delete(key);this.used-=old.bytes;}else this.delete(key);while(this.used+bytes>this.maxBytes)this.delete(this.entries.keys().next().value!);this.entries.set(key,{value,bytes});this.used+=bytes;return true;}
 delete(key:string){const e=this.entries.get(key);if(!e)return;this.entries.delete(key);this.used-=e.bytes;this.release(e.value);}
 clear(){for(const key of [...this.entries.keys()])this.delete(key);}
}
