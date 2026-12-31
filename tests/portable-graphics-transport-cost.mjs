// Host-only codec experiment; no claim about JNI, presentation, frames or end-to-end rendering.
import { mkdir,writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { makeFixture,width,height,generation } from './portable-graphics-fixture.mjs';
import { tryEncodeRecorder } from '../src/engine/graphics/portable-recorder-admission.ts';
import { decode } from '../src/engine/graphics/portable-display-list.ts';
const f=makeFixture(),scratch=new Uint8Array(1_048_576);
const samples={legacyEncodeMs:[],legacyParseMs:[],binaryEncodeMs:[],binaryDecodeMs:[]};
let sink=0;
for(let i=-8;i<64;i++)for(let arm=0;arm<2;arm++){
 const binary=((i&1)===0)===(arm===0), start=performance.now();let encoded;
 for(let j=0;j<100;j++)encoded=binary?tryEncodeRecorder(f.recorder.commands,generation,width,height,scratch):f.recorder.toJSON();
 const mid=performance.now();
 if(binary && encoded.kind!=='portable')throw Error(encoded.reason);
 for(let j=0;j<100;j++)sink+=binary?decode(encoded.bytes,generation,width,height).commands.length:JSON.parse(encoded).length;
 const end=performance.now();
 if(i>=0){samples[binary?'binaryEncodeMs':'legacyEncodeMs'].push((mid-start)/100);samples[binary?'binaryDecodeMs':'legacyParseMs'].push((end-mid)/100);}
}
if(!sink)throw Error('measurement did not execute');
const summary={};for(const [key,values] of Object.entries(samples)){const s=[...values].sort((a,b)=>a-b);summary[key]={n:s.length,p50:(s[31]+s[32])/2,p95:s[Math.ceil(.95*s.length)-1]};}
const report={scope:'Node host only: JSON.parse is not native DisplayList.parse; no JNI or Canvas',node:process.version,platform:process.platform,arch:process.arch,width,height,generation,commands:f.recorder.commands.length,binaryBytes:f.bytes.length,legacyUtf8Bytes:Buffer.byteLength(f.json),scratchBytes:scratch.byteLength,summary,samples};
await mkdir('artifacts/portable-graphics',{recursive:true});
await writeFile('artifacts/portable-graphics/codec-cost.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({...report,samples:undefined},null,2));
