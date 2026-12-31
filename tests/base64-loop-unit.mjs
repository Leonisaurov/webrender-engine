import {test} from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {build} from 'esbuild';
const built=(await build({entryPoints:['src/engine/lua/base64-loop.ts'],bundle:true,format:'esm',platform:'node',write:false})).outputFiles[0].text;const {decodeBase64Loop,MAX_BASE64_LOOP_UNITS}=await import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));
// These are trusted repository fixture functions, used only as independent V8
// test oracles; production does not evaluate fetched or editor JavaScript.
const mse=(await readFile('public/target/media-test/mse.html','utf8')).match(/function fromBase64\(s\)\{[^\n]+\}/)[0];
const pcm=(await readFile('public/target/media-test/audio.html','utf8')).match(/function fromB64\(s\)\{[^\n]+\}/)[0];
const mp4Oracle=Function('return ('+mse+')')(),pcmOracle=Function('return ('+pcm+')')();
const cases=['','A','AA','AAA','AAAA','TQ==','TWE=','aGVsbG8=','/w==','////','AAECA/8=','====','A=ignored?!','abc😀','AA\u0000','T Q==','TQ==garbage','!','é','\ud800','\udc00','abcd\n','ABCD-EF','AB'];
let seed=627167;function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;}
for(let i=0;i<1000;i++){let s='';for(let j=0,n=random()%120;j<n;j++)s+=String.fromCharCode(random()%1536);cases.push(s)}
for(let n of [1,2,3,4,63,128,4096,30888,264678]){const b=Buffer.alloc(n);for(let i=0;i<n;i++)b[i]=random()>>>16;cases.push(b.toString('base64'));}
function compare(profile,oracle,s){let expected;try{expected=oracle(s)}catch(e){assert.throws(()=>decodeBase64Loop(profile,s),err=>err.name===e.name&&err.message===e.message);return}const x=decodeBase64Loop(profile,s);assert.equal(x.capacity,Math.floor(s.length*3/4));if(profile==='mp4-base64-loop-v1'){assert.equal(x.length,expected.length);assert.deepEqual(x.bytes.bytes,new Uint8Array(expected.buffer));assert.deepEqual(x.bytes.bytes.subarray(0,x.length),expected);}else{assert.equal(x.length,expected.byteLength);assert.deepEqual(x.bytes.bytes.subarray(0,x.length),new Uint8Array(expected));}}
test('exact original V8 loop semantics and allocation capacity',()=>{for(const s of cases){compare('mp4-base64-loop-v1',mp4Oracle,s);compare('pcm-base64-loop-v1',pcmOracle,s)};console.log('EXACT_BASE64_LOOP_V8_DIFFERENTIAL',cases.length*2)});
test('bounded explicit profiles',()=>{assert.throws(()=>decodeBase64Loop('arbitrary','AAA'),/Unknown/);assert.throws(()=>decodeBase64Loop('mp4-base64-loop-v1','A'.repeat(MAX_BASE64_LOOP_UNITS+1)),/budget/);});
