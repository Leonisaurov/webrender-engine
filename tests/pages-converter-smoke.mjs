import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-converter-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18388','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
try{
 const base='http://127.0.0.1:18388/webrender-engine/';
 for(let i=0;i<50;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg)=>page.waitForFunction(fn,arg??null,{timeout:30000});
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id);
 const choose=async (id,value)=>page.evaluate(({id,value})=>{const s=document.getElementById(id);s.value=value;s.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});
 const state=()=>page.evaluate(()=>({status:document.getElementById('play-state').textContent,mode:window.__ENGINE__.pageScripting,selection:document.getElementById('play-example').value,language:document.getElementById('play-script-language').value,html:document.getElementById('play-html').value,css:document.getElementById('play-css').value,lua:document.getElementById('play-lua').value,javascript:document.getElementById('play-javascript').value,errors:window.__ENGINE__.consoleEntries.filter(x=>x.level==='error').map(x=>String(x.message)),console:document.getElementById('console-output').textContent}));
 const guestClick=id=>page.evaluate(id=>{const e=window.__ENGINE__,button=e.document.getElementById(id),box=button._primaryBox,rect=e.canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;const clientX=rect.left+(box.x+box.width/2)*rect.width*dpr/e.canvas.width,clientY=rect.top+(box.y+box.height/2)*rect.height*dpr/e.canvas.height;for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{bubbles:true,clientX,clientY,button:0,buttons}));},id);
 const setFields=fields=>page.evaluate(fields=>{for(const [key,value] of Object.entries(fields)){const el=document.getElementById('play-'+key);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));}},fields);
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await wait(()=>window.__ENGINE__?.document?.getElementById('rune')?.getAttribute('data-ready')==='yes');
 const initial=await state();assert.deepEqual(initial.mode,{lua:true,javascript:false});
 // Real Lua counter fixture; no host script evaluation.
 await choose('play-example','counter');await click('play-load-example');
 await wait(()=>window.__ENGINE__?.document?.getElementById('value')?.textContent==='0'&&document.getElementById('play-state').textContent.startsWith('Listo'));
 const original=await state();await click('play-convert');
 await wait(()=>!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 let converted=await state();assert.equal(converted.language,'javascript');assert.deepEqual(converted.mode,{lua:false,javascript:false});assert.notEqual(converted.selection,original.selection);assert.equal(converted.html,original.html);assert.equal(converted.css,original.css);assert.match(converted.javascript,/Seis tonos/);assert.equal(converted.errors.length,0);
 await click('play-run');await wait(()=>window.__ENGINE__?.scriptRuntime&&document.getElementById('play-state').textContent.startsWith('Listo'));
 await guestClick('plus');await wait(()=>window.__ENGINE__?.document?.getElementById('value')?.textContent==='1');await guestClick('minus');await wait(()=>window.__ENGINE__?.document?.getElementById('value')?.textContent==='0');
 assert.equal((await state()).errors.length,0);console.log('CONVERTER_LUA_TO_QUICKJS_NATIVE_DOM_OK');
 // Reload generated draft: static preview until explicit execution again.
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await wait(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar')&&window.__ENGINE__?.ready);assert.deepEqual((await state()).mode,{lua:false,javascript:false});
 await choose('play-example','counter');await click('play-load-example');await wait(()=>document.getElementById('play-state').textContent.startsWith('Listo'));assert.equal((await state()).lua,original.lua);
 await choose('play-script-language','javascript');await wait(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 await setFields({html:'<button id="run">Go</button><p id="count">count:0</p>',css:'button {padding:15px;}',javascript:'let count=0;const button=document.getElementById("run");const out=document.getElementById("count");button.addEventListener("click",function(){count+=1;out.textContent="count:"+count;});let sum=0;function add(n){sum+=n;return sum;}console.log(add(20),add(22));'});
 await click('play-run');await wait(()=>window.__ENGINE__?.scriptRuntime&&document.getElementById('play-state').textContent.startsWith('Listo'));
 await guestClick('run');await wait(()=>window.__ENGINE__?.document?.getElementById('count')?.textContent==='count:1');
 const jsOriginal=await state();await click('play-convert');await wait(()=>!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 converted=await state();assert.equal(converted.language,'lua');assert.deepEqual(converted.mode,{lua:false,javascript:false});assert.equal(converted.html,jsOriginal.html);assert.equal(converted.css,jsOriginal.css);assert.notEqual(converted.selection,jsOriginal.selection);assert.match(converted.lua,/Seis tonos/);
 await click('play-run');await wait(()=>window.__ENGINE__?.luaRuntime&&document.getElementById('play-state').textContent.startsWith('Listo'));
 await guestClick('run');await wait(()=>window.__ENGINE__?.document?.getElementById('count')?.textContent==='count:1');await guestClick('run');await wait(()=>window.__ENGINE__?.document?.getElementById('count')?.textContent==='count:2');
 assert.equal((await state()).errors.length,0);assert.match((await state()).console,/20\s+42/);console.log('CONVERTER_JS_TO_NATIVE_LUA_DOM_OK');
 await choose('play-example',jsOriginal.selection);await click('play-load-example');await wait(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));assert.equal((await state()).javascript,jsOriginal.javascript);
 // New qualified single-direction capability: JS async becomes native Lua with real host scheduling.
 await setFields({html:'<button id="async-go">Go</button><p id="async-out">pending</p>',css:'button{padding:15px}',javascript:'document.getElementById("async-go").addEventListener("click",async function(){await new Promise(resolve=>setTimeout(resolve,20));document.getElementById("async-out").textContent="resolved";});'});
 const asyncSource=await state();await click('play-convert');
 await wait(()=>!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent!=='Convirtiendo…');
 assert.match((await state()).status,/pulsa Ejecutar/,'Existing native async event conversion must not silently refuse');
 await wait(()=>window.__ENGINE__?.ready);
 const asyncConverted=await state();assert.equal(asyncConverted.language,'lua');assert.notEqual(asyncConverted.selection,asyncSource.selection);
 assert.deepEqual(asyncConverted.mode,{lua:false,javascript:false});assert.match(asyncConverted.lua,/J.installAuroraAsyncHost/);
 await click('play-run');await wait(()=>window.__ENGINE__?.luaRuntime&&document.getElementById('play-state').textContent.startsWith('Listo'));await guestClick('async-go');await wait(()=>window.__ENGINE__?.document?.getElementById('async-out')?.textContent==='resolved');
 assert.equal((await state()).errors.length,0);console.log('CONVERTER_JS_ASYNC_TO_NATIVE_LUA_OK');
 await choose('play-example',asyncSource.selection);await click('play-load-example');await wait(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 assert.equal((await state()).javascript,asyncSource.javascript);
 await setFields({javascript:'async function* f(){yield 1;}'});const before=await state();await click('play-convert');await wait(()=>!document.getElementById('play-convert').disabled&&document.getElementById('play-state').textContent!=='Convirtiendo…');const after=await state();assert.equal(after.selection,before.selection);assert.equal(after.javascript,before.javascript);assert.equal(after.language,'javascript');assert.deepEqual(after.mode,{lua:false,javascript:false});
 await choose('play-example','runes');await click('play-load-example');await wait(()=>window.__ENGINE__?.document?.getElementById('rune')?.getAttribute('data-ready')==='yes');assert.deepEqual((await state()).mode,{lua:true,javascript:false});console.log('CONVERTER_SOURCE_PRESERVATION_REFUSAL_AND_POLICY_OK');
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
