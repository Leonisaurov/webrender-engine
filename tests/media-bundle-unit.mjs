import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
const code=(await build({entryPoints:['scripts/converter/convert.ts'],bundle:true,write:false,format:'esm',platform:'node'})).outputFiles[0].text;
const {convertJsBundle,convert}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const html=await readFile('public/target/media-test/mse.html','utf8'),source=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const fixture={kind:'js-external',path:'mse-fixture.js',source:'var streamFixture='+JSON.stringify({codec:'video/mp4',segments:Array.from({length:4},()=> 'A'.repeat(10000))})+';'};
const bundle=(s=source,f=fixture)=>[f,{kind:'js-inline',source:s}];
test('actual MSE script and bounded 40 KiB literal fixture convert without blanketing arbitrary JS',()=>{
 const r=convertJsBundle(bundle());assert.equal(r.runtime,'seis-js-lua-binary-v1');assert.ok(r.code.length>40000&&r.code.length<100000);assert.match(r.code,/__AuroraDecodeBase64/);assert.match(r.code,/mp4-base64-loop-v1/);assert.match(r.code,/appendBuffer/);assert.match(r.code,/sourceopen/);
 assert.equal(convertJsBundle(bundle(source.replace('function fromBase64(s){','function fromBase64(s) { /* identical body */ '))).runtime,r.runtime);
 assert.equal(convert('document.getElementById("async-go").addEventListener("click",async function(){await new Promise(resolve=>setTimeout(resolve,20));document.getElementById("async-out").textContent="resolved";});','javascript','fidelity').runtime,'seis-js-lua-async-v1');
});
test('native decoder proof rejects changed semantics, aliasing, hidden execution and mutated fixture',()=>{
 for(const s of [source.replace('bits>=8','bits>=7'),source+'\nvar decoder=fromBase64;',source+'\nString.prototype.indexOf=0;',source+'\nstreamFixture.segments.push("AA==");',source+'\nstreamFixture.segments[segmentIndex]="AA==";',source+'\nsegmentIndex=0;',source+'\nfunction g(){function fromBase64(s){return s}}',source+'\nvar x=__AuroraDecodeBase64;'])
  assert.throws(()=>convertJsBundle(bundle(s)),/MSE:/);
 for(const f of [{...fixture,path:'other.js'},{...fixture,source:fixture.source+'var x=1;'},{...fixture,source:'var streamFixture={codec:"x",segments:[foo()]}'},{...fixture,source:'var streamFixture={codec:"x",segments:["AAAA"],x:1}'}])assert.throws(()=>convertJsBundle(bundle(source,f)),/MSE:/);
 assert.throws(()=>convertJsBundle(bundle().reverse()),/MSE:/);
 assert.throws(()=>convert('console.log(__AuroraDecodeBase64("AA==","mp4-base64-loop-v1"))','javascript','fidelity'),/Global JavaScript no convertible/);
});
