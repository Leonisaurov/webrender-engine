// Device-pixel damage grid. All rectangles are half-open; snapping to tiles
// avoids fractional clip seams and conservatively covers antialiased edges.
export interface Rect { x:number; y:number; w:number; h:number }
export function intersects(a:Rect,b:Rect){return a.w>0&&a.h>0&&b.w>0&&b.h>0&&a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;}
export function touchesDamage(rect:Rect,damage:readonly Rect[],pad=0){return damage.some(d=>intersects({x:rect.x-pad,y:rect.y-pad,w:rect.w+pad*2,h:rect.h+pad*2},d));}
export class TileDamage {
  private tiles=new Set<number>();private all=false;readonly columns:number;readonly rows:number;
  readonly width:number;readonly height:number;readonly tile:number;
  constructor(width:number,height:number,tile=64){if(![width,height,tile].every(Number.isInteger)||width<1||height<1||tile<1||width*height>67_108_864)throw new RangeError('Damage dimensions');this.width=width;this.height=height;this.tile=tile;this.columns=Math.ceil(width/tile);this.rows=Math.ceil(height/tile);if(this.columns*this.rows>65536)throw new RangeError('Damage tile count');}
  full(){this.all=true;this.tiles.clear();}
  mark(rect:Rect,pad=0){if(this.all)return;if(![rect.x,rect.y,rect.w,rect.h,pad].every(Number.isFinite)||rect.w<0||rect.h<0||pad<0){this.full();return;}if(rect.w===0||rect.h===0)return;const x0=Math.max(0,Math.floor((rect.x-pad)/this.tile)),y0=Math.max(0,Math.floor((rect.y-pad)/this.tile)),x1=Math.min(this.columns,Math.ceil((rect.x+rect.w+pad)/this.tile)),y1=Math.min(this.rows,Math.ceil((rect.y+rect.h+pad)/this.tile));for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)this.tiles.add(y*this.columns+x);}
  get count(){return this.all?this.columns*this.rows:this.tiles.size;}
  rects():Rect[]{if(this.all)return[{x:0,y:0,w:this.width,h:this.height}];const out:Rect[]=[];for(let y=0;y<this.rows;y++){let x=0;while(x<this.columns){if(!this.tiles.has(y*this.columns+x)){x++;continue;}const start=x;while(x<this.columns&&this.tiles.has(y*this.columns+x))x++;const left=start*this.tile,top=y*this.tile;out.push({x:left,y:top,w:Math.min(this.width,x*this.tile)-left,h:Math.min(this.tile,this.height-top)});}}return out;}
  get area(){return this.rects().reduce((n,r)=>n+r.w*r.h,0);}
}
// Only an explicitly conservative subset can use clipped document repaint.
// Unknown effects or coordinates trigger the existing full CSS painter.
export function simpleDamageTree(root:any):boolean{
  const seen=new Set<any>(),stack=[root,...(root._rootAbsoluteBoxes??[])];if(root._rootModalBoxes?.length)return false;
  while(stack.length){const b=stack.pop();if(!b||seen.has(b))continue;seen.add(b);if(seen.size>50000)return false;const s=b.style;if(!s||typeof s.get!=='function'||b.scroll||b.sticky||b.transform||b.transform3D||b.opacity!==1||b.positioned==='fixed'||b.positioned==='sticky'||['svg','video'].includes(b.element?.tagName))return false;
    for(const [key,normal]of [['filter','none'],['backdrop-filter','none'],['-webkit-backdrop-filter','none'],['mask-image','none'],['-webkit-mask-image','none'],['clip-path','none'],['mix-blend-mode','normal'],['isolation','auto'],['perspective','none']]){const value=s.get(key);if(value&&value!==normal)return false;}
    for(const child of b.children??[])stack.push(child);
  }return true;
}
export function canvasDamageRects(nodes:Iterable<any>,width:number,height:number,dpr:number,scrollX=0,scrollY=0):Rect[]|null{
  if(![dpr,scrollX,scrollY].every(Number.isFinite)||dpr<=0||dpr>8)return null;let damage:TileDamage;try{damage=new TileDamage(Math.round(width*dpr),Math.round(height*dpr));}catch{return null;}
  for(const node of nodes){const b=node._primaryBox;if(!b||b.element!==node||!Number.isFinite(b.contentX)||!Number.isFinite(b.contentY))return null;damage.mark({x:(b.contentX-scrollX)*dpr,y:(b.contentY-scrollY)*dpr,w:b.contentW*dpr,h:b.contentH*dpr},2);}
  if(damage.area>damage.width*damage.height*.5||damage.count>512)return null;
  return damage.rects().map(r=>({x:r.x/dpr,y:r.y/dpr,w:r.w/dpr,h:r.h/dpr}));
}
