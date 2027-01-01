import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
const base='6141a5b4fabf91769e656e03291b2b3fb298521d';
try {execFileSync('git',['cat-file','-e',base+'^{commit}']);}catch{execFileSync('git',['fetch','--no-tags','--depth=1','origin',base]);}
const old=execFileSync('git',['show',base+':android/engine/canvas-recorder.ts'],{encoding:'utf8'});
const now=await readFile('android/engine/canvas-recorder.ts','utf8');
async function importRecorder(s){const {code}=await transform(s,{loader:'ts',format:'esm'});return (await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).CanvasRecorder;}
const constructors=await Promise.all([importRecorder(old),importRecorder(now)]);
function fixtures(C){
  const r=new C(240,120),c=r.context;
  const outputs=[];
  c.fillStyle='#123456';c.fillRect(1,2,3,4);c.fillText('México 🌎 漢字',8,20);
  c.beginPath();c.moveTo(0,0);for(let i=0;i<500;i++)c.lineTo(i/10,i%31);c.stroke();
  let g=c.createLinearGradient(0,0,10,10);g.addColorStop(0,'#aabbcc');g.addColorStop(1,'red');c.fillStyle=g;c.fillRect(0,0,10,10);
  outputs.push(r.toJSON());outputs.push(r.toJSON());
  const off=new C(16,16);off.context.fillRect(0,0,16,16);c.drawImage(off.canvas,0,0);
  outputs.push(r.toJSON());
  off.context.fillStyle='red';off.context.fillRect(1,1,8,8);c.drawImage(off.canvas,10,10);outputs.push(r.toJSON());
  const pattern=c.createPattern(off.canvas,'repeat');assert(pattern);c.fillStyle=pattern;c.fillRect(2,2,15,15);outputs.push(r.toJSON());
  // Native image pattern (no snapshot) and nested image+pattern controls.
  const nativeImage={__auroraAndroidImageId:'fixture-image',naturalWidth:4,naturalHeight:4,width:4,height:4};
  const nativePattern=c.createPattern(nativeImage,'repeat');assert(nativePattern);c.fillStyle=nativePattern;c.fillRect(1,1,7,7);outputs.push(r.toJSON());
  r.resetCommands();outputs.push(r.toJSON());
  return outputs;
}
assert.deepEqual(fixtures(constructors[1]),fixtures(constructors[0]));
for (const C of constructors){
  const r=new C(1,1);
  for(let i=0;i<10001;i++)r.commands.push({op:'clear'});
  assert.throws(()=>r.toJSON(),/exceeds.*commands/);
  r.resetCommands();
  r.commands.push({op:'text',text:'界'.repeat(350000)});
  assert.throws(()=>r.toJSON(),/serialization limit/);
  r.resetCommands();assert.equal(r.toJSON(),'[]');
  // Direct adversarial nested shapes exercise original aggregate limits and fallback.
  const cycle={commands:[]};cycle.commands.push({op:'image',__sourceSnapshot:cycle});r.commands.push({op:'image',__sourceSnapshot:cycle});assert.throws(()=>r.toJSON(),/cyclic/);
  r.resetCommands();let deep={commands:[]};for(let i=0;i<14;i++)deep={commands:[{op:'image',__sourceSnapshot:deep}]};r.commands.push({op:'image',__sourceSnapshot:deep});assert.throws(()=>r.toJSON(),/nesting exceeds/);
  r.resetCommands();const nested={commands:[{op:'text',text:'界'.repeat(175000)}]};r.commands.push({op:'image',__sourceSnapshot:nested},{op:'image',__sourceSnapshot:nested});assert.throws(()=>r.toJSON(),/serialization limit/);
  r.resetCommands();const proto=JSON.parse('{"op":"clear","__proto__":{"trap":1}}');r.commands.push(proto);assert.deepEqual(JSON.parse(r.toJSON()),[{op:'clear'}]);
  r.resetCommands();const odd={op:'image',commands:['overwritten'],__sourceSnapshot:{commands:[{op:'clear'}]}};r.commands.push(odd);assert.deepEqual(JSON.parse(r.toJSON()),[{op:'image',commands:[{op:'clear'}]}]);
}
console.log('ANDROID_RECORDER_EXACT_BYTES_OK flat path/text Unicode/gradient, nested snapshot, pattern, reset & strict count/UTF8 bounds');
