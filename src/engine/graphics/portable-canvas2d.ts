import { decode, decodeV2, type FrameV2, type Segment } from './portable-display-list.ts';

/** Internal V1 pilot. Replay only on a fresh/reset engine-owned context. */
export function replayPortableCanvas2D(ctx: CanvasRenderingContext2D, bytes: Uint8Array, generation: number):void {
  replayFrame(ctx,decode(bytes,generation,ctx.canvas.width,ctx.canvas.height));
}
/** Explicit V2 opt-in; full recursive validation precedes any backend drawing.
 * A backend allocation failure makes the caller discard the target; this
 * test-only route is not installed as a production renderer. */
export function replayPortableCanvas2DV2(ctx: CanvasRenderingContext2D,bytes:Uint8Array,generation:number):void {
  replayFrame(ctx,decodeV2(bytes,generation,ctx.canvas.width,ctx.canvas.height));
}
type Resource = {kind:'paint';value:string|CanvasGradient|CanvasPattern}|{kind:'surface';canvas:HTMLCanvasElement};
function replayFrame(ctx:CanvasRenderingContext2D,frame:FrameV2):void {
  const resources=new Map<number,Resource>();
  const paint=(id:number)=>{
    const r=resources.get(id);if(r?.kind!=='paint')throw new RangeError('AGDL: invalid paint resource');return r.value;
  };
  const release=(id:number)=>{
    const r=resources.get(id);resources.delete(id);
    // Source surfaces are owned by this frame; no external canvas or cache.
    // Native drawImage captures a source snapshot at call time, so the
    // last-use release can immediately retire the offscreen backing.
    if(r?.kind==='surface'){r.canvas.width=0;r.canvas.height=0;}
  };
  const color=(argb:number)=>'#'+(argb&0xffffff).toString(16).padStart(6,'0');
  const path=(segments:readonly Segment[])=>{
    ctx.beginPath();
    for(const s of segments){
      switch(s[0]){
        case 'M':ctx.moveTo(s[1],s[2]);break;
        case 'L':ctx.lineTo(s[1],s[2]);break;
        case 'Q':ctx.quadraticCurveTo(s[1],s[2],s[3],s[4]);break;
        case 'C':ctx.bezierCurveTo(s[1],s[2],s[3],s[4],s[5],s[6]);break;
        case 'Z':ctx.closePath();break;
      }
    }
  };
  let depth=0;ctx.save();
  try{
    ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
    ctx.filter='none';ctx.shadowColor='transparent';
    for(const c of frame.commands){
      switch(c.op){
        case 'define':resources.set(c.id,{kind:'paint',value:color(c.argb)});break;
        case 'gradient':{
          ctx.save();let gradient:CanvasGradient;try{ctx.setTransform(1,0,0,1,0,0);gradient=ctx.createLinearGradient(...c.args);for(const stop of c.stops)gradient.addColorStop(stop.offset,color(stop.argb));}
          finally{ctx.restore();}
          resources.set(c.id,{kind:'paint',value:gradient});break;
        }
        case 'surface':{
          const canvas=document.createElement('canvas');canvas.width=c.frame.width;canvas.height=c.frame.height;
          // Track before rendering to retire even if a nested backend throws.
          resources.set(c.id,{kind:'surface',canvas});
          const surface=canvas.getContext('2d');if(!surface)throw new Error('AGDL: backend surface allocation failed');
          replayFrame(surface,c.frame);break;
        }
        case 'pattern':{
          const source=resources.get(c.sourceId);if(source?.kind!=='surface')throw new RangeError('AGDL: invalid pattern source');
          const pattern=ctx.createPattern(source.canvas,c.repetition);if(!pattern)throw new Error('AGDL: backend pattern allocation failed');
          const [a,b,cc,d,e,f]=c.matrix;pattern.setTransform({a,b,c:cc,d,e,f});
          resources.set(c.id,{kind:'paint',value:pattern});break;
        }
        case 'release':release(c.id);break;
        case 'save':ctx.save();++depth;break;
        case 'restore':ctx.restore();--depth;break;
        case 'clip':path(c.segments);ctx.clip(c.rule);break;
        case 'fill':ctx.fillStyle=paint(c.id);path(c.segments);ctx.fill(c.rule);break;
        case 'clear':case 'rect':ctx.save();
          try{ctx.setTransform(...c.matrix);if(c.op==='clear')ctx.clearRect(...c.rect);
            else{ctx.fillStyle=paint(c.id);ctx.fillRect(...c.rect);}}
          finally{ctx.restore();}
          break;
        case 'image':{
          const r=resources.get(c.id);if(r?.kind!=='surface')throw new RangeError('AGDL: invalid image resource');
          ctx.save();
          try{ctx.setTransform(...c.matrix);ctx.globalAlpha=c.alpha;ctx.imageSmoothingEnabled=c.smooth;ctx.imageSmoothingQuality=c.quality;
            ctx.drawImage(r.canvas,...c.source,...c.dest);}
          finally{ctx.restore();}
          break;
        }
      }
    }
  }finally{for(const id of resources.keys())release(id);while(depth>0){ctx.restore();--depth;}ctx.restore();}
}
