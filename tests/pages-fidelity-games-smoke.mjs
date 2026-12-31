import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-fidelity-games-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18392','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser, page;
try{
 const base='http://127.0.0.1:18392/webrender-engine/';
 for(let i=0;i<50;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();
 page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg,t=15000)=>page.waitForFunction(fn,arg??null,{timeout:t});
 const uiClick=id=>page.evaluate(id=>document.getElementById(id).click(),id);
 const choose=(id,value)=>page.evaluate(({id,value})=>{const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});
 const state=()=>page.evaluate(()=>({status:document.getElementById('play-state').textContent,mode:window.__ENGINE__.pageScripting,selection:document.getElementById('play-example').value,language:document.getElementById('play-script-language').value,html:document.getElementById('play-html').value,css:document.getElementById('play-css').value,lua:document.getElementById('play-lua').value,javascript:document.getElementById('play-javascript').value,errors:window.__ENGINE__.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}));
 const ready=async()=>{
   await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&!/Preparando|Ejecutando|Convirtiendo/.test(document.getElementById('play-state').textContent),null,30000);
   const s=await state();assert.ok(s.status.startsWith('Listo'),JSON.stringify({status:s.status,errors:s.errors}));assert.deepEqual(s.errors,[]);
 };
 const attr=(id,key)=>page.evaluate(({id,key})=>window.__ENGINE__.document.getElementById(id)?.getAttribute(key),{id,key});
 const val=id=>page.evaluate(id=>window.__ENGINE__.document.getElementById(id)?.textContent,id);
 const guestClick=(id,button=0)=>page.evaluate(({id,button})=>{
   const e=window.__ENGINE__,box=e.document.getElementById(id)._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;
   const clientX=r.left+(box.x+box.width/2-e.rootScroll.x)*r.width*d/e.canvas.width,clientY=r.top+(box.y+Math.min(box.height/2,16)-e.rootScroll.y)*r.height*d/e.canvas.height;
   for(const [type,buttons] of [['mousedown',button===2?2:1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{bubbles:true,clientX,clientY,button,buttons}));
 },{id,button});
 const key=(key,type='keydown')=>page.evaluate(({key,type})=>window.__ENGINE__.canvas.dispatchEvent(new KeyboardEvent(type,{key,code:key,bubbles:true})),{key,type});
 const getSave=k=>page.evaluate(k=>window.__ENGINE__.localStorageArea.getItem(k),k);
 const load=async id=>{await choose('play-example',id);await uiClick('play-load-example');await ready();};
 const convert=async id=>{
   await load(id);
   const original=await state();
   await choose('play-convert-strategy','fidelity');
   const start=performance.now();await uiClick('play-convert');
   await wait(()=>!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent!=='Convirtiendo…',null,12000);
   const generated=await state(),ms=performance.now()-start;
   assert.ok(generated.status.includes('pulsa Ejecutar'),JSON.stringify({id,status:generated.status,errors:generated.errors}));
   assert.equal(generated.language,'javascript');assert.notEqual(generated.selection,original.selection);
   assert.deepEqual(generated.mode,{lua:false,javascript:false});
   assert.equal(generated.html,original.html);assert.equal(generated.css,original.css);
   assert.match(generated.javascript,/__AuroraConvertedLuaRun/);
   assert.ok(generated.javascript.length<=160000);
   assert.ok(ms<12000);
   console.log('FIDELITY_GAME_CONVERTED',JSON.stringify({id,source:original.lua.length,generated:generated.javascript.length,document:generated.html.length+generated.css.length+generated.javascript.length,elapsedMs:ms}));
   const copy=generated.selection;
   await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
   await wait(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar')&&!document.getElementById('play-run').disabled&&window.__ENGINE__?.ready,null,30000);
   const reload=await state();assert.equal(reload.selection,copy);assert.equal(reload.javascript,generated.javascript);assert.deepEqual(reload.mode,{lua:false,javascript:false});
   await uiClick('play-run');await ready();
   assert.deepEqual((await state()).mode,{lua:false,javascript:true});
   return original;
 };
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});await ready();
 // Test only ephemeral browser origin. Seed a sentinel save to demonstrate
 // original/native converted copies read the same game save namespace.
 // Keep original input and generated-only output bounds explicit. A Worker
 // must reject an over-limit source or translated result without running it.
 const workerConvert=source=>page.evaluate(source=>new Promise((resolve,reject)=>{
   const w=new Worker(new URL('assets/pages-converter-worker.js',location.href),{type:'module'});
   const timer=setTimeout(()=>{w.terminate();reject(Error('production Worker timeout'))},5000);
   w.onmessage=e=>{clearTimeout(timer);w.terminate();resolve(e.data)};
   w.onerror=e=>{clearTimeout(timer);w.terminate();reject(Error('production Worker load '+(e.message||'error')))};
   w.postMessage({source,from:'lua',strategy:'fidelity'});
 }),source);
 const oversizeInput=await workerConvert('local x=0\n'+' '.repeat(48000));
 assert.equal(oversizeInput.ok,false);assert.match(oversizeInput.message,/48\.000/);
 const oversizeOutput=await workerConvert('local x=0\n'+'x=x+1\n'.repeat(6000));
 assert.equal(oversizeOutput.ok,false);assert.match(oversizeOutput.message,/salida no cabe/);
 console.log('FIDELITY_GAME_WORKER_BOUNDS_OK');
 await page.evaluate(()=>window.__ENGINE__.localStorageArea.setItem('aurora-pollito-best','17'));
 const pollito=await convert('pollito');
 assert.equal(await getSave('aurora-pollito-best'),'17');
 assert.equal(await val('ch-best'),'17');
 await guestClick('ch-jump');
 await wait(()=>window.__ENGINE__.document.getElementById('ch-player').getAttribute('class').includes('air'));
 await wait(()=>parseInt(window.__ENGINE__.document.getElementById('ch-distance').textContent)>0);
 await guestClick('ch-jump');await wait(()=>window.__ENGINE__.document.getElementById('ch-stage').getAttribute('data-flutter')==='used');
 await key('p');await wait(()=>window.__ENGINE__.document.getElementById('ch-stage').getAttribute('data-paused')==='yes');
 const paused=await val('ch-distance');await new Promise(r=>setTimeout(r,250));assert.equal(await val('ch-distance'),paused);
 await key('p');await wait(()=>window.__ENGINE__.document.getElementById('ch-stage').getAttribute('data-paused')==='no');
 await guestClick('ch-restart');await wait(()=>window.__ENGINE__.document.getElementById('ch-status').textContent==='Preparado');
 assert.equal(await val('ch-distance'),'0 m');assert.deepEqual((await state()).errors,[]);
 await load('pollito');assert.equal((await state()).lua,pollito.lua);
 console.log('FIDELITY_POLLITO_NATIVE_DOM_KEYBOARD_TIMER_STORAGE_OK');
 const mines=await convert('buscaminas');
 await wait(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-size')==='8');
 await guestClick('mine-1');await wait(()=>window.__ENGINE__.document.getElementById('mine-1').getAttribute('class').includes('open'));
 assert.ok(Number(await attr('mine-board','data-opened'))>=4);
 const closed=await page.evaluate(()=>Array.from({length:64},(_,i)=>i+1).find(i=>window.__ENGINE__.document.getElementById('mine-'+i).getAttribute('class').includes('closed')));
 assert.ok(closed);await guestClick('mine-'+closed,2);await wait(i=>window.__ENGINE__.document.getElementById('mine-'+i).getAttribute('class').includes('flagged'),closed);
 assert.equal(await attr('mine-board','data-flags'),'1');
 await guestClick('mine-'+closed,2);await wait(i=>window.__ENGINE__.document.getElementById('mine-'+i).getAttribute('class').includes('closed'),closed);
 assert.equal(await attr('mine-board','data-flags'),'0');
 await guestClick('mine-reset');await wait(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-opened')==='0');
 await guestClick('mine-large');await wait(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-size')==='12');
 const geom=await page.evaluate(()=>{const d=window.__ENGINE__.document,b=d.getElementById('mine-board')._primaryBox,cs=Array.from({length:144},(_,i)=>d.getElementById('mine-'+(i+1))._primaryBox);return {board:b.width,inside:cs.every(c=>c&&c.x>=b.x&&c.x+c.width<=b.x+b.width+1)}});
 assert.ok(geom.inside,JSON.stringify(geom));assert.deepEqual((await state()).errors,[]);
 await load('buscaminas');assert.equal((await state()).lua,mines.lua);
 console.log('FIDELITY_BUSCAMINAS_NATIVE_GEOMETRY_RIGHT_CLICK_TIMER_OK');
 const nails=await convert('clavopolis');
 await wait(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle');
 const beforeSave=await getSave('aurora-clavopolis-v3');const before=await attr('hammer','style');await guestClick('strike');
 await wait(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')!=='idle',null,5000);
 await wait(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='impact',null,5000);
 assert.notEqual(await attr('hammer','style'),before);
 await wait(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,5000);
 assert.deepEqual((await state()).errors,[]);
 assert.ok(await getSave('aurora-clavopolis-v3'),'Converted game saved through same native Storage area');
 assert.notEqual(await getSave('aurora-clavopolis-v3'),beforeSave,'A real swing changes the same game save');
 await load('clavopolis');assert.equal((await state()).lua,nails.lua);
 console.log('FIDELITY_CLAVOPOLIS_NATIVE_TIMER_ANIMATION_SAVE_OK');
 const sunny=await convert('sunnyCluck');
 await wait(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('data-state')==='title');
 await page.evaluate(()=>window.__ENGINE__.setViewport(820,600));
 await wait(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('style')==='transform:scale(1.0000)');
 await guestClick('overlay-primary');await wait(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('data-state')==='playing');
 const x=await page.evaluate(()=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1]));
 await key('ArrowRight');await wait(x=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1])>x+8,x);await key('ArrowRight','keyup');
 const y=await page.evaluate(()=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/top:(-?\d+)/)[1]));
 await guestClick('btn-jump');await wait(y=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/top:(-?\d+)/)[1])<y-8,y);
 await guestClick('btn-restart');await wait(()=>window.__ENGINE__.document.getElementById('hud-score').textContent==='0'&&parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1])<=34);
 // Actual Chromium CDP touch input traverses the Aurora pointer→touch
 // path. The converted native event object must support preventDefault().
 const touchPoint=await page.evaluate(()=>{
   const e=window.__ENGINE__,b=e.document.getElementById('btn-right')._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;
   return {x:r.left+(b.x+b.width/2-e.rootScroll.x)*r.width*d/e.canvas.width,y:r.top+(b.y+b.height/2-e.rootScroll.y)*r.height*d/e.canvas.height,id:1};
 });
 const touchBefore=await page.evaluate(()=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1]));
 await page.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
 try{
   await page.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[touchPoint]});
   await wait(x=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1])>x+8,touchBefore);
   await page.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 }finally{await page.send('Emulation.setTouchEmulationEnabled',{enabled:false});}
 console.log('FIDELITY_SUNNY_CLUCK_NATIVE_CDP_TOUCH_OK');
 assert.deepEqual((await state()).errors,[]);
 await load('sunnyCluck');assert.equal((await state()).lua,sunny.lua);
 console.log('FIDELITY_SUNNY_CLUCK_NATIVE_EVENTS_TIMERS_OK');
 // Explicit static/dynamic escape rejection, and callback cancellation and
 // teardown in actual native QuickJS, not a mocked bridge.
 await load('counter');
 await page.evaluate(()=>{
   const f=document.getElementById('play-lua');f.value='local function denied(w) return w.location end; assert(not pcall(function() return denied(window) end))\nlocal function write(n,k,v) n:setAttribute(k,v) end\nlocal node=document:getElementById("value"); assert(not pcall(function() write(node,"onclick","bad") end)); assert(not pcall(function() write(node,"style","background:url(https://invalid.example/test)") end));\nlocal n=0; local id; id=setInterval(function() n=n+1; node.textContent=tostring(n); if n==2 then clearInterval(id) end end,20); local pending=setTimeout(function() node.textContent="bad" end,100); clearTimeout(pending); setTimeout(function() node.textContent="stale";print("BAD_LATE") end,1500); print("GUARD_OK")';f.dispatchEvent(new Event('input',{bubbles:true}));
 });
 await uiClick('play-convert');await wait(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar')&&!document.getElementById('play-run').disabled);
 await uiClick('play-run');await ready();await wait(()=>window.__ENGINE__.document.getElementById('value').textContent==='2');await new Promise(r=>setTimeout(r,250));assert.equal(await val('value'),'2');assert.deepEqual((await state()).errors,[]);
 assert.match(await page.evaluate(()=>document.getElementById('console-output').textContent),/GUARD_OK/);
 const retained=await page.evaluate(()=>{window.__fidelityPreviousRuntime=window.__ENGINE__.scriptRuntime;return window.__fidelityPreviousRuntime.timerHandles.size;});
 assert.equal(retained,1,'One pending native timeout must remain');
 await load('runes');
 const disposed=await page.evaluate(()=>({disposed:window.__fidelityPreviousRuntime.disposed,retained:window.__fidelityPreviousRuntime.timerHandles.size}));
 assert.deepEqual(disposed,{disposed:true,retained:0});
 await new Promise(r=>setTimeout(r,1600));assert.equal(await val('rune'),'El grimorio está despierto');assert.deepEqual((await state()).errors,[]);
 assert.doesNotMatch(await page.evaluate(()=>document.getElementById('console-output').textContent),/BAD_LATE/);
 console.log('FIDELITY_GAME_BRIDGE_CAPABILITY_GUARDS_AND_TIMER_CANCEL_OK');
 }catch(error){
   if(page){
     try{
       const diag=await page.evaluate(()=>({status:document.getElementById('play-state')?.textContent,selection:document.getElementById('play-example')?.value,stageStyle:window.__ENGINE__?.document?.getElementById("stage")?.getAttribute("style"),viewport:window.__ENGINE__?.viewport,console:window.__ENGINE__?.consoleEntries?.slice(-30).map(e=>({level:e.level,parts:e.parts.map(String)}))}));
       console.error('FIDELITY_FAILURE_DIAGNOSTIC',JSON.stringify(diag));
     }catch{/* original exception remains authoritative */}
   }
   throw error;
 }finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
