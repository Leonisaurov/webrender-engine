import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { CanvasRecorder } from '../android/engine/canvas-recorder';
const [mode,out]=process.argv.slice(2);assert(['prior','candidate'].includes(mode));fs.mkdirSync(out,{recursive:true});
(globalThis as any).document={createElement(name:string){assert.equal(name,'canvas');return new CanvasRecorder(1,1).canvas;}};
const { PaintEngine }=await import('../src/engine/paint/painter');
const W=160,H=120;
const box:any={x:24,y:18,width:100,height:60,borderRadius:[[0,0],[0,0],[0,0],[0,0]],style:{get(name:string){return name==='backdrop-filter'?'blur(8px)':'none';}},element:{ownerDocument:{}}};
function state(r:CanvasRecorder){const c=r.context,t=c.getTransform();return {transform:[t.a,t.b,t.c,t.d,t.e,t.f],alpha:c.globalAlpha,fill:c.fillStyle,clip:(r as any).state.clipActive};}
function balance(commands:any[]){let depth=0,min=0;for(const c of commands){if(c.op==='save')depth++;if(c.op==='restore')depth--;min=Math.min(min,depth);}return {depth,min};}
const results:any[]=[];
for(const kind of ['success','draw-throw','restore-throw']){
 const recorder=new CanvasRecorder(W,H),ctx=recorder.context,engine=new PaintEngine(ctx,()=>null);
 ctx.clearRect(0,0,W,H);ctx.fillStyle='#dd3366';ctx.fillRect(0,0,W/2,H);ctx.fillStyle='#3355dd';ctx.fillRect(W/2,0,W/2,H);
 ctx.save();ctx.setTransform(1,0,0,1,7,9);ctx.globalAlpha=.6;ctx.fillStyle='#fedcba';
 const before=state(recorder),originalDraw=ctx.drawImage,originalRestore=ctx.restore;
 if(kind==='draw-throw')ctx.drawImage=()=>{throw new Error('fixture final canvas draw refused before append');};
 if(kind==='restore-throw')ctx.restore=()=>{throw new Error('fixture restore refused');};
 let thrown='';try{(engine as any).paintBackdropFilter(box,{ctx,opts:{dpr:1,scrollX:0,scrollY:0,styleVersion:1}});}
 catch(e){thrown=String(e);}
 const after=state(recorder);ctx.drawImage=originalDraw;ctx.restore=originalRestore;
 const stats={...(engine.stats as any)};
 if(kind==='restore-throw'){
  assert.equal(Boolean(thrown),mode==='candidate');if(mode==='candidate')assert.match(thrown,/fixture restore refused/);
  results.push({kind,before,after,thrown,stats});continue;
 }
 assert.equal(thrown,'');
 if(kind==='success'||mode==='candidate')assert.deepEqual(after,before,'caller clip/transform/alpha/fill state must survive');
 else{assert.notDeepEqual(after,before,'prior leak must reproduce');assert.equal(after.clip,true);assert.deepEqual(after.transform,[1,0,0,1,0,0]);}
 ctx.restore();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.fillStyle='#00ff00';ctx.fillRect(0,0,12,12);
 const json=recorder.toJSON(),commands=JSON.parse(json),depth=balance(commands);
 if(kind==='draw-throw'&&mode==='prior')assert.equal(depth.depth,1);else assert.deepEqual(depth,{depth:0,min:0});
 if(mode==='candidate'){assert.equal(stats.backdropFallbacks,kind==='draw-throw'?1:0);assert.equal(stats.backdropFallbackReason,kind==='draw-throw'?'fixture final canvas draw refused before append':'');}
 fs.writeFileSync(path.join(out,kind+'.json'),json);results.push({kind,before,after,thrown,stats,balance:depth,commands:commands.length});
}
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(results,null,2)+'\n');
console.log('ACTUAL_PAINTER_BACKDROP_STATE',mode,JSON.stringify(results));
