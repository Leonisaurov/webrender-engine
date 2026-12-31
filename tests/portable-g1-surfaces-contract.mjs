import test from 'node:test';
import assert from 'node:assert/strict';
import { CanvasRecorder } from '../android/engine/canvas-recorder.ts';
import { AGDL,AGDL2,decode,decodeV2,encodeV2,identity } from '../src/engine/graphics/portable-display-list.ts';
import { negotiatePortableRecorder } from '../src/engine/graphics/portable-recorder-admission.ts';
import { replayPortableCanvas2DV2 } from '../src/engine/graphics/portable-canvas2d.ts';
const g=7,w=96,h=64,caps={versions:[2],nestedSurfaces:true,linearGradients:true,surfacePatterns:true};
const encode=r=>negotiatePortableRecorder(r.commands,g,r.canvas.width,r.canvas.height,caps);
const bytes=r=>{const result=encode(r);assert.equal(result.kind,'portable',result.reason);assert.equal(result.version,2);return result.bytes;};
const color=(id=1)=>({op:'define',id,generation:g,argb:0xff123456});
const release=id=>({op:'release',id,generation:g});
const rect=id=>({op:'rect',id,generation:g,rect:[1/3,2.5,3.25,4],matrix:identity});
const child=()=>({generation:g,width:8,height:8,commands:[color(),rect(1),release(1)]});
const surface=(id=1,frame=child())=>({op:'surface',id,generation:g,frame});
const image=(id=1)=>({op:'image',id,generation:g,source:[0,0,8,8],dest:[2,3,8,8],matrix:identity,alpha:.7,smooth:true,quality:'low'});
const frame=commands=>({generation:g,width:w,height:h,commands});
test('negotiation is explicit and V1 cannot read V2',()=>{
 const r=new CanvasRecorder(w,h);r.context.fillStyle='#123456';r.context.fillRect(1,2,3,4);
 const old=negotiatePortableRecorder(r.commands,g,w,h,{versions:[1,2]});
 assert.equal(old.kind,'portable');assert.equal(old.version,1);decode(old.bytes,g,w,h);
 const next=bytes(r);assert.throws(()=>decode(next,g,w,h),RangeError);
 assert.throws(()=>decodeV2(old.bytes,g,w,h),RangeError);
 assert.equal(negotiatePortableRecorder(r.commands,g,w,h,{versions:[2]}).kind,'legacy');
 assert.equal(negotiatePortableRecorder(r.commands,g,w,h,{versions:[]}).kind,'legacy');
});
test('immutable snapshot identity, ordered last-use release, independent child scope and exact doubles',()=>{
 const sub=new CanvasRecorder(8,8);sub.context.fillStyle='#123456';sub.context.fillRect(1/3,2.5,3.25,4);
 const root=new CanvasRecorder(w,h);root.context.drawImage(sub.canvas,0,0);root.context.drawImage(sub.canvas,10,0);
 sub.context.fillStyle='#abcdef';sub.context.fillRect(0,0,8,8);root.context.drawImage(sub.canvas,20,0);
 const decoded=decodeV2(bytes(root),g,w,h);const defs=decoded.commands.filter(c=>c.op==='surface'),draws=decoded.commands.filter(c=>c.op==='image');
 assert.equal(defs.length,2);assert.equal(draws[0].id,draws[1].id);assert.notEqual(draws[1].id,draws[2].id);
 assert.equal(defs[0].frame.commands.find(c=>c.op==='rect').rect[0],1/3);
 assert.equal(defs[0].frame.commands.filter(c=>c.op==='rect').length,1);assert.equal(defs[1].frame.commands.filter(c=>c.op==='rect').length,2);
 for(const def of defs){const last=decoded.commands.findLastIndex(c=>c.op==='image'&&c.id===def.id);
  assert.equal(decoded.commands[last+1].op,'release');assert.equal(decoded.commands[last+1].id,def.id);}
 assert.deepEqual(encodeV2(decoded),bytes(root));
});
test('v2 rejects wrong kinds, release order, stale IDs, nested generation, cycle and budgets',()=>{
 const d=surface(),draw=image();
 for(const commands of [[draw],[d,release(1),draw],[d,draw],[d,d,release(1)],
 [d,{...rect(1)},release(1)],[color(),draw,release(1)],[d,{...draw,generation:g+1},release(1)],
 [surface(1,{...child(),generation:g+1}),release(1)],[d,{...draw,source:[0,0,9,8]},release(1)],
 [d,{...draw,alpha:1.01},release(1)],[d,{...draw,dest:[0,0,-1,8]},release(1)]])assert.throws(()=>encodeV2(frame(commands)),RangeError);
 const cyclic=frame([]);cyclic.commands.push(surface(1,cyclic),release(1));assert.throws(()=>encodeV2(cyclic),/cyclic/);
 let nested=child();for(let i=0;i<AGDL2.maxSurfaceDepth+1;i++)nested={generation:g,width:8,height:8,commands:[surface(1,nested),release(1)]};assert.throws(()=>encodeV2(frame([surface(1,nested),release(1)])),/budget/);
 assert.throws(()=>encodeV2(frame([surface(1,{generation:g,width:4096,height:2048,commands:[]}),release(1)])),/budget/);
});
test('linear gradient is precise, unsupported gradient/external image remain whole-frame legacy',()=>{
 const r=new CanvasRecorder(w,h),ctx=r.context;
 const gradient=ctx.createLinearGradient(0.3,1.7,20.1,25.5);gradient.addColorStop(0,'#000');gradient.addColorStop(.3333333333333333,'#123456');gradient.addColorStop(1,'#fff');
 ctx.fillStyle=gradient;ctx.fillRect(0,0,48,32);
 const f=decodeV2(bytes(r),g,w,h);const def=f.commands.find(c=>c.op==='gradient');
 assert.deepEqual(def.args,[.3,1.7,20.1,25.5]);assert.equal(def.stops[1].offset,.3333333333333333);
 const radial=ctx.createRadialGradient(0,0,1,10,10,8);radial.addColorStop(0,'#000');radial.addColorStop(1,'#fff');
 ctx.fillStyle=radial;ctx.fillRect(0,0,8,8);assert.equal(encode(r).kind,'legacy');
 const external=new CanvasRecorder(w,h);external.context.drawImage({__auroraAndroidImageId:'resource',width:8,height:8},0,0);
 assert.equal(encode(external).kind,'legacy');
});
test('malformed nested bytes preflight rejects before any canvas operation',()=>{
 const good=encodeV2(frame([surface(),image(),release(1)]));
 const mutate=(word,value)=>{let b=good.slice();new DataView(b.buffer).setUint32(word*4,value,true);return b;};
 // 8 header + opcode/length + id/generation + dimensions = nested header at word 14
 const ctx=new Proxy({canvas:{width:w,height:h}},{get(t,k){if(k==='canvas')return t.canvas;throw Error('draw before validation');}});
 for(const b of [mutate(14,0),mutate(15,1),mutate(16,0xffffffff),mutate(18,g+1),good.slice(0,-4)]){
   assert.throws(()=>replayPortableCanvas2DV2(ctx,b,g),RangeError);
 }
 assert.throws(()=>replayPortableCanvas2DV2(ctx,good,g+1),RangeError);
 const scratch=new Uint8Array(AGDL.maxBytes),owned=encodeV2(frame([surface(),image(),release(1)]),scratch);scratch.fill(0);assert.deepEqual(owned,good);
});

test('pattern pins immutable source until ordered release, capability is required',()=>{
 const source=new CanvasRecorder(8,8);source.context.fillStyle='#123456';source.context.fillRect(0,0,8,8);
 const root=new CanvasRecorder(w,h);root.context.drawImage(source.canvas,0,0);
 const pattern=root.context.createPattern(source.canvas,'repeat-x');pattern.setTransform({a:1,d:1,e:.25,f:.75});
 root.context.fillStyle=pattern;root.context.fillRect(0,10,25,8);root.context.drawImage(source.canvas,20,0);
 assert.equal(negotiatePortableRecorder(root.commands,g,w,h,{versions:[2],nestedSurfaces:true,linearGradients:true}).kind,'legacy');
 const f=decodeV2(bytes(root),g,w,h),surfaceDefs=f.commands.filter(c=>c.op==='surface'),patterns=f.commands.filter(c=>c.op==='pattern');
 assert.equal(surfaceDefs.length,1);assert.equal(patterns.length,1);assert.equal(patterns[0].sourceId,surfaceDefs[0].id);
 const p=patterns[0],s=surfaceDefs[0];assert.deepEqual(p.matrix,[1,0,0,1,.25,.75]);
 const pr=f.commands.findIndex(c=>c.op==='release'&&c.id===p.id),sr=f.commands.findIndex(c=>c.op==='release'&&c.id===s.id);
 assert.ok(pr<sr);
 assert.throws(()=>encodeV2({...f,commands:f.commands.map((c,i)=>i===pr?release(s.id):i===sr?release(p.id):c)}),/dependent pattern/);
 const outside=new CanvasRecorder(w,h),external=outside.context.createPattern({__auroraAndroidImageId:'external',width:8,height:8});
 outside.context.fillStyle=external;outside.context.fillRect(0,0,16,16);assert.equal(encode(outside).kind,'legacy');
});
