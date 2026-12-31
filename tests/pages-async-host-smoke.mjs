/** Real Aurora guest differential: native QuickJS versus native Lua+translated host bridge. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import pw from './cdp.mjs';
import { parseJs } from '../scripts/converter/vendor/jsParser.ts';
import { traducir } from '../scripts/converter/vendor/jsToLua.ts';
import { GLOBALES_JS } from '../scripts/converter/vendor/jsScopes.ts';

const source = `
async function main() {
  console.log("ASYNC:start");
  let cancelled=setTimeout(()=>console.log("ASYNC:BAD cancelled"),10);
  clearTimeout(cancelled);
  setTimeout(()=>console.log("ASYNC:zero timer"),0);
  queueMicrotask(()=>{console.log("ASYNC:micro");Promise.resolve().then(()=>console.log("ASYNC:nested promise"))});
  Promise.resolve().then(()=>{console.log("ASYNC:promise");queueMicrotask(()=>console.log("ASYNC:nested"))});
  await new Promise(r=>setTimeout(r,20));
  console.log("ASYNC:timer");
  let id; let n=0;
  await new Promise(done=>{id=setInterval(()=>{n++;console.log("ASYNC:tick"+n);if(n===2){clearInterval(id);done()}},10)});
  console.log("ASYNC:interval complete");
  const response=await fetch("async-fixture/json",{method:"POST",body:"payload",headers:{"x-test":"ok"}});
  console.log("ASYNC:http:"+response.status+":"+response.ok+":"+response.bodyUsed);
  const body=await response.json();
  console.log("ASYNC:json:"+body.answer+":"+response.bodyUsed);
  try{await response.text()}catch(e){console.log("ASYNC:consumed")}
  const missing=await fetch("async-fixture/missing");
  console.log("ASYNC:missing:"+missing.status+":"+missing.ok+":"+await missing.text());
  try{await fetch("file:///forbidden")}catch(e){console.log("ASYNC:policy rejection")}
  console.log("ASYNC:done");
}
main();
console.log("ASYNC:sync end");
`;
const expected = [
  'ASYNC:start','ASYNC:sync end','ASYNC:micro','ASYNC:promise','ASYNC:nested promise','ASYNC:nested','ASYNC:zero timer',
  'ASYNC:timer','ASYNC:tick1','ASYNC:tick2','ASYNC:interval complete',
  'ASYNC:http:200:true:false','ASYNC:json:42:true','ASYNC:consumed',
  'ASYNC:missing:404:false:missing','ASYNC:policy rejection','ASYNC:done'
];
const root=resolve('dist');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.lua':'text/plain','.woff2':'font/woff2','.png':'image/png'};
let posts=0, slowStarted=0, slowClosed=0;
let binaryGets=0;
const route='/webrender-engine/';
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(pathname===route+'async-fixture/json'){
      let body='';for await(const chunk of req)body+=chunk;
      assert.equal(req.method,'POST');assert.equal(req.headers['x-test'],'ok');assert.equal(body,'payload');posts++;
      res.writeHead(200,{'Content-Type':'application/json'});res.end('{"answer":42}');return;
    }
    if(pathname===route+'async-fixture/binary'){
      binaryGets++;res.writeHead(200,{'Content-Type':'application/octet-stream'});res.end(Buffer.from([0,255,128,65,0,254]));return;
    }
    if(pathname===route+'async-fixture/missing'){res.writeHead(404,{'Content-Type':'text/plain'});res.end('missing');return;}
    if(pathname===route+'async-fixture/slow'){
      slowStarted++; const timer=setTimeout(()=>{res.writeHead(200,{'Content-Type':'text/plain'});res.end('late');},1500);
      res.on('close',()=>{clearTimeout(timer);if(!res.writableEnded)slowClosed++;});return;
    }
    if(!pathname.startsWith(route)){res.writeHead(404);res.end();return;}
    const target=resolve(root,decodeURIComponent(pathname.slice(route.length))||'index.html');
    if(!target.startsWith(root+'/')){res.writeHead(403);res.end();return;}
    const file=await readFile(target);res.writeHead(200,{'Content-Type':mime[extname(target)]||'application/octet-stream','Cache-Control':'no-store'});res.end(file);
  }catch(error){res.writeHead(404);res.end('not found');}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+route;
const vendor='scripts/converter/vendor/';
const prelude=await Promise.all(['jsrt.lua','jsrt-async.lua','jsrt-aurora-host.lua'].map(x=>readFile(vendor+x,'utf8')));
const binaryPrelude=await readFile(vendor+'jsrt-binary.lua','utf8');
const translate=(js,binary=false)=>{
 const t=traducir(parseJs(js),{hostAsync:true});
 assert.equal(t.requiereHostAsync,true);
 const parts=binary?[prelude[0],binaryPrelude,...prelude.slice(1)]:prelude;
 return parts.join('\n')+'\nJ.installAuroraAsyncHost()\n'+t.lua;
};
const html=(script,lang)=>'<!doctype html><html><head><meta charset="utf-8"></head><body><p id="probe">async probe</p><script'+(lang==='lua'?' type="text/lua"':'')+'>'+script+'\n</script></body></html>';
let browser;
try{
 browser=await pw.chromium.launch();
 const page=await browser.newPage({viewport:{width:1100,height:800}});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>typeof window.__auroraRunPlayground==='function'&&window.__ENGINE__?.ready,null,{timeout:30000});
 async function load(script,language){
  await page.evaluate(({content,language})=>window.__auroraRunPlayground(content,language),{content:html(script,language),language});
 }
 async function logs(){
  return page.evaluate(()=>window.__ENGINE__.consoleEntries.map(e=>({message:e.parts.map(String).join(' '),level:e.level})));
 }
 async function markers(){
  return (await logs()).map(e=>e.message).filter(x=>x.includes('ASYNC:')).map(x=>x.slice(x.indexOf('ASYNC:')));
 }
 for(const language of ['javascript','lua']){
   await load(language==='lua'?translate(source):source,language);
   try{await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ').includes('ASYNC:done')),null,{timeout:30000});}
   catch(error){console.error(language,await logs());throw error;}
   assert.deepEqual(await markers(),expected,language+' guest trace');
   assert.deepEqual((await logs()).filter(x=>x.level==='error'),[],language+' errors');
   console.log('NATIVE_ASYNC_HOST_'+language.toUpperCase()+'_OK',expected.length,'markers');
 }
 assert.equal(posts,2,'both real native guests made actual POST through Aurora policy');

 const binarySource=`
 async function runBinary(){
   const r=await fetch("async-fixture/binary"),c=r.clone();
   console.log("BINARY:initial:"+r.bodyUsed+":"+c.bodyUsed);
   const a=await r.arrayBuffer(),b=await c.arrayBuffer();
   const x=new Uint8Array(a),y=new Uint8Array(b);
   console.log("BINARY:bytes:"+a.byteLength+":"+x[0]+":"+x[1]+":"+x[2]+":"+x[3]+":"+x[4]+":"+x[5]);
   x[1]=7;
   console.log("BINARY:clone:"+b.byteLength+":"+y[1]+":"+r.bodyUsed+":"+c.bodyUsed);
   try{r.clone()}catch(e){console.log("BINARY:clone after consume:"+e.name)}
   try{await c.text()}catch(e){console.log("BINARY:read after consume:"+e.name)}
   console.log("BINARY:done");
 }
 runBinary();
 `;
 const binaryExpected=['BINARY:initial:false:false','BINARY:bytes:6:0:255:128:65:0:254','BINARY:clone:6:255:true:true','BINARY:clone after consume:TypeError','BINARY:read after consume:TypeError','BINARY:done'];
 for(const language of ['javascript','lua']){
   await load(language==='lua'?translate(binarySource,true):binarySource,language);
   try{await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ').includes('BINARY:done')),null,{timeout:30000});}
   catch(error){console.error(language,await logs());throw error;}
   assert.deepEqual((await logs()).filter(e=>e.message.includes('BINARY:')).map(e=>e.message.slice(e.message.indexOf('BINARY:'))),binaryExpected,language+' binary trace');
   assert.deepEqual((await logs()).filter(x=>x.level==='error'),[],language+' binary errors');
 }
 assert.equal(binaryGets,2,'native clone does not repeat the network request');
 console.log('NATIVE_TRANSLATED_BINARY_FETCH_CLONE_CONSUME_ALIAS_OK',binaryExpected.length,binaryGets);

 const xhrSource=`
 async function getBytes(){
   let loaded=0;
   const result=await new Promise((resolve,reject)=>{
     const x=new XMLHttpRequest();
     x.open("GET","async-fixture/binary");
     x.responseType="arraybuffer";
     x.onload=e=>{loaded++;console.log("XHR:load:"+x.status+":"+(e.target===x));console.log("XHR:identity:"+(x.response===x.response));resolve(x.response)};
     x.onerror=reject;
     x.send();
   });
   const b=new Uint8Array(result);
   console.log("XHR:bytes:"+b.length+":"+b[0]+":"+b[1]+":"+b[2]+":"+b[3]+":"+b[4]+":"+b[5]+":"+loaded);
   const p=document.getElementById("probe");let persistent=0;
   p.addEventListener("click",()=>console.log("ONCE:once"),{once:true});
   p.addEventListener("click",()=>console.log("ONCE:ordinary:"+(++persistent)));
   console.log("XHR:done");
 }
 getBytes();
 `;
 const xhrExpected=['XHR:load:200:true','XHR:identity:true','XHR:bytes:6:0:255:128:65:0:254:1','XHR:done'];
 const guestClick=async id=>{
   const point=await page.evaluate(id=>{
     const e=window.__ENGINE__;e.flushLayout();e.paint();
     const n=e.document.getElementById(id),b=n._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr;
     for(const fy of [.5,.2,.8])for(const fx of [.5,.2,.8]){
       const docX=b.x+b.width*fx,docY=b.y+b.height*fy,clientX=docX-e.rootScroll.x,clientY=docY-e.rootScroll.y;
       if(clientX<0||clientY<0||clientX>=e.viewport.width||clientY>=e.viewport.height)continue;
       if(e.input.hit({docX,docY,clientX,clientY})?.element===n)return {x:r.left+clientX*r.width*d/e.canvas.width,y:r.top+clientY*r.height*d/e.canvas.height};
     }
     return null;
   },id);
   assert.ok(point,"Expected visible native Aurora hit region for "+id);
   await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
   await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
 };
 const binaryGuestPrelude=await readFile('dist/assets/pages-converter-guest.async-binary.lua','utf8');
 // Use the same explicit global admission as the Playground converter.
 let translatedXHR;const hadDocument=GLOBALES_JS.has('document');
 try{GLOBALES_JS.add('document');translatedXHR=traducir(parseJs(xhrSource),{hostAsync:true});}
 finally{if(!hadDocument)GLOBALES_JS.delete('document');}
 assert.equal(translatedXHR.requiereHostAsync,true);
 for(const language of ['javascript','lua']){
   await load(language==='lua'?binaryGuestPrelude+'\nJ.installAuroraAsyncHost()\n'+translatedXHR.lua:xhrSource,language);
   try{await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ').includes('XHR:done')),null,{timeout:30000});}
   catch(error){console.error(language,await logs());throw error;}
   assert.deepEqual((await logs()).filter(e=>e.message.includes('XHR:')).map(e=>e.message.slice(e.message.indexOf('XHR:'))),xhrExpected,language+' XHR trace');
   await guestClick('probe');await guestClick('probe');
   await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ').includes('ONCE:ordinary:2')),null,{timeout:30000});
   assert.deepEqual((await logs()).filter(e=>e.message.includes('ONCE:')).map(e=>e.message.slice(e.message.indexOf('ONCE:'))),['ONCE:once','ONCE:ordinary:1','ONCE:ordinary:2'],language+' native once listeners');
   assert.deepEqual((await logs()).filter(x=>x.level==='error'),[],language+' XHR/once errors');
 }
 assert.equal(binaryGets,4,'each native guest makes one XHR request');
 console.log('NATIVE_TRANSLATED_XHR_BINARY_CALLBACK_IDENTITY_OK',xhrExpected.length,binaryGets);

 // Exercise the manifest regex operations on the actual shipped DASH/HLS
 // manifests in both guest VMs, without host RegExp execution in Lua.
 const [mpd,master,low]=await Promise.all(['adaptive.mpd','master.m3u8','low.m3u8'].map(name=>readFile('dist/target/media-test/'+name,'utf8')));
 const manifestSource='var mpd='+JSON.stringify(mpd)+'; var master='+JSON.stringify(master)+'; var media='+JSON.stringify(low)+';'+String.raw`
 function attr(text,name){var m=text.match(new RegExp('(?:^|\\s)'+name+'="([^"]+)"'));return m?m[1]:''}
 var codec=attr(mpd.match(/<AdaptationSet([^>]*)>/)[1],'codecs'),out=[];
 for(var m of mpd.matchAll(/<Representation([^>]*)>([\s\S]*?)<\/Representation>/g)){
   var init=attr(m[2].match(/<Initialization([^>]*)\/>/)[1],'sourceURL');
   var segments=Array.from(m[2].matchAll(/<SegmentURL([^>]*)\/>/g),x=>attr(x[1],'media'));
   out.push([attr(m[1],'id'),Number(attr(m[1],'width')),init,segments]);
 }
 var lines=master.trim().split(/\r?\n/),variant=[];
 for(var i=0;i<lines.length;i++)if(lines[i].startsWith('#EXT-X-STREAM-INF:')){
   var tag=lines[i],uri=lines[++i];
   variant.push([tag.match(/CODECS="([^"]+)"/)[1],Number(tag.match(/RESOLUTION=(\d+)x/)[1]),uri]);
 }
 var mediaLines=media.trim().split(/\r?\n/);
 var map=mediaLines.find(l=>l.startsWith('#EXT-X-MAP:')).match(/URI="([^"]+)"/)[1];
 var boundaries=[attr('xid="bad" id="good"','id'),attr('id="" id="ok"','id'),attr('id="start"','id'),attr('missing','id'),'a\r\nb\n'.split(/\r?\n/).join('|')];
 console.log("MANIFEST:"+JSON.stringify([codec,out,variant,map,boundaries]));
 `;
 const translatedManifest=traducir(parseJs(manifestSource),{hostAsync:true,hostRegexProfile:'aurora-manifest-v1'});
 assert.equal(translatedManifest.requiereHostRegex,true);
 let manifestOracle;
 for(const language of ['javascript','lua']){
   await load(language==='lua'?binaryGuestPrelude+'\n'+translatedManifest.lua:manifestSource,language);
   try{await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ').includes('MANIFEST:')),null,{timeout:30000});}
   catch(error){console.error(language,await logs());throw error;}
   const marker=(await logs()).find(e=>e.message.includes('MANIFEST:')).message.split('MANIFEST:')[1];
   const observed=JSON.parse(marker);
   assert.equal(observed[1].length,2);assert.equal(observed[2].length,2);
   assert.ok(observed[1].every(rep=>rep[3].length===3));assert.deepEqual(observed[4],['good','ok','start','','a|b|']);
   if(language==='javascript')manifestOracle=observed;else assert.deepEqual(observed,manifestOracle);
   assert.deepEqual((await logs()).filter(x=>x.level==='error'),[],language+' manifest regex errors');
 }
 console.log('NATIVE_TRANSLATED_ACTUAL_DASH_HLS_MANIFEST_REGEX_OK',JSON.stringify(manifestOracle));






 // Convert the actual distributed adaptive player through the production Worker,
 // not a rewritten mini-demo, and execute on the genuine native Lua guest.
 const adaptiveSource=await readFile('dist/target/media-test/adaptive-player.js','utf8');
 const workerConvert=source=>page.evaluate(async source=>{
   const w=new Worker('assets/pages-converter-worker.js',{type:'module'});
   return await new Promise((resolve,reject)=>{
     const id=setTimeout(()=>{w.terminate();reject(Error('Adaptive converter timed out'))},15000);
     w.onerror=e=>{clearTimeout(id);w.terminate();reject(Error(e.message))};
     w.onmessage=e=>{clearTimeout(id);w.terminate();resolve(e.data)};
     w.postMessage({source,from:'javascript',strategy:'fidelity'});
   });
 },source);
 const result=await workerConvert(adaptiveSource);
 assert.equal(result.ok,true,result.message);
 assert.equal(result.runtime,'seis-js-lua-async-binary-v1');
 assert.match(result.code,/J.installAuroraAsyncHost/);
 // The original pure equality loop is actually lowered, never a guessed
 // equality for arbitrary receivers or modified source.
 assert.match(result.code,/__AuroraEqualArrayBuffers/);
 const modified=await workerConvert(adaptiveSource.replace('if(x[i]!==y[i])return false','if(x[i]===y[i])return false'));
 assert.equal(modified.ok,true,modified.message);
 assert.doesNotMatch(modified.code,/__AuroraEqualArrayBuffers/);
 await load(binaryGuestPrelude+'\n'+String.raw`
 local equal=__AuroraEqualArrayBuffers
 local zero=J.nuevo(ArrayBuffer,513)
 local another=J.bufferFromBytes(string.rep("\0",513))
 assert(equal(zero,another)==true)
 J.bufferWriteBytes(another,string.char(255),512)
 assert(equal(zero,another)==false)
 assert(equal(zero,J.nuevo(ArrayBuffer,512))==false)
 assert(equal(zero,J.nuevo(Uint8Array,513))==J.NULO)
 assert(equal(zero,zero)==true)
 local typed=J.nuevo(Uint8Array,another)
 assert(J.prop(typed,512)==255 and J.prop(typed,511)==0)
 local signed=J.nuevo(Int8Array,another)
 assert(J.prop(signed,512)==-1)
 print("BINARY_EQUALITY_EXACT_BOUNDED_OK")
 `,'lua');
 await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ').includes('BINARY_EQUALITY_EXACT_BOUNDED_OK')),null,{timeout:10000});
 assert.deepEqual((await logs()).filter(x=>x.level==='error'),[]);

 for(const extra of ['\neval("1")','\nvar denied={__proto__:1}','\nvar denied=new RegExp(".*")','\nsecretGlobal=3','\nvar __AuroraEqualArrayBuffers=0']){
   assert.equal((await workerConvert(adaptiveSource+extra)).ok,false,'adaptive profile must refuse '+extra);
 }
 const stats=()=>page.evaluate(()=>{
   const e=window.__ENGINE__,v=e.document.getElementById('adaptive-video'),m=v?._mediaSession?.media;
   return {status:e.document.getElementById('adaptive-log')?.textContent,media:m?{width:m.videoWidth,time:m.currentTime,paused:m.paused,error:m.error?.message??null}:null,stats:e.media.streams.stats,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))};
 });
 const guestJS=source=>page.evaluate(source=>window.__ENGINE__.scriptRuntime.evalScript(source),source);
 const guestLua=source=>page.evaluate(source=>window.__ENGINE__.luaRuntime.execute(source,'adaptive-converter-acceptance.lua'),source);
 const guestState=async language=>{
   if(language==='javascript')return JSON.parse(await guestJS('JSON.stringify({ready:adaptiveReady,done:adaptiveDone,fault:adaptiveFault,checks:binaryChecks,bytes:bytesFetched,events:adaptiveEvents})'));
   const n=await page.evaluate(()=>window.__ENGINE__.consoleEntries.length);
   assert.equal(await guestLua('print("ADAPTIVE_STATE:"..J.JSON.stringify(J.obj("ready",adaptiveReady,"done",adaptiveDone,"fault",adaptiveFault,"checks",binaryChecks,"bytes",bytesFetched,"events",adaptiveEvents)))'),true);
   const line=await page.evaluate(n=>window.__ENGINE__.consoleEntries.slice(n).map(e=>e.parts.map(String).join(' ')).find(s=>s.startsWith('ADAPTIVE_STATE:')),n);
   assert.ok(line,'Lua adaptive guest state missing');
   return JSON.parse(line.slice('ADAPTIVE_STATE:'.length));
 };
 const waitAdaptive=async(language,predicate)=>{
   for(let i=0;i<160;i++){
     const host=await stats();if(host.errors.length||host.media?.error)throw Error('Adaptive native failure: '+JSON.stringify(host));
     const guest=await guestState(language);
     if(guest.fault)throw Error('Adaptive guest fault: '+guest.fault);
     if(predicate(guest,host))return {guest,host};
     await page.waitForTimeout(100);
   }
   throw Error('Adaptive wait timed out '+JSON.stringify(await stats()));
 };
 const seekAdaptive=async t=>{
   await page.evaluate(t=>{const m=window.__ENGINE__.document.getElementById('adaptive-video')._mediaSession.media;m.pause();m.currentTime=t},t);
   await page.waitForFunction(t=>{const m=window.__ENGINE__.document.getElementById('adaptive-video')._mediaSession.media;return !m.seeking&&Math.abs(m.currentTime-t)<.03},t,{timeout:12000});
   await page.waitForTimeout(150);
   return page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('adaptive-video')._primaryBox;e.paint();return Array.from(e.canvas.getContext('2d').getImageData(Math.round((b.contentX+40-e.rootScroll.x)*e.dpr),Math.round((b.contentY+40-e.rootScroll.y)*e.dpr),1,1).data)});
 };
 for(const mode of ['hls','dash']){
   const path='target/media-test/adaptive-'+mode+'.html';
   const original=await readFile('dist/'+path,'utf8');
   assert.ok(original.includes('<script src="adaptive-player.js"></script>'));
   let oracle;
   for(const language of ['javascript','lua']){
     const script=language==='javascript'?adaptiveSource:binaryGuestPrelude+'\n'+result.code;
     const content=original.replace('<script src="adaptive-player.js"></script>',()=>'<script'+(language==='lua'?' type="text/lua"':'')+'>'+script+'\n</script>');
     await page.evaluate(({content,language,path})=>window.__auroraRunPlayground(content,language,path),{content,language,path});
     const low=await waitAdaptive(language,(g,h)=>g.ready&&h.media?.width===160);
     assert.equal(low.guest.checks.magic,'ftyp');assert.equal(low.guest.checks.segmentMagic,'moof');
     for(const k of ['clone','xhr','used'])assert.equal(low.guest.checks[k],true);
     const red=await seekAdaptive(.25);assert.ok(red[0]>180&&red[1]<70&&red[2]<70,JSON.stringify(red));
     if(language==='javascript')await guestJS('void switchHigh().catch(e=>adaptiveFault=e.name+":"+e.message)');
     else assert.equal(await guestLua('switchHigh()'),true);
     const done=await waitAdaptive(language,(g,h)=>g.done&&h.stats.appendedBytes===g.bytes);
     const green=await seekAdaptive(1.25),blue=await seekAdaptive(2.25);
     assert.ok(green[1]>180&&green[0]<70&&green[2]<70,JSON.stringify(green));
     assert.ok(blue[2]>180&&blue[0]<70&&blue[1]<70,JSON.stringify(blue));
     assert.equal((await stats()).media.width,320);
     assert.equal(done.guest.events.filter(e=>e==='updateend').length,5);
     const observed={checks:done.guest.checks,bytes:done.guest.bytes,events:done.guest.events,pixels:[red,green,blue]};
     if(language==='javascript')oracle=observed;else assert.deepEqual(observed,oracle);
     assert.deepEqual((await stats()).errors,[]);
   }
   console.log('ACTUAL_ADAPTIVE_WORKER_NATIVE_'+mode.toUpperCase()+'_OK',JSON.stringify(oracle));
 }

 // Reproduce the slow-clock race deterministically in actual guest VMs.
 // Taking >8ms for a slice is not permission to let an earlier timer overtake
 // pending strict jobs. Override only the scheduler's test clock, not guards,
 // callback order, wall timers, or the production Lua/QuickJS code paths.
 const ordering=`
setTimeout(()=>console.log("ASYNC:zero"),0);
queueMicrotask(()=>{console.log("ASYNC:micro");Promise.resolve().then(()=>console.log("ASYNC:nested promise"))});
Promise.resolve().then(()=>{console.log("ASYNC:promise");queueMicrotask(()=>console.log("ASYNC:nested"))});
console.log("ASYNC:sync");
`;
 const orderingExpected=['ASYNC:sync','ASYNC:micro','ASYNC:promise','ASYNC:nested promise','ASYNC:nested','ASYNC:zero'];
 await page.evaluate(()=>{
   const q=window.__ENGINE__.platformMicrotasks;
   window.__oldCheckpointClock=q.now;
   let clock=0;q.now=()=>clock+=9;
 });
 try{
   for(const language of ['javascript','lua']){
     for(let iteration=0;iteration<12;iteration++){
       await load(language==='lua'?translate(ordering):ordering,language);
       await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.join(' ').includes('ASYNC:zero')),null,{timeout:30000});
       assert.deepEqual(await markers(),orderingExpected,language+' slow checkpoint iteration '+iteration);
       assert.deepEqual((await logs()).filter(x=>x.level==='error'),[],language+' slow checkpoint errors');
     }
     console.log('NATIVE_SLOW_CHECKPOINT_'+language.toUpperCase()+'_OK',12,'exact traces');
   }
   // Actual native MutationObserver is ordinary co-operative work. The same
   // FIFO becomes strict when explicit jobs are queued, including nested work.
   await load(`
local target=document:getElementById("probe")
local observer=MutationObserver(function()
  print("ASYNC:observer")
  queueMicrotask(function() print("ASYNC:nested observer") end)
end)
observer:observe(target,{attributes=true})
setTimeout(function() print("ASYNC:mixed timer") end,0)
target:setAttribute("data-probe","changed")
queueMicrotask(function() print("ASYNC:explicit") end)
`,'lua');
   await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.join(' ').includes('ASYNC:mixed timer')),null,{timeout:30000});
   assert.deepEqual(await markers(),['ASYNC:observer','ASYNC:explicit','ASYNC:nested observer','ASYNC:mixed timer']);
   console.log('NATIVE_MIXED_OBSERVER_STRICT_CHECKPOINT_OK');
   // Strict unbounded guest chains cannot starve the host forever or silently
   // continue after a timer. The retained continuation must be discarded and
   // a meaningful Engine diagnostic emitted at the existing 1024-job cap.
   await load(`
local count=0
local function pump()
  count=count+1
  queueMicrotask(pump)
end
setTimeout(function() print("ASYNC:budget timer:"..count) end,0)
queueMicrotask(pump)
`,'lua');
   await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.join(' ').includes('ASYNC:budget timer:')),null,{timeout:30000});
   assert.deepEqual(await markers(),['ASYNC:budget timer:1024']);
   const budgetErrors=(await logs()).filter(x=>x.level==='error');
   assert.equal(budgetErrors.filter(x=>x.message.includes('Platform microtask checkpoint exceeded 1024 callbacks; remaining jobs discarded')).length,1,JSON.stringify(budgetErrors));
   assert.equal(await page.evaluate(()=>window.__ENGINE__.luaRuntime.pendingMicrotasks.size),0);
   console.log('NATIVE_STRICT_CHECKPOINT_BUDGET_OK');
 }finally{
   await page.evaluate(()=>{window.__ENGINE__.platformMicrotasks.now=window.__oldCheckpointClock;delete window.__oldCheckpointClock;});
 }
 // A real retained native Lua microtask must be released on replacement before
 // the host checkpoint begins. execute() is synchronous; loadDocument advances
 // the generation immediately in the same host turn.
 await load('print("ASYNC:old realm ready")','lua');
 const replaced=await page.evaluate(async()=>{
   const previous=window.__ENGINE__.luaRuntime;
   const ok=previous.execute('queueMicrotask(function() print("ASYNC:BAD stale job") end)','strict-replacement.lua');
   const before=previous.pendingMicrotasks.size;
   await window.__auroraRunPlayground('<p id="new">replacement</p>','static');
   return {ok,before,after:previous.pendingMicrotasks.size,disposed:previous.disposed};
 });
 assert.deepEqual(replaced,{ok:true,before:1,after:0,disposed:true});
 await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
 assert.equal((await markers()).some(x=>x.includes('BAD')),false);
 assert.deepEqual((await logs()).filter(x=>x.level==='error'),[]);
 console.log('NATIVE_STRICT_CHECKPOINT_REPLACEMENT_OK');

 const slow='fetch("async-fixture/slow").then(()=>console.log("ASYNC:BAD late network"));setTimeout(()=>console.log("ASYNC:BAD late timer"),1500);';
 for(const language of ['javascript','lua']){
   const beforeStarted=slowStarted,beforeClosed=slowClosed;
   await load(language==='lua'?translate(slow):slow,language);
   for(let i=0;i<50&&slowStarted===beforeStarted;i++) await new Promise(r=>setTimeout(r,50));
   assert.equal(slowStarted,beforeStarted+1,language+' real host request started before teardown');
   await page.evaluate(()=>window.__auroraRunPlayground('<p id="new">new document</p>','static'));
   for(let i=0;i<30&&slowClosed===beforeClosed;i++) await new Promise(r=>setTimeout(r,50));
   assert.equal(slowClosed,beforeClosed+1,language+' document replacement aborted pending native fetch');
   await new Promise(r=>setTimeout(r,1600));
   assert.equal((await markers()).some(x=>x.includes('BAD')),false,language+' no late callbacks after replacement');
   assert.deepEqual((await logs()).filter(x=>x.level==='error'),[],language+' no stale guest error');
   console.log('NATIVE_ASYNC_HOST_TEARDOWN_'+language.toUpperCase()+'_OK');
 }
 // The real Playground Worker must now accept and package the same supported
 // async network program, keeping the original as a separate static draft.
 await page.evaluate(()=>{
   const select=document.getElementById('play-script-language');
   select.value='javascript';select.dispatchEvent(new Event('change',{bubbles:true}));
 });
 await page.waitForFunction(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar'),null,{timeout:30000});
 await page.evaluate(src=>{
   for(const [key,value] of Object.entries({html:'<p id="probe">async conversion</p>',css:'',javascript:src})){
     const field=document.getElementById('play-'+key);field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));
   }
 },source);
 const original=await page.evaluate(()=>document.getElementById('play-example').value);
 // Async/host APIs are supported only by the fidelity profile. The readable
 // mode must refuse the identical source without a copy, run, or fallback.
 await page.evaluate(()=>{
   const mode=document.getElementById('play-convert-strategy');
   if(mode.value!=='fidelity')throw Error('Fidelity must be the default strategy');
   mode.value='readable';mode.dispatchEvent(new Event('change',{bubbles:true}));
   document.getElementById('play-convert').click();
 });
 await page.waitForFunction(()=>!document.getElementById('play-convert').disabled&&document.getElementById('play-state').textContent.includes('Original intacto'),null,{timeout:30000});
 const refused=await page.evaluate(()=>({id:document.getElementById('play-example').value,code:document.getElementById('play-javascript').value,language:document.getElementById('play-script-language').value,policy:window.__ENGINE__.pageScripting}));
 assert.equal(refused.id,original);assert.equal(refused.code,source);assert.equal(refused.language,'javascript');
 assert.deepEqual(refused.policy,{lua:false,javascript:false});assert.equal(posts,2,'Readable refusal cannot perform network work');
 console.log('READABLE_ASYNC_REFUSAL_NO_FALLBACK_OR_EXECUTION_OK');
 await page.evaluate(()=>{
   const mode=document.getElementById('play-convert-strategy');mode.value='fidelity';mode.dispatchEvent(new Event('change',{bubbles:true}));
   document.getElementById('play-convert').click();
 });
 try{await page.waitForFunction(()=>!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent!=='Convirtiendo…',null,{timeout:30000});}
 catch(error){console.error('Converter state',await page.evaluate(()=>({state:document.getElementById('play-state').textContent,run:document.getElementById('play-run').disabled,convert:document.getElementById('play-convert').disabled,language:document.getElementById('play-script-language').value})));throw error;}
 const generated=await page.evaluate(()=>({state:document.getElementById('play-state').textContent,code:document.getElementById('play-lua').value,selection:document.getElementById('play-example').value,language:document.getElementById('play-script-language').value,policy:window.__ENGINE__.pageScripting}));
 assert.equal(generated.language,'lua',generated.state);
 assert.notEqual(generated.selection,original);assert.match(generated.code,/J.installAuroraAsyncHost/);
 assert.deepEqual(generated.policy,{lua:false,javascript:false});assert.equal(posts,2);
 // A saved fidelity async copy must remain static when the document is reopened.
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>!document.getElementById('play-run').disabled&&window.__ENGINE__?.ready&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'),null,{timeout:30000});
 const reopened=await page.evaluate(()=>{const work=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2'));return {id:document.getElementById('play-example').value,policy:window.__ENGINE__.pageScripting,code:work.drafts.find(d=>d.id===work.active)?.code};});
 assert.equal(reopened.id,generated.selection);assert.equal(reopened.code.runtime,'jsrt-async');assert.equal(reopened.code.strategy,'fidelity');
 assert.deepEqual(reopened.policy,{lua:false,javascript:false});assert.equal(posts,2,'No native network execution before Run');
 await page.evaluate(()=>document.getElementById('play-run').click());
 try{await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ').includes('ASYNC:done')),null,{timeout:30000});}
 catch(error){console.error('Worker converted guest',await logs());throw error;}
 assert.deepEqual(await markers(),expected);
 assert.equal(posts,3,'Worker-generated native Lua made third authenticated local fixture request');
 console.log('PLAYGROUND_WORKER_ASYNC_TIMERS_FETCH_NATIVE_LUA_OK');
 // Re-run the exact previously qualified JS-1B timer lifecycle corpus on this isolated preview.
 await new Promise((resolve,reject)=>{
   const p=spawn(process.execPath,['tests/js1b-timer-lifecycle.mjs'],{stdio:'inherit',env:{...process.env,BASE_URL:base.replace(/\/$/,'')}});
   p.once('error',reject);p.once('exit',code=>code===0?resolve():reject(Error('JS-1B timer lifecycle exit '+code)));
 });
}finally{
 await browser?.close();
 await new Promise(r=>server.close(r));
}
