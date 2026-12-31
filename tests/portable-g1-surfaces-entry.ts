import { RenderEngine } from '../src/engine/engine.ts';
import { PaintEngine, type PaintOptions } from '../src/engine/paint/painter.ts';
import { CanvasRecorder } from '../android/engine/canvas-recorder.ts';
import { AGDL } from '../src/engine/graphics/portable-display-list.ts';
import { negotiatePortableRecorder } from '../src/engine/graphics/portable-recorder-admission.ts';
import { replayPortableCanvas2DV2 } from '../src/engine/graphics/portable-canvas2d.ts';

// Test-only, same production layout Box tree for direct and recorded paints.
// No binary mode is installed on RenderEngine, no native/JNI/presentation claim.
const W=640,H=480,caps={versions:[2] as const,nestedSurfaces:true,linearGradients:true,surfacePatterns:true};
const fixture=(count:number,kind:string)=>{
  const shapes=Array.from({length:count},(_,i)=>`<div class="shape" style="left:${(i%10)*57+12}px;top:${Math.floor(i/10)*36+12}px;background:${['#204080','#de7940','#48785a','#5b3e81'][i%4]};${kind==='rounded'?'border-radius:5px;':''}"></div>`).join('');
  return `<!doctype html><html><head><style>*{box-sizing:border-box}html,body{margin:0;padding:0;background:#f8fafc}body{position:relative;width:640px;height:720px}.shape{position:absolute;width:48px;height:28px}#marker{position:absolute;width:36px;height:24px;left:8px;top:380px;background:#17844d}${kind==='gradient'?'#marker{background:linear-gradient(90deg,#000,#fff)}':kind==='unsupported'?'#marker{background:radial-gradient(circle,#000,#fff)}':''}</style></head><body>${shapes}<div id="marker"></div></body></html>`;
};
function canvas(width:number,height:number){
  const el=document.createElement('canvas');el.width=width;el.height=height;
  return el.getContext('2d')!;
}
// Mirror android/engine/entry.ts's recorder-backed host document during
// the recorded paint only. Mixing native HTMLCanvas scratch with a recorder
// silently drops drawImage in the existing recorder; fail closed in the lab.
function makeRecorder(width:number,height:number){
  const value=new CanvasRecorder(width,height);
  const ctx=value.context,draw=ctx.drawImage;
  ctx.drawImage=function(source:any,...args:number[]){
    const known=source&&typeof source==='object'&&(CanvasRecorder as any).recorders.has(source);
    if(!known&&typeof source?.__auroraAndroidImageId!=='string')throw new Error('Unrepresented host scratch image');
    return draw.call(this,source,...args);
  };
  return value;
}
function withRecorderSurfaces<T>(fn:()=>T):T {
  const create=document.createElement;
  (document as any).createElement=function(tag:string,...args:any[]){
    return tag.toLowerCase()==='canvas'?makeRecorder(1,1).canvas:(create as any).call(document,tag,...args);
  };
  try{return fn();}finally{(document as any).createElement=create;}
}
function delta(a:Uint8ClampedArray,b:Uint8ClampedArray){
  let changed=0,max=0;for(let i=0;i<a.length;i+=4){let d=0;for(let j=0;j<4;j++)d=Math.max(d,Math.abs(a[i+j]-b[i+j]));if(d)changed++;max=Math.max(max,d);}return {pixels:a.length/4,changed,max};
}
const now=()=>performance.now();
const timing=(samples:number[])=>{const v=[...samples].sort((a,b)=>a-b);return {n:v.length,p50:v.length?v[Math.floor(v.length*.5)]:null,p95:v.length?v[Math.ceil(v.length*.95)-1]:null};};
(globalThis as any).__runG0MatchedPlanner=async()=>{
 const result:any[]=[];
 for(const kind of ['solid','rounded','gradient','unsupported'])for(const count of (kind==='unsupported'||kind==='gradient'?[4]:[12,72]))for(const dpr of [1,2]){
   const width=W*dpr,height=H*dpr;
   const engine=new RenderEngine({canvas:canvas(width,height).canvas,viewport:{width:W,height:H},dpr,showScrollbars:false,pageScripting:{javascript:false,lua:false}});
   const direct=canvas(width,height),replayed=canvas(width,height);
   const directPainter=new PaintEngine(direct,()=>null);
   const scratch=new Uint8Array(AGDL.maxBytes);
   const samples:any[]=[];const parity:any[]=[];
   try{
     const start=now();await engine.loadDocument(fixture(count,kind),location.href);engine.flushLayout();
     const initialLoadMs=now()-start;
     if(!engine.rootBox)throw new Error('missing production layout tree');
     for(let frame=-6;frame<24;frame++){
       const phase=frame+6, generation=phase+1;
       const marker=engine.document!.getElementById('marker')!;
       const layoutStart=now();
       marker.style.setProp('left',`${(phase*17)%500+8}px`);
       if(kind==='solid'||kind==='rounded')marker.style.setProp('background-color',phase%2?'#bc4a21':'#17844d');
       engine.invalidate('style');engine.flushLayout();
       const layoutMs=now()-layoutStart;
       const root=engine.rootBox!;
       const opts:PaintOptions={scrollX:0,scrollY:phase%3===0?72:0,viewportWidth:W,viewportHeight:H,dpr,showScrollbars:false,styleVersion:generation,backdropRevision:generation};
       let directMs=0,recordMs=0,legacyEncodeMs=0,admissionEncodeMs=0,replayMs=0;
       let bytes=0,legacyBytes=0,commands=0,binaryReason='';
       let admitted=false;
       const paintDirect=()=>{let t=now();directPainter.paint(root,opts);directMs=now()-t;};
       const paintRecorded=()=>{
         const begin=now();const recorder=makeRecorder(width,height);
         const painter=new PaintEngine(recorder.context,()=>null);
         try{
           withRecorderSurfaces(()=>painter.paint(root,opts));recordMs=now()-begin;commands=recorder.commands.length;
           let t=now();let json=recorder.toJSON();legacyEncodeMs=now()-t;legacyBytes=new TextEncoder().encode(json).length;
           t=now();const route=negotiatePortableRecorder(recorder.commands,generation,width,height,caps,scratch);admissionEncodeMs=now()-t;
           if(route.kind!=='portable'){binaryReason=route.reason;return;}
           admitted=true;bytes=route.bytes.byteLength;
           t=now();replayPortableCanvas2DV2(replayed,route.bytes,generation);replayMs=now()-t;
         }catch(error){
           if(kind!=='unsupported')throw error;
           binaryReason='recorder legacy path: '+String(error);
         }finally{painter.dispose();}
       };
       // Alternating order; synchronous call timings only, no GPU readback per sample.
       if(phase%2===0){paintDirect();paintRecorded();}else{paintRecorded();paintDirect();}
       if(frame>=0)samples.push({frame,layoutMs,directMs,recordMs,legacyEncodeMs,admissionEncodeMs,replayMs,bytes,legacyBytes,commands,admitted,binaryReason});
     }
     // Separate deterministic pixel qualification, avoiding readback inside warm timings.
     for(const phase of [0,7,15,23]){
       const generation=100+phase,marker=engine.document!.getElementById('marker')!;
       marker.style.setProp('left',`${(phase*17)%500+8}px`);
       if(kind==='solid'||kind==='rounded')marker.style.setProp('background-color',phase%2?'#bc4a21':'#17844d');
       engine.invalidate('style');engine.flushLayout();
       const opts:PaintOptions={scrollX:0,scrollY:phase%3===0?72:0,viewportWidth:W,viewportHeight:H,dpr,showScrollbars:false,styleVersion:generation,backdropRevision:generation};
       const root=engine.rootBox!;directPainter.paint(root,opts);
       const recorder=makeRecorder(width,height),painter=new PaintEngine(recorder.context,()=>null);
       try{
         withRecorderSurfaces(()=>painter.paint(root,opts));
         const route=negotiatePortableRecorder(recorder.commands,generation,width,height,caps,scratch);
         if(route.kind==='legacy'){parity.push({phase,admitted:false,reason:route.reason});continue;}
         replayPortableCanvas2DV2(replayed,route.bytes,generation);
         const t=now(),a=direct.getImageData(0,0,width,height).data,directReadbackMs=now()-t;
         const q=now(),b=replayed.getImageData(0,0,width,height).data,replayReadbackMs=now()-q;
         parity.push({phase,admitted:true,...delta(a,b),directReadbackMs,replayReadbackMs,probe:Array.from(a.slice(4*width+4,4*width+8))});
       }catch(error){if(kind!=='unsupported')throw error;parity.push({phase,admitted:false,reason:'recorder legacy path: '+String(error)});}
       finally{painter.dispose();}
     }
     const valid=samples.filter(x=>x.admitted);
     const stats:any={};for(const name of ['layoutMs','directMs','recordMs','legacyEncodeMs','admissionEncodeMs','replayMs'])stats[name]=timing((name==='layoutMs'||name==='directMs'?samples:valid).map(x=>x[name]));
     stats.recordEncodeReplayMs=timing(valid.map(x=>x.recordMs+x.admissionEncodeMs+x.replayMs));
     result.push({kind,count,dpr,width,height,initialLoadMs,samples,parity,admitted:valid.length,summary:stats});
   }finally{directPainter.dispose();engine.destroy();}
 }
 const snapshotProof=(()=>{
   const output=canvas(96,64),other=canvas(96,64),childCtx=canvas(16,16),midCtx=canvas(32,24);
   const r=makeRecorder(96,64),child=makeRecorder(16,16),mid=makeRecorder(32,24);
   const draw=(target:any,sub:any,inter:any)=>{
     sub.fillStyle='#ff0000';sub.fillRect(0,0,16,16);sub.fillStyle='#008040';sub.fillRect(2,3,8,9);
     inter.drawImage(sub.canvas,0,0);inter.drawImage(sub.canvas,16,0);
     target.imageSmoothingEnabled=false;target.drawImage(inter.canvas,0,0);
     sub.fillStyle='#1248fc';sub.fillRect(0,0,16,16);
     target.save();target.translate(3.25,2.5);target.globalAlpha=.65;target.imageSmoothingEnabled=true;
     target.drawImage(sub.canvas,1,1,10,10,40,10,20,20);target.restore();
     target.drawImage(inter.canvas,0,30); // old immutable nested snapshot after child mutation
   };
   draw(output,childCtx,midCtx);draw(r.context,child.context,mid.context);
   const route=negotiatePortableRecorder(r.commands,42,96,64,caps);
   if(route.kind!=='portable')throw Error(route.reason);replayPortableCanvas2DV2(other,route.bytes,42);
   const a=output.getImageData(0,0,96,64).data,b=other.getImageData(0,0,96,64).data;
   return {...delta(a,b),bytes:route.bytes.byteLength,legacyBytes:new TextEncoder().encode(r.toJSON()).length,probes:[[1,1],[17,1],[4,31],[47,17]].map(([x,y])=>Array.from(b.slice(4*(96*y+x),4*(96*y+x)+4)))};
 })();
 return {snapshotProof,browser:navigator.userAgent,devicePixelRatio,scope:'real host Canvas2D vs production PaintEngine on recorder with same layout tree and negotiated AGDL/2; synchronous stage timings and separate pixel reads, no JNI/presentation',fixtures:result};
};
