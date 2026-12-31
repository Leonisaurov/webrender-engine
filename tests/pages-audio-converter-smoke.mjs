import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-audio-copy-'));await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18427','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser,page;const proof='artifacts/audio-converter';await mkdir(proof,{recursive:true});
try{
 const base='http://127.0.0.1:18427/webrender-engine/',doc='target/media-test/audio.html',fixtureUrl=base+'target/media-test/audio-fixture.js';
 for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 const manifest=await(await fetch(base+'assets/pages-comparison-projects.json')).json(),row=manifest.entries.find(x=>x.path===doc);
 const html=await(await fetch(base+doc)).text(),fixture=await(await fetch(fixtureUrl)).text();
 assert.equal(row.status,'copy');assert.equal(row.project.bundle[0].source,fixture);assert.equal(row.project.bundle[1].source,html.match(/<script>([\s\S]*?)<\/script>/)[1]);assert.ok(fixture.length>300000);
 browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});page=await browser.newPage({viewport:{width:1300,height:920}});
 const wait=(fn,arg=null,timeout=30000)=>page.waitForFunction(fn,arg,{timeout});
 const state=()=>page.evaluate(()=>{const e=window.__ENGINE__,f=k=>document.getElementById(k),d=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')||'{}');return{status:f('play-state')?.textContent,selection:f('play-example')?.value,language:f('play-script-language')?.value,html:f('play-html')?.value,lua:f('play-lua')?.value,javascript:f('play-javascript')?.value,drafts:d.drafts,mode:e.pageScripting,base:e.baseUrl,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id),choose=(id,value)=>page.evaluate(({id,value})=>{const f=document.getElementById(id);f.value=value;f.dispatchEvent(new Event('change',{bubbles:true}))},{id,value});
 const staticReady=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 const ready=async()=>{await wait(()=>{const e=window.__ENGINE__,s=e?.document?.getElementById('status')?.textContent;return s==='PCM rendered; analyser active'||e?.consoleEntries.some(x=>x.level==='error')||s?.includes('Error:')});const s=await state();assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('status').textContent),'PCM rendered; analyser active',JSON.stringify(s.errors));assert.deepEqual(s.errors,[]);};
 const js=source=>page.evaluate(source=>window.__ENGINE__.scriptRuntime.evalScript(source),source);
 const lua=source=>page.evaluate(source=>window.__ENGINE__.luaRuntime.execute(source,'audio-converter-acceptance.lua'),source);
 const luaRead=async expression=>{const n=await page.evaluate(()=>window.__ENGINE__.consoleEntries.length);assert.equal(await lua('print("AUDIO_RESULT",J.JSON.stringify('+expression+'))'),true);const line=await page.evaluate(n=>window.__ENGINE__.consoleEntries.slice(n).map(x=>x.parts.map(String).join(' ')).find(s=>s.startsWith('AUDIO_RESULT ')),n);return JSON.parse(line.slice('AUDIO_RESULT '.length));};
 const sourceState=async()=>JSON.parse(await js('JSON.stringify({offline:offlineResult,buffer:bufferResult,decoded:decodedResult,analysis:analyse(),fault:audioFault,ready:liveReady})'));
 const targetState=async()=>{
   // Keep individual console readbacks bounded without dropping any PCM
   // samples from the equality assertion against the original document.
   const keys=['identity','complete','length','rate','channels','rmsLow','rmsHigh','frequency','copyError','stable','state'];
   const fields=keys.map(k=>'"'+k+'",J.prop(offlineResult,"'+k+'")').join(',');
   const result=await luaRead('J.obj("offline",J.obj('+fields+'),"buffer",bufferResult,"decoded",decodedResult,"analysis",analyse(),"fault",audioFault,"ready",liveReady)');
   const samples=[];
   for(let i=0;i<1024;i+=64)samples.push(...await luaRead('J.aplica(J.met(J.prop(offlineResult,"samples"),"slice"),J.prop(offlineResult,"samples"),'+i+','+Math.min(i+64,1024)+')'));
   result.offline.samples=samples;return result;
 };
 const assertAudio=result=>{assert.equal(result.fault,'');assert.equal(result.ready,true);assert.equal(result.offline.identity,true);assert.equal(result.offline.complete,1);assert.equal(result.offline.length,48000);assert.equal(result.offline.rate,48000);assert.equal(result.offline.channels,1);assert.equal(result.offline.stable,true);assert.equal(result.offline.copyError,0);assert.equal(result.offline.state,'closed');assert.equal(result.buffer.identity,true);assert.equal(result.buffer.length,4800);assert.equal(result.buffer.ended,1);assert.equal(result.buffer.crossContext,'InvalidAccessError');assert.ok(Math.abs(result.buffer.first-.125)<.0001);assert.ok(Math.abs(result.buffer.second+.125)<.0001);assert.ok(Math.abs(result.buffer.patched-.2)<.0001);assert.equal(result.decoded.length,144000);assert.equal(result.decoded.rate,48000);assert.equal(result.decoded.quota,'QuotaExceededError');assert.ok(result.analysis.peakHz>840&&result.analysis.peakHz<940);assert.equal(result.analysis.state,'running');};
 await page.goto(base+'playground.html?comparison='+encodeURIComponent(doc),{waitUntil:'domcontentloaded'});await staticReady();
 const original=await state();assert.equal(original.javascript,row.project.bundle[1].source);assert.equal(original.base,base+doc);assert.deepEqual(original.mode,{lua:false,javascript:false});
 assert.equal(await page.evaluate(()=>document.querySelector('#play-bundle-file option[value="0"]').disabled),true);
 await click('play-run');await ready();await new Promise(r=>setTimeout(r,200));const source=await sourceState();assertAudio(source);
 await choose('play-convert-strategy','readable');await click('play-convert');await wait(()=>document.getElementById('play-state').textContent.includes('requieren Fidelidad'));assert.equal((await state()).selection,original.selection);
 await choose('play-convert-strategy','fidelity');await click('play-convert');await staticReady();
 const converted=await state();assert.equal(converted.language,'lua');assert.match(converted.lua,/__AuroraDecodeAudioFixture/);assert.ok(converted.lua.length<100000);assert.deepEqual(converted.mode,{lua:false,javascript:false});assert.deepEqual(converted.drafts.find(x=>x.id===original.selection).code.bundle,row.project.bundle);
 await click('play-run');await ready();await new Promise(r=>setTimeout(r,200));const target=await targetState();assertAudio(target);assert.deepEqual(target.offline,source.offline);assert.deepEqual(target.buffer,source.buffer);assert.deepEqual(target.decoded,source.decoded);
 assert.equal(await page.evaluate(()=>!!window.__ENGINE__.luaRuntime&&!window.__ENGINE__.scriptRuntime),true);
 assert.equal(await lua("local raw=string.rep(string.pack('<f',.25),144000)\nlocal b=J.bufferFromBytes(raw)\nlocal v=J.nuevo(Float32Array,b)\nassert(J.bufferBytes(v)==raw and #J.bufferBytes(v)==576000)\nlocal bytes=J.nuevo(Uint8Array,b)\nJ.escribe(bytes,255,42);J.escribe(bytes,256,73)\nassert(J.prop(bytes,255)==42 and J.prop(bytes,256)==73)\nlocal expected=raw:sub(1,255)..string.char(42,73)..raw:sub(258)\nassert(J.bufferBytes(v)==expected and J.bufferBytes(v)==expected)\nlocal clone=J.aplica(J.met(bytes,'slice'),bytes,250,260)\nJ.escribe(bytes,255,19);assert(J.prop(clone,5)==42 and J.prop(bytes,255)==19)\nlocal alias=J.aplica(J.met(bytes,'subarray'),bytes,250,260)\nJ.escribe(alias,6,88);assert(J.prop(bytes,256)==88)\nlocal restored=J.bufferFromBytes(raw)\nassert(not __AuroraEqualArrayBuffers(b,restored));J.bufferWriteBytes(b,raw,0);assert(__AuroraEqualArrayBuffers(b,restored))\nlocal empty=J.nuevo(Uint8Array,513);J.escribe(empty,256,27);assert(J.prop(empty,255)==0 and J.prop(empty,256)==27 and J.prop(empty,512)==0)"),true);
 assert.deepEqual(await page.evaluate(()=>window.__ENGINE__.media.audio.decodeStats),{portableWav:1,platform:0});
 assert.equal(await lua('task.spawn(function() local response=task.await(fetch("'+fixtureUrl+'"));assert(response.ok);local raw=response.arrayBuffer();assert(raw==\'var audioFixture="\'..audioFixture..\'";\\n\');print("AUDIO_FIXTURE_EXACT") end)'),true);
 await wait(()=>window.__ENGINE__.consoleEntries.some(x=>x.parts.map(String).join(' ')==='AUDIO_FIXTURE_EXACT'||x.level==='error'));assert.ok(await page.evaluate(()=>window.__ENGINE__.consoleEntries.some(x=>x.parts.map(String).join(' ')==='AUDIO_FIXTURE_EXACT')),'exact fixture source comparison');
 assert.equal(await(await fetch(base+doc)).text(),html);assert.equal(await(await fetch(fixtureUrl)).text(),fixture);
 assert.deepEqual((await state()).errors,[]);
 await page.screenshot({path:proof+'/audio-native-lua.png'});
 console.log('AUDIO_ACTUAL_COMPARISON_JS_TO_LUA_ORIGINAL_FIXTURE_PCM_EVENTS_ANALYSER_OK',JSON.stringify({source:{...source,offline:{...source.offline,samples:source.offline.samples.length}},target:{...target,offline:{...target.offline,samples:target.offline.samples.length}},sourceBytes:fixture.length,resultBytes:converted.lua.length}));
}catch(error){console.error('AUDIO_CONVERSION_FAILURE',JSON.stringify(page?await page.evaluate(()=>({status:document.getElementById('play-state')?.textContent,page:window.__ENGINE__?.document.getElementById('status')?.textContent,logs:window.__ENGINE__?.consoleEntries?.slice(-20).map(x=>({level:x.level,parts:x.parts.map(String)})),audio:window.__ENGINE__?.media?.audio?.stats,analysis:window.__ENGINE__?.luaRuntime?.audio?.analysisStats,mode:window.__ENGINE__?.pageScripting})).catch(()=>null):null));throw error;}
finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true})}
