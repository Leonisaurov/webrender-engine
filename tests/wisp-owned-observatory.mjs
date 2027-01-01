/** Canonical Pages origin mapped to loopback; WSS target is a distinct TLS fixture.
 * Direct static host denies both known resource paths to falsify any fallback. */
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import pw from './cdp.mjs';
const base='https://leonisaurov.github.io/webrender-engine/',origin=new URL(base).origin;
const relay=process.env.WISP_FIXTURE_RELAY,eventsFile=process.env.WISP_FIXTURE_EVENTS,directFile=process.env.WISP_OWNER_DIRECT_EVENTS;
const dir='artifacts/wisp-owned-observatory';
const events=async()=> (await readFile(eventsFile,'utf8').catch(()=> '')).split('\n').filter(Boolean).map(JSON.parse);
await mkdir(dir,{recursive:true});
const browser=await pw.chromium.launch({args:['--host-resolver-rules=MAP leonisaurov.github.io 127.0.0.1, EXCLUDE localhost','--no-proxy-server']});
try{
 const page=await browser.newPage({viewport:{width:1200,height:1200},deviceScaleFactor:1});
 const contexts=[],connections=[];
 page.on('Runtime.executionContextCreated',({context})=>contexts.push({id:context.id,session:page.sessionId}));
 page.on('Target.attachedToTarget',({sessionId})=>{
  page.conn.on('Runtime.executionContextCreated',({context})=>contexts.push({id:context.id,session:sessionId}),sessionId);
  void page.conn.send('Runtime.enable',{},sessionId).catch(()=>{});
 });
 await page.send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true});
 await page.send('Network.enable');
 page.on('Network.responseReceived',event=>connections.push({url:event.response.url,ip:event.response.remoteIPAddress}));
 await page.send('Network.setBlockedURLs',{urls:['*://wisp.dolci-vita.link/*']});
 await page.goto(base+'wisp-hosted.html',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!!document.querySelector('#load-owned-relay'),null,{timeout:30000});
 assert.equal(await page.evaluate(()=>location.origin),origin);
 const hostConnection=connections.find(x=>x.url===base+'wisp-hosted.html');
 assert.ok(hostConnection?.ip?.includes('127.0.0.1'),'canonical origin must resolve to local HTTPS fixture, never live Pages');
 assert.equal((await events()).length,0);
 await page.evaluate(relay=>{
  document.querySelector('#relay').value=relay;
  localStorage.setItem('__aurora_polyglot_storage_v1__:local:'+encodeURIComponent(location.origin)+':host-canary','parent-owned-secret');
  sessionStorage.setItem('__aurora_polyglot_storage_v1__:session:'+encodeURIComponent(location.origin)+':host-canary','parent-session-secret');
  window.postMessage({kind:'resource',id:5,url:location.origin+'/forged',destination:'image'},'*');
  document.querySelector('#load-owned-relay').click();
 },relay);
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Autoriza primero'),null,{timeout:5000});
 assert.equal((await events()).length,0,'no WSS without transport consent');
 await page.evaluate(()=>{
  document.querySelector('#transport-consent').checked=true;
  document.querySelector('#public-hosts').checked=true;document.querySelector('#public-hosts').dispatchEvent(new Event('change'));
  document.querySelector('#load-owned-relay').click();
 });
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('hosts exactos'),null,{timeout:5000});
 assert.equal((await events()).length,0,'public wildcard cannot authorize narrow owner proof');
 await page.evaluate(()=>{
  document.querySelector('#public-hosts').checked=false;document.querySelector('#public-hosts').dispatchEvent(new Event('change'));
  document.querySelector('#hosts').value='origin-aurora.example.net';
  document.querySelector('#load-owned-relay').click();
 });
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('autorización de host exacto'),null,{timeout:5000});
 assert.equal((await events()).length,0,'owner host must be exact-authorized');
 await page.evaluate(()=>{
  document.querySelector('#hosts').value='leonisaurov.github.io';
  document.querySelector('#address').value=location.origin+'/webrender-engine/assets/app.js';
  document.querySelector('#navigation').requestSubmit();
 });
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('origen anfitrión'),null,{timeout:5000});
 assert.equal((await events()).length,0,'arbitrary same-origin access stays refused');
 async function childEval(expression){
  for(const c of [...contexts].reverse()){
   try{
    const probe=await page.conn.send('Runtime.evaluate',{expression:'location.pathname.endsWith("wisp-hosted-frame.html") && !!window.__AURORA_HOSTED_ENGINE__',contextId:c.id,returnByValue:true},c.session);
    if(probe.result?.value===true){
     const r=await page.conn.send('Runtime.evaluate',{expression,contextId:c.id,awaitPromise:true,returnByValue:true},c.session);
     if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
     return r.result?.value;
    }
   }catch{}
  }
  throw Error('Opaque child context unavailable');
 }
 const until=async(expression,expected,timeout=12000)=>{const deadline=Date.now()+timeout;while(Date.now()<deadline){try{if(await childEval(expression)===expected)return;}catch{}await new Promise(r=>setTimeout(r,70));}throw Error('Opaque condition missing: '+expression);};
 const attr=(name,id='observatory')=>'window.__AURORA_HOSTED_ENGINE__.document.getElementById('+JSON.stringify(id)+')?.getAttribute('+JSON.stringify(name)+')';
 const text=id=>'window.__AURORA_HOSTED_ENGINE__.document.getElementById('+JSON.stringify(id)+')?.textContent';
 const start=()=>page.evaluate(()=>document.querySelector('#load-owned-relay').click());
 await start();
 await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('WISP · observatorio estático verificado')&&!document.querySelector('#authorize').disabled,null,{timeout:45000});
 await until(attr('data-runtime'),'static');
 const paths=(await events()).filter(e=>e.event==='target').map(e=>e.path);
 assert.deepEqual(paths,['/webrender-engine/target/lua-observatory/index.html','/webrender-engine/target/lua-observatory/observatorio.css']);
 assert.equal(await page.evaluate(()=>{try{void document.querySelector('#frame-container iframe').contentWindow.document;return false;}catch{return true;}}),true);
 // The wrong sandboxed frame presents the correct visible nonce; wait until
 // its actual ready message reaches the parent, then prove no new transport.
 await page.evaluate(()=>{
  const real=document.querySelector('#frame-container iframe'),fake=document.createElement('iframe');
  fake.id='forged-owner-frame';fake.setAttribute('sandbox','allow-scripts');fake.src=real.src;
  window.__forgedOwnerSeen=false;
  addEventListener('message',e=>{if(e.source===fake.contentWindow&&e.data?.kind==='aurora-mount'&&e.data?.nonce===new URL(fake.src).hash.slice(1))window.__forgedOwnerSeen=true;});
  document.body.append(fake);
 });
 await page.waitForFunction(()=>window.__forgedOwnerSeen===true,null,{timeout:10000});
 await page.evaluate(()=>document.querySelector('#forged-owner-frame').remove());
 assert.equal((await events()).filter(e=>e.event==='target').length,2);
 await page.evaluate(()=>{document.querySelector('#script-consent').checked=true;document.querySelector('#authorize').click();});
 await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('WISP · Observatorio Lua aislado'),null,{timeout:45000});
 await until(attr('data-runtime'),'lua-only');
 const runtimes=await childEval('({lua:!!window.__AURORA_HOSTED_ENGINE__.luaRuntime,js:!!window.__AURORA_HOSTED_ENGINE__.scriptRuntime,canary:window.__AURORA_HOSTED_ENGINE__.localStorageArea.getItem("host-canary"),session:window.__AURORA_HOSTED_ENGINE__.sessionStorageArea.getItem("host-canary")})');
 assert.deepEqual(runtimes,{lua:true,js:false,canary:null,session:null});
 const boundary=await childEval('(()=>{let storage=false,dom=false;try{void window.localStorage}catch{storage=true}try{void parent.document}catch{dom=true}return {storage,dom}})()');
 assert.deepEqual(boundary,{storage:true,dom:true});
 await page.evaluate(()=>document.querySelector('#frame-container iframe').scrollIntoView({block:'center'}));
 async function click(id){
  const child=await childEval('(()=>{const e=window.__AURORA_HOSTED_ENGINE__,b=e.document.getElementById('+JSON.stringify(id)+')._primaryBox,c=document.querySelector("#surface").getBoundingClientRect();return {x:c.left+(b.x+b.width/2-e.rootScroll.x)*c.width/e.viewport.width,y:c.top+(b.y+b.height/2-e.rootScroll.y)*c.height/e.viewport.height}})()');
  const frame=await page.evaluate(()=>{const r=document.querySelector('#frame-container iframe').getBoundingClientRect();return{x:r.left+1,y:r.top+1};});
  const point={x:frame.x+child.x,y:frame.y+child.y};
  await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  await page.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
  await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
 }
 await click('target-jupiter');await until(attr('data-selected'),'jupiter');
 await click('expose');await until(attr('data-exposure'),'running');await until(attr('data-completed'),'1');
 assert.equal(await childEval(text('progress-count')),'1 / 3');
 assert.deepEqual(await page.evaluate(()=>({local:localStorage.getItem('__aurora_polyglot_storage_v1__:local:'+encodeURIComponent(location.origin)+':host-canary'),session:sessionStorage.getItem('__aurora_polyglot_storage_v1__:session:'+encodeURIComponent(location.origin)+':host-canary')})),{local:'parent-owned-secret',session:'parent-session-secret'});
 await page.screenshot({path:dir+'/observatory-genuine-wisp-same-origin.png'});
 const accepted=(await events()).filter(e=>e.event==='target');
 assert.equal(accepted.filter(e=>e.path.endsWith('/index.html')).length,2);
 assert.equal(accepted.filter(e=>e.path.endsWith('/observatorio.css')).length,2);
 // Third document is intentionally changed; fourth document matches but
 // third CSS is changed. Neither may mount or execute, even in static mode.
 for(const kind of ['HTML','CSS']){
  await start();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('SHA-256 no coincide')&&!document.querySelector('#frame-container iframe'),null,{timeout:45000});
  assert.equal(await page.evaluate(()=>document.querySelector('#authorize').disabled),true,kind+' mutation refused');
 }
 await start();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('respuesta exacta no admitida')&&!document.querySelector('#frame-container iframe'),null,{timeout:45000});
 const all=await events(),targets=all.filter(e=>e.event==='target');
 assert.equal(targets.filter(e=>e.path.endsWith('/index.html')).length,5);
 assert.equal(targets.filter(e=>e.path.endsWith('/observatorio.css')).length,3);
 assert.ok(targets.every(e=>e.method==='GET'&&e.host==='leonisaurov.github.io'&&e.cookie===null&&e.authorization===null));
 assert.ok(all.filter(e=>e.event==='wss-open').every(e=>e.origin===origin));
 assert.ok(!all.some(e=>e.event==='origin-refused'||e.path?.includes('redirected')||e.path?.includes('forged')));
 assert.equal((await readFile(directFile,'utf8').catch(()=> '')).trim(),'','direct fixture route never requested');
 const proof={canonicalOrigin:origin,localHTTPS:hostConnection.ip,acceptedDocuments:2,acceptedStyles:2,actualLuaOnly:runtimes.lua&&!runtimes.js,interaction:true,opaqueBoundary:boundary,forgedFrameIgnored:true,canaries:true,htmlTamperRejected:true,cssTamperRejectedBeforeMount:true,redirectRejected:true,zeroDirectFallback:true,targets:targets.map(e=>e.path)};
 await writeFile(dir+'/result.json',JSON.stringify(proof,null,2));console.log('OWNED_OBSERVATORY_WISP_OK '+JSON.stringify(proof));
}finally{await browser.close();}
