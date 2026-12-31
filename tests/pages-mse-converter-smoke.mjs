import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-mse-copy-'));await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18422','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser,page;const proof='artifacts/mse-converter';await mkdir(proof,{recursive:true});
try{
 const base='http://127.0.0.1:18422/webrender-engine/',doc='target/media-test/mse.html',fixtureUrl=base+'target/media-test/mse-fixture.js';
 for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 const manifest=await(await fetch(base+'assets/pages-comparison-projects.json')).json(),row=manifest.entries.find(x=>x.path===doc);
 const originalHtml=await(await fetch(base+doc)).text(),fixtureSource=await(await fetch(fixtureUrl)).text();
 const fixture=JSON.parse(fixtureSource.match(/^var streamFixture=(.*);\s*$/s)[1]),segments=fixture.segments.map(s=>Buffer.from(s,'base64'));
 assert.equal(row.status,'copy');assert.equal(row.project.bundle.length,2);assert.equal(row.project.bundle[0].source,fixtureSource);assert.equal(row.project.bundle[1].source,originalHtml.match(/<script>([\s\S]*?)<\/script>/)[1]);
 browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});page=await browser.newPage({viewport:{width:1300,height:920}});
 const wait=(fn,arg=null,timeout=25000)=>page.waitForFunction(fn,arg,{timeout});
 const state=()=>page.evaluate(()=>{const e=window.__ENGINE__,f=k=>document.getElementById(k),d=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')||'{}');return{status:f('play-state')?.textContent,selection:f('play-example')?.value,language:f('play-script-language')?.value,html:f('play-html')?.value,lua:f('play-lua')?.value,javascript:f('play-javascript')?.value,drafts:d.drafts,mode:e.pageScripting,base:e.baseUrl,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id),choose=(id,value)=>page.evaluate(({id,value})=>{const f=document.getElementById(id);f.value=value;f.dispatchEvent(new Event('change',{bubbles:true}))},{id,value});
 const staticReady=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 const ready=async()=>{await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled);const s=await state();assert.ok(s.status.startsWith('Listo'),JSON.stringify(s.errors));await wait(()=>window.__ENGINE__.document.getElementById('stream-video')._mediaSession?.media.readyState>=2)};
 const js=source=>page.evaluate(source=>window.__ENGINE__.scriptRuntime.evalScript(source),source);
 const nativeLua=source=>page.evaluate(source=>window.__ENGINE__.luaRuntime.execute(source,'mse-converter-acceptance.lua'),source);
 const luaUpdates=async n=>{for(let i=0;i<80;i++){const start=await page.evaluate(()=>window.__ENGINE__.consoleEntries.length);assert.equal(await nativeLua('print("MSE_UPDATES",updates)'),true);const out=await page.evaluate(start=>window.__ENGINE__.consoleEntries.slice(start).map(x=>x.parts.map(String).join(' ')).join(' '),start);if(new RegExp('MSE_UPDATES\\s+'+n+'(?:\\s|$)').test(out))return;await new Promise(r=>setTimeout(r,50));}throw Error('Native Lua updates did not reach '+n);};
 const track=()=>page.evaluate(()=>{const e=window.__ENGINE__,v=e.document.getElementById('stream-video')._mediaSession;return{stats:e.media.streams.stats,src:v.currentSrc,time:v.media.currentTime,paused:v.media.paused,status:e.document.getElementById('stream-log').textContent,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
 const pixel=()=>page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('stream-video')._primaryBox;e.paint();const c=e.canvas;return Array.from(c.getContext('2d').getImageData(Math.round((b.contentX+40-e.rootScroll.x)*e.dpr),Math.round((b.contentY+40-e.rootScroll.y)*e.dpr),1,1).data)});
 const physicalPlay=async()=>{const p=await page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();e.paint();const b=e.document.getElementById('stream-video')._primaryBox,r=e.canvas.getBoundingClientRect();return{x:r.left+(b.contentX+12-e.rootScroll.x)*r.width/e.viewport.width,y:r.top+(b.contentY+160-e.rootScroll.y)*r.height/e.viewport.height}});await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',clickCount:1});await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',clickCount:1})};
 const seek=async t=>{await page.evaluate(t=>{const m=window.__ENGINE__.document.getElementById('stream-video')._mediaSession.media;m.pause();m.currentTime=t},t);await wait(t=>{const m=window.__ENGINE__.document.getElementById('stream-video')._mediaSession.media;return !m.seeking&&Math.abs(m.currentTime-t)<.03},t);await new Promise(r=>setTimeout(r,150));};
 const interactions=async language=>{
  const total=segments.reduce((n,b)=>n+b.length,0),initialBytes=segments[0].length+segments[1].length;
  await wait(n=>window.__ENGINE__.media.streams.stats.appendedBytes===n,initialBytes);
  await physicalPlay();await wait(()=>{const m=window.__ENGINE__.document.getElementById('stream-video')._mediaSession.media;return !m.paused&&m.currentTime>.15});
  const red=await pixel();assert.ok(red[0]>180&&red[1]<70&&red[2]<70,JSON.stringify(red));
  for(let i=2;i<segments.length;i++){
   if(language==='javascript'){await wait(i=>window.__ENGINE__.scriptRuntime.evalScript('updates')===i,i);assert.equal(await js('appendNext()'),true)}
   else{await luaUpdates(i);assert.equal(await nativeLua('assert(appendNext())'),true)}
   await wait(n=>window.__ENGINE__.media.streams.stats.appendedBytes===n,segments.slice(0,i+1).reduce((n,b)=>n+b.length,0))
  }
  if(language==='javascript'){await wait(i=>window.__ENGINE__.scriptRuntime.evalScript('updates')===i,segments.length);await js('stream.endOfStream()');}
  else{await luaUpdates(segments.length);assert.equal(await nativeLua('J.aplica(J.met(stream,"endOfStream"),stream)'),true);}
  await wait(()=>window.__ENGINE__.document.getElementById('stream-log').textContent.includes('sourceended'));
  await seek(1.25);const green=await pixel();assert.ok(green[1]>180&&green[0]<70&&green[2]<70,JSON.stringify(green));
  await seek(2.25);const blue=await pixel();assert.ok(blue[2]>180&&blue[0]<70&&blue[1]<70,JSON.stringify(blue));
  let events;if(language==='javascript'){events=JSON.parse(await js('JSON.stringify(streamEvents)'));assert.equal(await js('streamFault'),'');}
  else{const n=await page.evaluate(()=>window.__ENGINE__.consoleEntries.length);assert.equal(await nativeLua('assert(streamFault=="");print("EVENTS",J.aplica(J.met(streamEvents,"join"),streamEvents,","))'),true);events=(await page.evaluate(n=>window.__ENGINE__.consoleEntries.slice(n).map(x=>x.parts.map(String).join(' ')).join('\n'),n)).match(/EVENTS\s+([^\n]+)/)[1].split(',');}
  assert.equal(events.filter(x=>x==='updateend').length,segments.length);assert.equal(events.filter(x=>x==='sourceopen').length,1);assert.equal(events.filter(x=>x==='sourceended').length,1);assert.ok(!events.includes('error'));const s=await track();assert.equal(s.stats.appendedBytes,total);assert.deepEqual(s.errors,[]);await page.screenshot({path:proof+'/'+language+'-blue.png'});return{events,red,green,blue,total};
 };
 await page.goto(base+'index.html?doc='+encodeURIComponent('/webrender-engine/'+doc),{waitUntil:'domcontentloaded'});await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('comparison-copy-link').hidden);
 const copy=await page.evaluate(()=>document.getElementById('comparison-copy-link').href);await page.goto(copy,{waitUntil:'domcontentloaded'});await staticReady();
 const original=await state();assert.equal(original.javascript,fixtureSource);assert.equal(original.base,base+doc);assert.deepEqual(original.mode,{lua:false,javascript:false});
 await choose('play-bundle-file','1');assert.equal((await state()).javascript,row.project.bundle[1].source);await choose('play-bundle-file','0');assert.equal((await state()).javascript,fixtureSource);
 await click('play-run');await ready();const source=await interactions('javascript');
 await choose('play-convert-strategy','readable');await click('play-convert');await wait(()=>document.getElementById('play-state').textContent.includes('requieren Fidelidad'));assert.equal((await state()).selection,original.selection);
 await choose('play-convert-strategy','fidelity');await click('play-convert');await staticReady();
 const converted=await state();assert.equal(converted.language,'lua');assert.match(converted.lua,/__AuroraDecodeBase64/);assert.deepEqual(converted.mode,{lua:false,javascript:false});assert.equal(converted.drafts.find(x=>x.id===original.selection).code.bundle[0].source,fixtureSource);assert.equal(converted.drafts.find(x=>x.id===original.selection).code.bundle[1].source,row.project.bundle[1].source);
 await click('play-run');await ready();const target=await interactions('lua');assert.deepEqual(target,source);
 assert.equal(await(await fetch(base+doc)).text(),originalHtml);assert.equal(await(await fetch(fixtureUrl)).text(),fixtureSource);
 const denied=await page.evaluate(async entries=>{const w=new Worker('assets/pages-converter-worker.js',{type:'module'});return await new Promise(resolve=>{w.onmessage=e=>{w.terminate();resolve(e.data)};w.postMessage({from:'javascript',strategy:'fidelity',jsBundle:entries.map(({slot,...e})=>e)})})},[row.project.bundle[0],{...row.project.bundle[1],source:row.project.bundle[1].source.replace('bits>=8','bits>=7')}]);assert.equal(denied.ok,false);assert.match(denied.message,/bucle Base64 puro/);
 console.log('MSE_ACTUAL_COMPARISON_JS_TO_LUA_REAL_BINARY_DECODE_PIXELS_EVENTS_OK',JSON.stringify(target));
}catch(e){console.error('MSE_CONVERSION_FAILURE',page?await page.evaluate(()=>({status:document.getElementById('play-state')?.textContent,stats:window.__ENGINE__?.media?.streams?.stats,logs:window.__ENGINE__?.consoleEntries?.slice(-20),mode:window.__ENGINE__?.pageScripting})).catch(()=>null):null);throw e}
finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true})}
