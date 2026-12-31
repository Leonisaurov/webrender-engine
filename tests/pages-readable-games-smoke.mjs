import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-readable-games-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18393','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
const evidence='artifacts/readable-games';await mkdir(evidence,{recursive:true});
try{
 const base='http://127.0.0.1:18393/webrender-engine/';
 for(let i=0;i<50;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();const page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg,t=20000)=>page.waitForFunction(fn,arg??null,{timeout:t});
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id);
 const choose=(id,value)=>page.evaluate(({id,value})=>{const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});
 const state=()=>page.evaluate(()=>({status:document.getElementById('play-state').textContent,mode:window.__ENGINE__.pageScripting,selection:document.getElementById('play-example').value,language:document.getElementById('play-script-language').value,html:document.getElementById('play-html').value,css:document.getElementById('play-css').value,lua:document.getElementById('play-lua').value,javascript:document.getElementById('play-javascript').value,note:document.getElementById('play-convert-note').textContent,errors:window.__ENGINE__.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}));
 const ready=async()=>{await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&!/Preparando|Ejecutando|Convirtiendo/.test(document.getElementById('play-state').textContent),null,30000);const st=await state();assert.ok(st.status.startsWith('Listo'),JSON.stringify({status:st.status,errors:st.errors}));assert.deepEqual(st.errors,[]);};
 const load=async id=>{await choose('play-example',id);await click('play-load-example');await ready();};
 const attr=(id,key)=>page.evaluate(({id,key})=>window.__ENGINE__.document.getElementById(id)?.getAttribute(key),{id,key});
 const val=id=>page.evaluate(id=>window.__ENGINE__.document.getElementById(id)?.textContent,id);
 const getSave=k=>page.evaluate(k=>window.__ENGINE__.localStorageArea.getItem(k),k);
 // Exercise the exact native engine canvas/event route, not guest function injection.
 const point=async id=>page.evaluate(id=>{const e=window.__ENGINE__;e.flushLayout();e.paint();const n=e.document.getElementById(id),b=n._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;return {x:r.left+(b.x+b.width/2-e.rootScroll.x)*r.width*d/e.canvas.width,y:r.top+(b.y+Math.min(b.height/2,16)-e.rootScroll.y)*r.height*d/e.canvas.height};},id);
 const guestClick=async (id,button=0)=>{
   const {x,y}=await point(id);
   await page.evaluate(({x,y,button})=>{const c=window.__ENGINE__.canvas;for(const [type,buttons] of [['mousedown',button===2?2:1],['mouseup',0]])c.dispatchEvent(new MouseEvent(type,{bubbles:true,clientX:x,clientY:y,button,buttons}));},{x,y,button});
 };
 const key=(key,type='keydown')=>page.evaluate(({key,type})=>window.__ENGINE__.canvas.dispatchEvent(new KeyboardEvent(type,{key,code:key,bubbles:true})),{key,type});
 const convert=async(target)=>{
   const original=await state();await choose('play-convert-strategy','readable');
   const start=performance.now();await click('play-convert');
   await wait(()=>!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent!=='Convirtiendo…',null,12000);
   const copy=await state(),ms=performance.now()-start;
   assert.ok(copy.status.includes('pulsa Ejecutar'),JSON.stringify({status:copy.status,errors:copy.errors}));
   assert.equal(copy.language,target);assert.notEqual(copy.selection,original.selection);assert.deepEqual(copy.mode,{lua:false,javascript:false});assert.equal(copy.html,original.html);assert.equal(copy.css,original.css);
   if(target==='javascript'){
     assert.match(copy.note,/ayudas semánticas explícitas/);assert.match(copy.javascript,/\/\/ Seis tonos · ayudas semánticas explícitas:/);
     assert.ok(copy.javascript.indexOf('let ')<copy.javascript.indexOf('// Seis tonos · ayudas'));
     assert.doesNotMatch(copy.javascript,/\b[HJ]\.(?:tick|at|call)\b|__AuroraConvertedLuaRun/);
   }else assert.doesNotMatch(copy.lua,/\b[HJ]\.|__AuroraConvertedLuaRun/);
   assert.ok(copy[target].length<=100000);assert.ok(ms<12000);
   console.log('READABLE_GAME_WORKER_CONVERTED',JSON.stringify({target,selection:copy.selection,chars:copy[target].length,elapsedMs:ms}));
   // Reload must not execute the generated copy, even native Lua.
   await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
   await wait(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar')&&!document.getElementById('play-run').disabled&&window.__ENGINE__?.ready,null,30000);
   const reloaded=await state();assert.equal(reloaded.selection,copy.selection);assert.equal(reloaded[target],copy[target]);assert.deepEqual(reloaded.mode,{lua:false,javascript:false});
   await click('play-run');await ready();assert.deepEqual((await state()).mode,{lua:target==='lua',javascript:target==='javascript'});
   return copy;
 };
 const checks={
  pollito:async()=>{
   assert.equal(await val('ch-best'),'17');
   await guestClick('ch-jump');await wait(()=>window.__ENGINE__.document.getElementById('ch-player').getAttribute('class').includes('air'));
   await wait(()=>parseInt(window.__ENGINE__.document.getElementById('ch-distance').textContent)>0);
   await guestClick('ch-jump');await wait(()=>window.__ENGINE__.document.getElementById('ch-stage').getAttribute('data-flutter')==='used');
   await key('p');await wait(()=>window.__ENGINE__.document.getElementById('ch-stage').getAttribute('data-paused')==='yes');
   const paused=await val('ch-distance');await new Promise(r=>setTimeout(r,250));assert.equal(await val('ch-distance'),paused);
   await key('p');await wait(()=>window.__ENGINE__.document.getElementById('ch-stage').getAttribute('data-paused')==='no');
   await guestClick('ch-restart');await wait(()=>window.__ENGINE__.document.getElementById('ch-status').textContent==='Preparado');
   assert.equal(await val('ch-distance'),'0 m');
  },
  buscaminas:async()=>{
   await wait(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-size')==='8');
   await guestClick('mine-1');await wait(()=>window.__ENGINE__.document.getElementById('mine-1').getAttribute('class').includes('open'));
   assert.ok(Number(await attr('mine-board','data-opened'))>=4);
   const closed=await page.evaluate(()=>Array.from({length:64},(_,i)=>i+1).find(i=>window.__ENGINE__.document.getElementById('mine-'+i).getAttribute('class').includes('closed')));
   assert.ok(closed);await guestClick('mine-'+closed,2);await wait(i=>window.__ENGINE__.document.getElementById('mine-'+i).getAttribute('class').includes('flagged'),closed);
   assert.equal(await attr('mine-board','data-flags'),'1');await guestClick('mine-'+closed,2);await wait(i=>window.__ENGINE__.document.getElementById('mine-'+i).getAttribute('class').includes('closed'),closed);
   assert.equal(await attr('mine-board','data-flags'),'0');await guestClick('mine-reset');await wait(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-opened')==='0');
   await guestClick('mine-large');await wait(()=>window.__ENGINE__.document.getElementById('mine-board').getAttribute('data-size')==='12');
   const geom=await page.evaluate(()=>{const d=window.__ENGINE__.document,b=d.getElementById('mine-board')._primaryBox,cs=Array.from({length:144},(_,i)=>d.getElementById('mine-'+(i+1))._primaryBox);return {board:b.width,inside:cs.every(c=>c&&c.x>=b.x&&c.x+c.width<=b.x+b.width+1)}});
   assert.ok(geom.inside,JSON.stringify(geom));
  },
  clavopolis:async()=>{
   await wait(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle');
   const beforeSave=await getSave('aurora-clavopolis-v3'),before=await attr('hammer','style');
   // Record real guest-produced phases; 50ms CDP polling must not miss a
   // brief impact callback. Transparent instrumentation only.
   await page.evaluate(()=>{const d=window.__ENGINE__.document,n=d.getElementById('strike'),h=d.getElementById('hammer'),old=n.setAttribute.bind(n);window.__readableSwing=[];n.setAttribute=(k,v)=>{const result=old(k,v);if(k==='data-swing')window.__readableSwing.push({phase:v,style:h.getAttribute('style')});return result;};});
   await guestClick('strike');await wait(()=>window.__readableSwing.some(x=>x.phase==='impact'),null,5000);
   const phases=await page.evaluate(()=>window.__readableSwing);assert.ok(phases.some(x=>x.phase==='impact'&&x.style!==null),JSON.stringify(phases));
   await wait(()=>window.__ENGINE__.document.getElementById('strike').getAttribute('data-swing')==='idle',null,5000);
   const afterSave=await getSave('aurora-clavopolis-v3');assert.ok(afterSave);assert.notEqual(afterSave,beforeSave);
   console.log('READABLE_CLAVOPOLIS_SWING',JSON.stringify({before,phases:phases.map(x=>x.phase)}));
  },
  sunnyCluck:async()=>{
   await wait(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('data-state')==='title');
   await page.evaluate(()=>window.__ENGINE__.setViewport(820,600));await wait(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('style')==='transform:scale(1.0000)');
   await guestClick('overlay-primary');await wait(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('data-state')==='playing');
   const x=await page.evaluate(()=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1]));
   await key('ArrowRight');await wait(x=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1])>x+8,x);await key('ArrowRight','keyup');
   const y=await page.evaluate(()=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/top:(-?\d+)/)[1]));
   await guestClick('btn-jump');await wait(y=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/top:(-?\d+)/)[1])<y-8,y);
   await guestClick('btn-restart');await wait(()=>window.__ENGINE__.document.getElementById('hud-score').textContent==='0'&&parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1])<=34);
   // Actual CDP touch input through canvas pointer normalization.
   const start=await page.evaluate(()=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1]));
   const p=await point('btn-right');
   await page.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
   await page.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...p,id:1}]});
   try{await wait(x=>parseInt(window.__ENGINE__.document.getElementById('player').getAttribute('style').match(/left:(-?\d+)/)[1])>x+8,start,5000);}
   finally{await page.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.send('Emulation.setTouchEmulationEnabled',{enabled:false});}
  }
 };
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});await ready();
 await page.evaluate(()=>window.__ENGINE__.localStorageArea.setItem('aurora-pollito-best','17'));
 for(const id of ['pollito','buscaminas','clavopolis','sunnyCluck']){
   try{
     await load(id);const original=await state();await checks[id]();assert.deepEqual((await state()).errors,[]);
     console.log('READABLE_GAME_ORIGINAL_NATIVE_LUA_OK',id);
     const js=await convert('javascript');await checks[id]();assert.deepEqual((await state()).errors,[]);
     console.log('READABLE_GAME_CONVERTED_NATIVE_QUICKJS_OK',id);
     await page.screenshot({path:join(evidence,id+'-javascript.png')});
     const lua=await convert('lua');await checks[id]();assert.deepEqual((await state()).errors,[]);
     console.log('READABLE_GAME_REVERSE_NATIVE_LUA_OK',id);
     await page.screenshot({path:join(evidence,id+'-lua.png')});
     await load(id);assert.equal((await state()).lua,original.lua);assert.equal((await state()).html,original.html);assert.equal((await state()).css,original.css);
     await writeFile(join(evidence,id+'-readable.js'),js.javascript);await writeFile(join(evidence,id+'-roundtrip.lua'),lua.lua);
   }catch(error){
     console.log('READABLE_GAME_NATIVE_FAILURE',id,JSON.stringify(await state()).slice(0,3000),await page.evaluate(()=>document.querySelector('#console-lines').textContent));
     await page.screenshot({path:join(evidence,id+'-failure.png')});throw error;
   }
 }
 console.log('READABLE_ALL_FOUR_LARGE_GAMES_ORIGINAL_AND_BOTH_NATIVE_DIRECTIONS_OK');
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
