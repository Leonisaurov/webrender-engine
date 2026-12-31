import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-local-assets-'));await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18441','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const base='http://127.0.0.1:18441/webrender-engine/',route='./__aurora_local_assets__/';
let browser,page;
try{
 for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
 page=await browser.newPage({viewport:{width:1440,height:1000}});
 const wait=(fn,arg=null)=>page.waitForFunction(fn,arg,{timeout:30000});
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id);
 const choose=(id,value)=>page.evaluate(({id,value})=>{const e=document.getElementById(id);e.value=value;e.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});
 const set=fields=>page.evaluate(fields=>{for(const [k,v] of Object.entries(fields)){const e=document.getElementById('play-'+k);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));}},fields);
 const state=()=>page.evaluate(()=>{const w=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2'));return {active:w.active,drafts:w.drafts,code:w.drafts.find(d=>d.id===w.active)?.code,status:document.getElementById('play-state').textContent,mode:window.__ENGINE__.pageScripting,errors:window.__ENGINE__.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))};});
 const go=()=>page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 const staticReady=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 const ready=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.startsWith('Listo'));
 const load=async id=>{await choose('play-example',id);await click('play-load-example');await staticReady();};
 const add=async (files,prefix='')=>page.evaluate(async ({files,prefix})=>{
  const input=document.getElementById('play-asset-files'),transfer=new DataTransfer();
  document.getElementById('play-asset-prefix').value=prefix;
  for(const item of files){
   let blob;
   if(item.fixture){const res=await fetch(item.fixture);if(!res.ok)throw Error('Missing fixture');blob=await res.blob();}
   else if(item.png){const c=document.createElement('canvas');c.width=c.height=16;const ctx=c.getContext('2d');ctx.fillStyle=item.png;ctx.fillRect(0,0,16,16);blob=await new Promise(r=>c.toBlob(r,'image/png'));}
   else blob=new Blob([item.text]);
   transfer.items.add(new File([blob],item.name));
  }
  input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
 },{files,prefix});
 const remove=async name=>{await page.evaluate(name=>[...document.querySelectorAll('#play-asset-list button')].find(b=>b.getAttribute('aria-label')==='Quitar '+name).click(),name);await page.evaluate(()=>document.querySelector('#play-asset-dialog button[value=remove]').click());await staticReady();};
 await go();await ready();
 const html='<link rel="stylesheet" href="'+route+'theme.css"><main id="target"><img id="photo" width="16" height="16" src="'+route+'photo.png"><video id="clip" width="160" height="90" muted src="'+route+'clip.webm"></video><audio id="tone" src="'+route+'tone.wav"></audio></main>';
 await set({html,css:'',lua:'print("ASSETS_GUEST_RUN")'});
 await add([{name:'photo.png',png:'#ff0000'},{name:'theme.css',text:'main { width: 220px; background-color:#00ff00; }'},{name:'clip.webm',fixture:'target/media-test/clip.webm'},{name:'tone.wav',fixture:'target/media-test/tone.wav'},{name:'unsafe.js',text:'globalThis.LOCAL_ASSET_WRONGLY_RAN=true;'},{name:'data.txt',text:'hello local'}]);
 await staticReady();await wait(()=>document.getElementById('play-asset-count').textContent==='6 recursos');
 const original=await state();assert.equal(original.code.assets.length,6);assert.deepEqual(original.mode,{javascript:false,lua:false});assert.equal(await page.evaluate(()=>globalThis.LOCAL_ASSET_WRONGLY_RAN),undefined);
 assert.ok(original.code.assets.every(a=>/^[0-9a-f]{64}$/.test(a.sha)&&Object.keys(a).length===4));
 assert.ok(!JSON.stringify(original).includes('hello local'));
 await go();await staticReady();assert.deepEqual((await state()).code.assets,original.code.assets);
 await click('play-run');await ready();
 await wait(()=>window.__ENGINE__.document.getElementById('clip')._mediaSession?.media.readyState>=2&&window.__ENGINE__.document.getElementById('tone')._mediaSession?.media.readyState>=1);
 const media=await page.evaluate(async()=>{const e=window.__ENGINE__,v=e.document.getElementById('clip')._mediaSession.media;await v.play();return {width:v.videoWidth,height:v.videoHeight,duration:v.duration};});
 assert.deepEqual({width:media.width,height:media.height},{width:160,height:90});assert.ok(media.duration>2);
 await wait(()=>window.__ENGINE__.document.getElementById('clip')._mediaSession.media.currentTime>.12);
 const rendered=await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('photo')._primaryBox,m=e.document.getElementById('target')._primaryBox;e.paint();return {width:m.width,pixel:[...e.ctx2d.getImageData(Math.round((b.contentX+5-e.rootScroll.x)*e.dpr),Math.round((b.contentY+5-e.rootScroll.y)*e.dpr),1,1).data]};});
 assert.equal(rendered.width,220);assert.ok(rendered.pixel[0]>200&&rendered.pixel[1]<60,JSON.stringify(rendered));
 await mkdir('artifacts/playground-assets',{recursive:true});await page.screenshot({path:'artifacts/playground-assets/lua-local-media.png'});
 const body=await page.evaluate(async route=>{const r=await fetch(route+'data.txt');const bad=await fetch(route+'missing.txt');const ranged=await fetch(route+'clip.webm',{headers:{Range:'bytes=0-3'}});return {text:await r.text(),missing:bad.status,range:ranged.status,bytes:(await ranged.arrayBuffer()).byteLength};},route);
 assert.deepEqual(body,{text:'hello local',missing:404,range:206,bytes:4});
 // Exercise the same local bytes through the native Lua guest's own task/fetch APIs.
 await set({lua:'task.spawn(function() local r=task.await(fetch("'+route+'data.txt")); document:getElementById("target"):setAttribute("data-value",r:text()) end)'});
 await click('play-run');await ready();await wait(()=>window.__ENGINE__.document.getElementById('target').getAttribute('data-value')==='hello local');
 await set({lua:original.code.lua});
 // Original and converted copies preserve the same content-addressed manifest.
 await choose('play-convert-strategy','readable');await click('play-convert');await staticReady();
 const converted=await state();assert.notEqual(converted.active,original.active);assert.deepEqual(converted.code.assets,original.code.assets);
 await click('play-run');await ready();
 await wait(()=>window.__ENGINE__.document.getElementById('clip')._mediaSession?.media.readyState>=2);
 await set({javascript:'fetch("'+route+'data.txt").then(r=>r.text()).then(t=>document.getElementById("target").setAttribute("data-value",t));'});
 await click('play-run');await ready();await wait(()=>window.__ENGINE__.document.getElementById('target').getAttribute('data-value')==='hello local');
 // Restore generated code before producing another converted copy with same code but different assets.
 await set({javascript:converted.code.javascript});
 await remove('data.txt');await add([{name:'data.txt',text:'different bytes'}]);await staticReady();
 assert.notDeepEqual((await state()).code.assets,original.code.assets);
 await load(original.active);await choose('play-convert-strategy','readable');await click('play-convert');await staticReady();
 const sibling=await state();assert.notEqual(sibling.active,converted.active);assert.equal(await page.evaluate(()=>document.getElementById('play-clean-drafts').disabled),true);
 await remove('data.txt');assert.equal(await page.evaluate(async route=>(await fetch(route+'data.txt')).status,route),404);
 await load(original.active);assert.equal(await page.evaluate(async route=>await(await fetch(route+'data.txt')).text(),route),'hello local');
 await add([{name:'x.txt',text:'bad'}],'../bad');await wait(()=>document.getElementById('play-asset-status').textContent.includes('Ruta de recurso no válida'));
 assert.equal((await state()).code.assets.length,6);
 // The hosted application never receives a user-uploaded script as executable content.
 const denied=await page.evaluate(async route=>{let executed=false;try{await import(route+'unsafe.js');executed=true;}catch{}return {executed,global:!!globalThis.LOCAL_ASSET_WRONGLY_RAN};},route);
 assert.deepEqual(denied,{executed:false,global:false});
 // A stale tab must not overwrite or reclaim assets persisted by another
 // tab which has since closed. The active client count is now only one.
 const stale=page;
 const fresh=await browser.newPage({viewport:{width:1280,height:900}});page=fresh;
 await go();await staticReady();await add([{name:'tab-b.txt',text:'preserved after tab closes'}]);await staticReady();
 const freshState=await state(),freshRaw=await page.evaluate(()=>localStorage.getItem('aurora-playground-workspace-v2'));
 assert.equal(freshState.code.assets.length,7);assert.equal(await page.evaluate(async route=>await(await fetch(route+'tab-b.txt')).text(),route),'preserved after tab closes');
 await fresh.close();page=stale;
 await remove('data.txt');
 await wait(()=>document.getElementById('play-draft-status').textContent.includes('otra pestaña'));
 assert.equal(await page.evaluate(()=>localStorage.getItem('aurora-playground-workspace-v2')),freshRaw,'stale tab cannot overwrite persisted workspace');
 await go();await staticReady();assert.deepEqual((await state()).code.assets,freshState.code.assets);
 assert.equal(await page.evaluate(async route=>await(await fetch(route+'tab-b.txt')).text(),route),'preserved after tab closes');
 await remove('tab-b.txt');assert.equal(await page.evaluate(async route=>(await fetch(route+'tab-b.txt')).status,route),404);
 console.log('PLAYGROUND_ASSETS_STALE_TAB_GC_AND_DRAFT_WRITE_ISOLATION_OK');
 console.log('PLAYGROUND_LOCAL_ASSETS_REAL_LUA_JS_MEDIA_IMAGE_CSS_RELOAD_CONVERSION_ISOLATION_OK',JSON.stringify({media,rendered,body,assets:original.code.assets.length}));
}catch(error){if(page)console.error('PLAYGROUND_ASSETS_FAILURE',await page.evaluate(()=>({status:document.getElementById('play-state')?.textContent,assets:document.getElementById('play-asset-status')?.textContent,logs:window.__ENGINE__?.consoleEntries?.slice(-20)})).catch(()=>null));throw error;}
finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
