import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-ritual-bundle-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const port=18393,base=`http://127.0.0.1:${port}/webrender-engine/`;
const server=spawn('python3',['-m','http.server',String(port),'--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser,page;
try{
 for(let i=0;i<50;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 const fetchText=async(path)=>{const r=await fetch(base+path);assert.ok(r.ok,path);return r.text();};
 const html=await fetchText('target/lua-polyglot.html'),model=await fetchText('target/lua-polyglot-model.lua'),app=await fetchText('target/lua-polyglot.lua');
 for(const [name,text] of [['lua-polyglot.html',html],['lua-polyglot-model.lua',model],['lua-polyglot.lua',app]])assert.equal(text,await readFile('public/target/'+name,'utf8'),'Original exact source '+name);
 const inline=html.match(/<script type="text\/lua">([\s\S]*?)<\/script>/)[1];
 const entries=[{kind:'lua-inline',source:inline},{kind:'lua-module',moduleName:'./lua-polyglot-model',path:'target/lua-polyglot-model.lua',source:model},{kind:'lua-defer',path:'target/lua-polyglot.lua',source:app}];
 browser=await pw.chromium.launch();page=await browser.newPage({viewport:{width:1280,height:900}});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 const wait=(fn,arg,t=15000)=>page.waitForFunction(fn,arg??null,{timeout:t});
 await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled);
 const worker=luaBundle=>page.evaluate(luaBundle=>new Promise((resolve,reject)=>{const w=new Worker(new URL('assets/pages-converter-worker.js',location.href),{type:'module'});const timer=setTimeout(()=>{w.terminate();reject(Error('bundle Worker timeout'))},5000);w.onmessage=e=>{clearTimeout(timer);w.terminate();resolve(e.data)};w.onerror=e=>{clearTimeout(timer);w.terminate();reject(Error('bundle Worker '+e.message))};w.postMessage({luaBundle,from:'lua',strategy:'fidelity'});}),luaBundle);
 const rejects=async(entries,pattern)=>{const r=await worker(entries);assert.equal(r.ok,false);assert.match(r.message,pattern);};
 await rejects([{kind:'lua-inline',source:'require("./missing")'}],/módulo local declarado/);
 await rejects([{kind:'lua-inline',source:'require("https:\/\/example.org\/a")'}],/módulo local declarado/);
 await rejects([{kind:'lua-inline',source:'local name="./a"; require(name)'},{kind:'lua-module',path:'a.lua',moduleName:'./a',source:'return {}'}],/nombre literal/);
 await rejects([{kind:'lua-inline',source:'print(1)'},{kind:'lua-module',path:'a.lua',moduleName:'./a',source:'return {}'},{kind:'lua-module',path:'a.lua',moduleName:'./a',source:'return {}'}],/duplicada/);
 await rejects([{kind:'lua-inline',source:'print(1)'},{kind:'lua-module',path:'a.lua',moduleName:'./a',source:'local b=require("./b");return {}'},{kind:'lua-module',path:'b.lua',moduleName:'./b',source:'local a=require("./a");return {}'}],/Ciclo/);
 await rejects([{kind:'lua-inline',source:'print(1)'},{kind:'lua-module',path:'a.lua',moduleName:'./a',source:'return 1'}],/tabla literal/);
 const generated=await worker(entries);assert.equal(generated.ok,true,generated.message);assert.equal(generated.runtime,'seis-lua-js-v1');assert.match(generated.code,/__AuroraConvertedLuaRunBundle/);
 console.log('RITUAL_WORKER_BUNDLE_OK',JSON.stringify({sources:entries.map(x=>x.source.length),output:generated.code.length}));
 const prelude=await fetchText('assets/pages-converter-guest.js');
 const clean=html.replace(/<script\b[^>]*type="text\/lua(?:-module)?"[^>]*>[\s\S]*?<\/script>/g,'');assert.ok(!/<script\b/i.test(clean));
 const converted=clean.replace('</body>','<script>'+prelude+'\n'+generated.code+'</script></body>');
 const attr=(id,key)=>page.evaluate(({id,key})=>window.__ENGINE__.document.getElementById(id).getAttribute(key),{id,key});
 const click=id=>page.evaluate(id=>{const e=window.__ENGINE__,b=e.document.getElementById(id)._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;const x=r.left+(b.x+b.width/2-e.rootScroll.x)*r.width*d/e.canvas.width,y=r.top+(b.y+Math.min(b.height/2,15)-e.rootScroll.y)*r.height*d/e.canvas.height;for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{bubbles:true,clientX:x,clientY:y,button:0,buttons}));},id);
 const snapshot=()=>page.evaluate(()=>{const e=window.__ENGINE__,doc=e.document,a=doc.getElementById('app'),badge=doc.getElementById('runtime-mode'),button=doc.getElementById('step-focus');return {ready:a.getAttribute('data-ready'),progress:a.getAttribute('data-progress'),dcl:badge.getAttribute('data-dcl'),press:button.getAttribute('aria-pressed'),done:button.classList.contains('is-done'),width:doc.getElementById('progress-fill').style.getPropertyValue('width'),disabled:doc.getElementById('start-pause').disabled,pause:a.getAttribute('data-pause'),timer:doc.getElementById('timer-state').textContent,note:doc.getElementById('module-note').textContent,save:e.localStorageArea.getItem('aurora-focus:focus'),lua:!!e.luaRuntime,js:!!e.scriptRuntime,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))};});
 const ready=()=>wait(()=>window.__ENGINE__?.ready&&window.__ENGINE__.document.getElementById('app')?.getAttribute('data-ready')==='yes');
 await page.evaluate(async url=>{const e=window.__ENGINE__;e.pageScripting={lua:true,javascript:false};await e.loadUrl(url);},base+'target/lua-polyglot.html');await ready();
 const original=await snapshot();assert.deepEqual(original.errors,[]);assert.equal(original.dcl,'lua');assert.equal(original.lua,true);assert.equal(original.js,false);assert.equal(original.progress,'0/3/0');
 await click('step-focus');await wait(()=>window.__ENGINE__.document.getElementById('app').getAttribute('data-progress')==='1/3/33');const native=await snapshot();assert.equal(native.save,'done');assert.equal(native.width,'33%');assert.equal(native.done,true);
 // Converted source remains static until the explicit JS execution route.
 await page.evaluate(source=>window.__auroraRunPlayground(source,'static'),converted);
 assert.equal(await attr('app','data-ready'),null);assert.deepEqual(await page.evaluate(()=>window.__ENGINE__.pageScripting),{lua:false,javascript:false});
 await page.evaluate(source=>window.__auroraRunPlayground(source,'javascript'),converted);await ready();
 let current=await snapshot();assert.deepEqual(current.errors,[]);assert.equal(current.lua,false);assert.equal(current.js,true);
 for(const k of ['ready','progress','dcl','press','done','width','disabled','pause','timer','note','save'])assert.deepEqual(current[k],native[k],k+' native parity');
 await click('step-focus');await wait(()=>window.__ENGINE__.document.getElementById('app').getAttribute('data-progress')==='0/3/0');current=await snapshot();assert.equal(current.save,null);assert.equal(current.done,false);assert.equal(current.width,'0%');
 await click('start-pause');await wait(()=>window.__ENGINE__.document.getElementById('app').getAttribute('data-pause')==='running');assert.equal((await snapshot()).disabled,true);
 await wait(()=>window.__ENGINE__.document.getElementById('timer-state').textContent.includes('Sostén'),null,4000);
 await click('reset-pause');await new Promise(r=>setTimeout(r,900));current=await snapshot();assert.equal(current.pause,'ready');assert.equal(current.disabled,false);assert.match(current.timer,/Lista/);
 await click('start-pause');await wait(()=>window.__ENGINE__.document.getElementById('app').getAttribute('data-pause')==='complete',null,8000);current=await snapshot();assert.match(current.timer,/Pausa completa/);assert.equal(current.disabled,false);assert.deepEqual(current.errors,[]);
 // Start a pending wait and replace the document; its actual runtime owns cancellation.
 await click('start-pause');await wait(()=>window.__ENGINE__.document.getElementById('app').getAttribute('data-pause')==='running');await page.evaluate(()=>{window.__ritualRuntime=window.__ENGINE__.scriptRuntime});
 await page.evaluate(()=>window.__auroraRunPlayground('<p id="replacement">replacement</p>','static'));await new Promise(r=>setTimeout(r,900));assert.deepEqual(await page.evaluate(()=>({disposed:window.__ritualRuntime.disposed,timers:window.__ritualRuntime.timerHandles.size,text:window.__ENGINE__.document.getElementById('replacement').textContent})),{disposed:true,timers:0,text:'replacement'});
 // Lazy and cached module identity, ordering, and one execution for two requires.
 const identity=await worker([{kind:'lua-inline',source:'local n=document:getElementById("marker");n:setAttribute("data-lazy", n:getAttribute("data-module") or "not-yet")'},{kind:'lua-module',moduleName:'./m',path:'m.lua',source:'local n=document:getElementById("marker");n:setAttribute("data-module", "loaded");return {counter=0}'},{kind:'lua-defer',path:'entry.lua',source:'local a=require("./m");a.counter=a.counter+1;local b=require("./m");local n=document:getElementById("marker");assert(a==b);n:setAttribute("data-result", tostring(b.counter));'}]);assert.equal(identity.ok,true,identity.message);
 await page.evaluate(source=>window.__auroraRunPlayground(source,'javascript'),'<p id="marker">marker</p><script>'+prelude+'\n'+identity.code+'</script>');
 assert.equal(await attr('marker','data-lazy'),'not-yet');assert.equal(await attr('marker','data-module'),'loaded');assert.equal(await attr('marker','data-result'),'1');
 console.log('RITUAL_NATIVE_LUA_TO_QUICKJS_BUNDLE_DCL_MODULE_STYLE_STORAGE_TASK_TEARDOWN_OK');
}catch(e){if(page)try{console.error('RITUAL_FAILURE_DIAGNOSTIC',JSON.stringify(await page.evaluate(()=>({url:window.__ENGINE__?.currentUrl,mode:window.__ENGINE__?.pageScripting,console:window.__ENGINE__?.consoleEntries.slice(-20).map(x=>({level:x.level,parts:x.parts.map(String)}))}))));}catch{}throw e;
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
