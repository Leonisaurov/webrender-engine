import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CanvasRecorder } from '../android/engine/canvas-recorder.ts';
const out=process.argv[2];fs.mkdirSync(out,{recursive:true});
// This is a test-only model, not a proposed global replay policy. Only nested
// immutable image/pattern snapshots are finalized. The root is left untouched.
function commandDepth(commands:any[]){
  let depth=0,max=0;
  for(const c of commands){if(c.op==='save'){depth++;max=Math.max(max,depth);if(depth>128)throw Error('save overflow');}
    if(c.op==='restore'){if(!depth)throw Error('restore underflow');depth--;}}
  return {depth,max};
}
function finalizeSnapshots(commands:any[],level=0):any[]{
  if(level>6)throw Error('nesting');
  const copy=commands.map(c=>{
    const n={...c};
    if(c.commands)n.commands=finalizeSnapshots(c.commands,level+1);
    if(c.pattern?.commands)n.pattern={...c.pattern,commands:finalizeSnapshots(c.pattern.commands,level+1)};
    return n;
  });
  const {depth}=commandDepth(copy);
  if(level===0&&depth)throw Error('unbalanced root');
  for(let i=0;i<depth;i++)copy.push({op:'restore'});
  return copy;
}
function budget(commands:any[],level=0):number{
  if(level>6)throw Error('nesting');
  let count=commands.length;
  for(const c of commands){if(c.commands)count+=budget(c.commands,level+1);if(c.pattern?.commands)count+=budget(c.pattern.commands,level+1);}
  if(count>10000)throw Error('command budget');return count;
}
const cases=[];
function makeSource(width:number,height:number){
  const source=new CanvasRecorder(width,height),c=source.context;
  c.fillStyle='#d03040';c.fillRect(0,0,width,height);
  for(let i=0;i<6;i++){
    c.save();c.translate(1,1);
    c.beginPath();c.rect(3,2,width-12,height-12);c.clip();
  }
  c.fillStyle='#20a060';c.fillRect(0,0,width,height);
  return source;
}
for(const mode of ['copy','backdrop']) {
  const width=mode==='copy'?120:640,height=mode==='copy'?80:400;
  const source=makeSource(width,height),c=source.context;
  const stage=new CanvasRecorder(mode==='copy'?120:80,mode==='copy'?80:11);
  if(mode==='copy')stage.context.drawImage(source.canvas,0,0);
  else stage.context.drawImage(source.canvas,0,0,640,88,0,0,80,11);
  // Prove copying did not unwind or mutate the source; subsequent source
  // restore and draw must not alter its already-retained snapshot.
  const retainedBefore=stage.toJSON();
  assert.equal(commandDepth(JSON.parse(source.toJSON())).depth,6);
  for(let i=0;i<6;i++)c.restore();
  c.fillStyle='#2040d0';c.fillRect(0,0,width,height);
  assert.equal(commandDepth(JSON.parse(source.toJSON())).depth,0);
  assert.equal(stage.toJSON(),retainedBefore,'snapshot must be immutable across source restores and repaint');
  const root=new CanvasRecorder(mode==='copy'?120:640,mode==='copy'?80:88);
  if(mode==='copy')root.context.drawImage(stage.canvas,0,0);
  else{
    const blur=new CanvasRecorder(80,11);
    blur.context.filter='blur(1px)';blur.context.drawImage(stage.canvas,0,0);
    root.context.drawImage(blur.canvas,0,0,640,88);
  }
  const fixed=JSON.parse(root.toJSON()),raw=structuredClone(fixed);
  // The actual candidate produced a finalized child prefix. Remove only its
  // six known final restores in a test copy to reconstruct the prior raw
  // proof; assert that independent test-only normalization recovers exact bytes.
  let child=raw;while(child.length===1&&child[0].commands)child=child[0].commands;
  assert.deepEqual(child.slice(-6),Array.from({length:6},()=>({op:'restore'})));
  child.splice(-6);
  assert.deepEqual(finalizeSnapshots(raw),fixed);
  const depths:number[]=[];
  const visit=(list:any[])=>{depths.push(commandDepth(list).depth);for(const cmd of list)if(cmd.commands)visit(cmd.commands);};
  visit(raw);assert.equal(depths.filter(x=>x===6).length,1);assert.equal(depths[0],0);
  assert.equal(budget(fixed)-budget(raw),6,'exactly six cloned restores must be charged');
  assert(Buffer.byteLength(JSON.stringify(fixed))<=1048576,'serialized byte budget');
  assert.equal(root.toJSON(),JSON.stringify(fixed),'actual finalized snapshot remains unchanged');
  fs.writeFileSync(path.join(out,mode+'-raw.json'),JSON.stringify(raw));
  fs.writeFileSync(path.join(out,mode+'-fixed.json'),JSON.stringify(fixed));
  cases.push({name:mode,width:root.canvas.width,height:root.canvas.height,depths,rawCount:budget(raw),normalizedCount:budget(fixed),rawBytes:Buffer.byteLength(JSON.stringify(raw)),normalizedBytes:Buffer.byteLength(JSON.stringify(fixed))});
}
// A resetCommands() while a context save is still active can produce a
// genuinely malformed recording prefix (restore with no recorded save).
// This must not be repaired merely by consulting the context stack.
const resetSource=new CanvasRecorder(32,32);
resetSource.context.save();resetSource.resetCommands();resetSource.context.restore();
resetSource.context.fillRect(0,0,32,32);
const resetCopy=new CanvasRecorder(32,32);
assert.throws(()=>resetCopy.context.drawImage(resetSource.canvas,0,0),/restore underflow/);
const mismatch=new CanvasRecorder(32,32);mismatch.context.save();mismatch.resetCommands();
assert.throws(()=>resetCopy.context.drawImage(mismatch.canvas,0,0),/disagrees with recorded prefix/);
const many=new CanvasRecorder(16,16);many.context.save();
for(let i=0;i<4999;i++){many.context.save();many.context.restore();}
assert.equal(JSON.parse(many.toJSON()).length,9999);
assert.throws(()=>resetCopy.context.drawImage(many.canvas,0,0),/commands across layers|command limit/);
const invalid=[{op:'image',x:0,y:0,width:32,height:32,sourceX:0,sourceY:0,sourceWidth:32,sourceHeight:32,canvasWidth:32,canvasHeight:32,alpha:1,commands:[{op:'restore'}]}];
fs.writeFileSync(path.join(out,'reset-underflow.json'),JSON.stringify(invalid));
const base=JSON.parse(fs.readFileSync(path.join(out,'copy-raw.json'),'utf8'));
const malformed=structuredClone(base);malformed[0].commands[0].commands.unshift({op:'restore'});
assert.throws(()=>finalizeSnapshots(malformed),/restore underflow/);
const unbalancedRoot=[{op:'save'},...finalizeSnapshots(base)];assert.throws(()=>finalizeSnapshots(unbalancedRoot),/unbalanced root/);
const overflow=structuredClone(base);overflow[0].commands[0].commands.unshift(...Array.from({length:129},()=>({op:'save'})));assert.throws(()=>finalizeSnapshots(overflow),/save overflow/);
for(const [name,list] of [['nested-underflow',malformed],['root-unbalanced',unbalancedRoot],['nested-overflow',overflow]])fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(list));
fs.writeFileSync(path.join(out,'fixtures.json'),JSON.stringify(cases,null,2));
console.log('SNAPSHOT_PREFIX_GENERATED',JSON.stringify(cases));
