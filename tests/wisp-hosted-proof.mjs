import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import pw from './cdp.mjs';
const base=process.env.BASE_URL,relay=process.env.WISP_FIXTURE_RELAY,eventsFile=process.env.WISP_FIXTURE_EVENTS,dir='artifacts/wisp-hosted-proof';
const target='https://origin-aurora.example.net';
const events=async()=> (await readFile(eventsFile,'utf8').catch(()=> '')).split('\n').filter(Boolean).map(JSON.parse);
const before=(await events()).length;
await mkdir(dir,{recursive:true});
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1200,height:1100},deviceScaleFactor:1});
 const contexts=[];
 page.on('Runtime.executionContextCreated',({context})=>contexts.push({id:context.id,session:page.sessionId}));
 page.on('Target.attachedToTarget',({sessionId})=>{
  page.conn.on('Runtime.executionContextCreated',({context})=>contexts.push({id:context.id,session:sessionId}),sessionId);
  void page.conn.send('Runtime.enable',{},sessionId).catch(()=>{});
 });
 await page.send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true});
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!!document.querySelector('#wisp-hosted-link'),null,{timeout:30000});
 assert.equal(await page.evaluate(()=>document.querySelector('#wisp-hosted-link').href),base+'wisp-hosted.html');
 await page.goto(base+'wisp-hosted.html',{waitUntil:'domcontentloaded'});
 assert.equal(await page.evaluate(()=>document.querySelector('#authorize').disabled&&document.querySelector('#script-consent').checked===false),true);
 assert.equal((await events()).length,before,'no relay until explicit consent');
 await page.evaluate(origin=>{
  const key='__aurora_polyglot_storage_v1__:local:'+encodeURIComponent(origin)+':host-canary';
  localStorage.setItem(key,'parent-secret');localStorage.setItem('__aurora_polyglot_storage_v1__:local:'+encodeURIComponent(location.origin)+':host-canary','local-host-secret');sessionStorage.setItem('__aurora_polyglot_storage_v1__:session:'+encodeURIComponent(origin)+':host-canary','session-secret');
  const el=document.createElement('p');el.id='host-secret';el.textContent='parent DOM secret';document.body.append(el);
  window.postMessage({kind:'resource',id:1,url:origin+'/forged',destination:'image'},'*');
 },target);
 await new Promise(r=>setTimeout(r,100));assert.equal((await events()).length,before);
 async function load(path){
  await page.evaluate(({url,relay})=>{document.querySelector('#relay').value=relay;document.querySelector('#hosts').value='origin-aurora.example.net,secondary-aurora.example.net';document.querySelector('#transport-consent').checked=true;document.querySelector('#address').value=url;document.querySelector('#navigation').requestSubmit();},{url:target+path,relay});
  await page.waitForFunction(()=>document.querySelector('#status')?.textContent.startsWith('Modo estático:')&&!document.querySelector('#authorize').disabled,null,{timeout:45000});
 }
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
  throw Error('Opaque frame context unavailable');
 }
 const until=async(expression,expected)=>{for(let i=0;i<60;i++){try{if(await childEval(expression)===expected)return;}catch{}await new Promise(r=>setTimeout(r,80));}throw Error('Opaque condition not observed: '+expression);};
 const text=id=>'window.__AURORA_HOSTED_ENGINE__.document.getElementById('+JSON.stringify(id)+')?.textContent';
 async function authorize(){await page.evaluate(()=>{document.querySelector('#script-consent').checked=true;document.querySelector('#authorize').click();});}
 await page.evaluate(({base,relay})=>{document.querySelector('#relay').value=relay;document.querySelector('#hosts').value='origin-aurora.example.net';document.querySelector('#transport-consent').checked=true;document.querySelector('#address').value=base+'assets/app.js';document.querySelector('#navigation').requestSubmit();},{base,relay});
 await page.waitForFunction(()=>document.querySelector('#status')?.textContent.includes('origen anfitrión')&&!document.querySelector('#frame-container iframe'),null,{timeout:10000});
 assert.equal((await events()).length,before,'arbitrary same-origin host target refused');
 await page.evaluate(()=>document.querySelector('#load-local').click());
 await page.waitForFunction(()=>document.querySelector('#status')?.textContent.startsWith('LOCAL · vista estática')&&!document.querySelector('#authorize').disabled,null,{timeout:45000});
 await until('window.__AURORA_HOSTED_ENGINE__.document.getElementById("observatory")?.getAttribute("data-runtime")','static');
 await authorize();
 await page.waitForFunction(()=>document.querySelector('#status')?.textContent.startsWith('LOCAL · Lua aislado'),null,{timeout:45000});
 await until('window.__AURORA_HOSTED_ENGINE__.document.getElementById("observatory")?.getAttribute("data-runtime")','lua-only');
 assert.deepEqual(await childEval('({lua:!!window.__AURORA_HOSTED_ENGINE__.luaRuntime,js:!!window.__AURORA_HOSTED_ENGINE__.scriptRuntime,canary:window.__AURORA_HOSTED_ENGINE__.localStorageArea.getItem("host-canary")})'),{lua:true,js:false,canary:null});
 assert.equal((await events()).length,before,'known local Pages proof sends zero WISP requests');
 assert.equal(await page.evaluate(()=>localStorage.getItem('__aurora_polyglot_storage_v1__:local:'+encodeURIComponent(location.origin)+':host-canary')),'local-host-secret');
 await page.screenshot({path:dir+'/hosted-local-observatory.png'});
 await load('/hosted-lab');await until(text('marker'),'static');
 assert.ok(!(await events()).slice(before).some(e=>e.path==='/lab-code.js'));
 assert.equal(await page.evaluate(()=>{try{void document.querySelector('iframe').contentWindow.document;return false;}catch{return true;}}),true);
 await page.evaluate(()=>{const frame=document.createElement('iframe');frame.id='forger';frame.setAttribute('sandbox','allow-scripts');frame.src=document.querySelector('#frame-container iframe').src;document.body.append(frame);});
 await new Promise(r=>setTimeout(r,300));await page.evaluate(()=>document.querySelector('#forger').remove());
 assert.equal((await events()).slice(before).filter(e=>e.path==='/hosted-lab').length,1);
 await authorize();
 await page.waitForFunction(()=>document.querySelector('#status')?.textContent.startsWith('EXPERIMENTAL'),null,{timeout:45000});
 await until(text('marker'),'QuickJS real');await until(text('timer'),'timer fired');await until(text('blocked'),'guest network denied');
 assert.equal(await childEval(text('external')),'same origin script');const guestBoundary=JSON.parse(await childEval(text('boundary')));console.log('GUEST_BOUNDARY',JSON.stringify(guestBoundary));assert.deepEqual(guestBoundary,{localEmpty:true,sessionEmpty:true,parentVirtual:true,hostDomAbsent:true,parentDomAbsent:true});
 const runtimes=await childEval('({js:!!window.__AURORA_HOSTED_ENGINE__.scriptRuntime,lua:!!window.__AURORA_HOSTED_ENGINE__.luaRuntime,luaLog:window.__AURORA_HOSTED_ENGINE__.consoleEntries.some(e=>String(e.parts).includes("HOSTED_LUA_REAL"))})');
 assert.deepEqual(runtimes,{js:true,lua:true,luaLog:true});
 const hostBoundary=await childEval('(()=>{let storage=false,dom=false;try{void window.localStorage}catch{storage=true}try{void parent.document}catch{dom=true}return {storage,dom}})()');
 assert.deepEqual(hostBoundary,{storage:true,dom:true});
 const cssBoundary=await childEval('new Promise(resolve=>{let seen=false;addEventListener("securitypolicyviolation",e=>{if(e.violatedDirective==="connect-src"){seen=true;resolve(true)}},{once:true});fetch("https://origin-aurora.example.net/hosted-direct").catch(()=>{});setTimeout(()=>resolve(seen),1500)})');
 assert.equal(cssBoundary,true,'opaque host direct network denied by CSP');
 assert.deepEqual(await page.evaluate(origin=>({local:localStorage.getItem('__aurora_polyglot_storage_v1__:local:'+encodeURIComponent(origin)+':host-canary'),session:sessionStorage.getItem('__aurora_polyglot_storage_v1__:session:'+encodeURIComponent(origin)+':host-canary')}),target),{local:'parent-secret',session:'session-secret'});
 await childEval(`(()=>{window.__opaqueClickEvents=[];for(const kind of ['pointerdown','pointerup','mousedown','mouseup','click'])document.addEventListener(kind,e=>{const engine=window.__AURORA_HOSTED_ENGINE__,c=document.querySelector('#surface'),r=c.getBoundingClientRect(),x=(e.clientX-r.left)*c.width/r.width/engine.dpr,y=(e.clientY-r.top)*c.height/r.height/engine.dpr,hit=engine.input.hit({clientX:x,clientY:y,docX:x+engine.rootScroll.x,docY:y+engine.rootScroll.y});window.__opaqueClickEvents.push({kind,trusted:e.isTrusted,target:e.target?.id,clientX:e.clientX,clientY:e.clientY,engineHit:hit?.element?.id||hit?.element?.getAttribute?.('id')||hit?.element?.tagName});},true);return true})()`);
 await page.evaluate(()=>{window.__opaqueClickEvents=[];for(const kind of ['pointerdown','pointerup','mousedown','mouseup','click'])document.addEventListener(kind,e=>window.__opaqueClickEvents.push({kind,trusted:e.isTrusted,target:e.target?.id||e.target?.tagName,x:e.clientX,y:e.clientY}),true);});
 await page.evaluate(()=>document.querySelector('#frame-container iframe').scrollIntoView({block:'center'}));
 async function click(id){
  const p=await childEval('(()=>{const e=window.__AURORA_HOSTED_ENGINE__,b=e.document.getElementById('+JSON.stringify(id)+')._primaryBox,c=document.querySelector("#surface").getBoundingClientRect();return {x:c.left+b.x+b.width/2-e.rootScroll.x,y:c.top+b.y+b.height/2-e.rootScroll.y}})()');
  const frame=await page.evaluate(()=>{const r=document.querySelector('#frame-container iframe').getBoundingClientRect();return {x:r.left+1,y:r.top+1};});
  const point={x:p.x+frame.x,y:p.y+frame.y};
  const top=await page.evaluate(point=>{const f=document.querySelector('#frame-container iframe'),r=f.getBoundingClientRect();return {rect:r.toJSON(),clientLeft:f.clientLeft,clientTop:f.clientTop,elementAtPoint:document.elementFromPoint(point.x,point.y)?.tagName,scrollY:scrollY,innerWidth,innerHeight};},point);
  console.log('OPAQUE_CLICK_BEFORE',JSON.stringify({id,p,frame,point,top}));
  await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});await page.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
 }
 await click('go');try{await until(text('event'),'event fired');}catch(e){await page.screenshot({path:dir+'/click-failed.png'});throw e;}finally{console.log('OPAQUE_CLICK_AFTER',JSON.stringify({child:await childEval('window.__opaqueClickEvents').catch(e=>String(e)),parent:await page.evaluate(()=>window.__opaqueClickEvents),marker:await childEval(text('event')).catch(e=>String(e)),geometry:await childEval('(()=>{const e=window.__AURORA_HOSTED_ENGINE__,b=e.document.getElementById("go")._primaryBox,c=document.querySelector("#surface"),r=c.getBoundingClientRect();return {box:{x:b.x,y:b.y,width:b.width,height:b.height},rect:r.toJSON(),canvasW:c.width,canvasH:c.height,dpr:e.dpr,scroll:e.rootScroll,element:document.elementFromPoint(r.left+b.x+b.width/2-e.rootScroll.x,r.top+b.y+b.height/2-e.rootScroll.y)?.id}})()').catch(e=>String(e))}));}await page.screenshot({path:dir+'/hosted-opaque-runtime.png'});
 await click('next');
 await page.waitForFunction(()=>document.querySelector('#status')?.textContent.includes('Permiso revocado')&&!document.querySelector('#frame-container iframe'),null,{timeout:10000});
 assert.equal(await page.evaluate(()=>document.querySelector('#script-consent').checked),false);
 assert.ok(!(await events()).slice(before).some(e=>e.path==='/lab-next'));
 await load('/hosted-switch');await authorize();
 await page.waitForFunction(()=>document.querySelector('#status')?.textContent.includes('redirección rechazada')&&!document.querySelector('#frame-container iframe'),null,{timeout:45000});
 const results=(await events()).slice(before);
 assert.ok(results.filter(e=>e.event==='wss-open').every(e=>e.origin===new URL(base).origin));
 assert.ok(!results.some(e=>e.event==='origin-refused'||['/forged','/lab-cross.js','/hosted-direct','/lab-next'].includes(e.path)));
 assert.ok(results.filter(e=>e.event==='target').every(e=>e.cookie===null&&e.authorization===null));
 const proof={localObservatoryLuaOnly:true,localObservatoryZeroWisp:true,runtimes,guestBoundary,hostBoundary,directCspDenied:true,forgedFrameIgnored:true,eventsAndTimer:true,navigationRevoked:true,redirectRejected:true,relayOrigin:new URL(base).origin,targets:results.filter(e=>e.event==='target').map(e=>e.path)};
 await writeFile(dir+'/result.json',JSON.stringify(proof,null,2));console.log('WISP_HOSTED_OPAQUE_OK '+JSON.stringify(proof));
}finally{await browser.close();}
