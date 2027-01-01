import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import pw from './cdp.mjs';
const before=process.env.JS_GENERATION_BASELINE==='1',base=process.env.BASE_URL||'http://127.0.0.1:3000';
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:960,height:700}});
 await page.goto(base+'/',{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:60000});
 const observed=await page.evaluate(async()=>{
  const create=options=>new window.__ENGINE__.constructor({canvas:document.createElement('canvas'),viewport:{width:320,height:240},...options});
  const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
  const response=(url,body)=>({status:200,statusText:'OK',headers:{},body,url});
  const tick=async()=>{await Promise.resolve();await Promise.resolve();};
  const complete=async e=>{for(let i=0;i<100&&e.document?.readyState!=='complete';i++)await new Promise(r=>setTimeout(r,10));if(e.document?.readyState!=='complete')throw Error('Replacement document did not complete');};
  const fixture=(label)=>'<html><head><style>body { color: #00aa00; }</style></head><body><p id="owner">'+label+'</p><script>globalThis.ownerCount=(globalThis.ownerCount||0)+1;document.addEventListener("DOMContentLoaded",()=>globalThis.dcl=(globalThis.dcl||0)+1);window.addEventListener("load",()=>globalThis.loads=(globalThis.loads||0)+1)</script></body></html>';
  const state=e=>({url:e.currentUrl,generation:e.documentGeneration,navGeneration:e.navigationGeneration??null,owner:e.document?.getElementById('owner')?.textContent??null,body:e.document?.body?.textContent??null,sheets:e.styleSheets.map(s=>s.url),ready:e.ready,readyState:e.document?.readyState,ownerCount:e.scriptRuntime?.evalScript('globalThis.ownerCount||0')??0,dcl:e.scriptRuntime?.evalScript('globalThis.dcl||0')??0,loads:e.scriptRuntime?.evalScript('globalThis.loads||0')??0,stale:e.scriptRuntime?.evalScript('globalThis.staleExecuted===true')??false,staleConsole:e.consoleEntries.some(x=>JSON.stringify(x.parts).includes('old-guest-stale'))});
  const scenarios={};
  for(const kind of ['script','stylesheet','navigation']){
   const started=deferred(),late=deferred(),calls=[];
   const engine=create({networkBackend:{async request(req){calls.push({destination:req.destination,url:req.url,signal:!!req.signal});if(req.url.includes('held-'+kind)){started.resolve();return late.promise;}return response(req.url,'');}}});
   const oldUrl='https://isolation.invalid/a/',newUrl='https://isolation.invalid/b/';
   const old=kind==='navigation'?engine.loadUrl(oldUrl+'held-navigation'):engine.loadDocument(kind==='script'?'<html><body><script src="held-script.js"></script></body></html>':'<html><head><link rel="stylesheet" href="held-stylesheet.css"></head><body><p>A</p></body></html>',oldUrl);
   await started.promise;const oldDocument=engine.document,oldRuntime=engine.scriptRuntime;
   await engine.loadDocument(fixture('B-'+kind),newUrl);await complete(engine);
   const replacement=engine.document,replacementRuntime=engine.scriptRuntime,before=state(engine);
   let readyEvents=0,resourceEvents=0;engine.on('ready',()=>readyEvents++);engine.on('resources-loaded',()=>resourceEvents++);
   const payload=kind==='script'?'globalThis.staleExecuted=true; document.body.textContent="STALE"; console.log("old-guest-stale")':kind==='stylesheet'?'body {color: red} #owner {display:none}':fixture('STALE-navigation');
   late.resolve(response(oldUrl+'held-'+kind+(kind==='script'?'.js':kind==='stylesheet'?'.css':''),payload));
   await old;await tick();
   const after=state(engine);scenarios[kind]={before,after,ownerIdentity:engine.document===replacement,runtimeIdentity:engine.scriptRuntime===replacementRuntime,oldDocumentReplaced:oldDocument!==engine.document,oldRuntimeDisposed:oldRuntime?oldRuntime.ctx===null:null,readyEvents,resourceEvents,calls};engine.destroy();
  }
  // Late image completion must not dispatch load or resource notifications on B.
  const image=create(),held=deferred();const realImages=image.resources.loadDocumentImages.bind(image.resources);
  image.resources.loadDocumentImages=(doc,url)=>url.endsWith('/image-a')?held.promise:realImages(doc,url);
  await image.loadDocument(fixture('A-image'),'https://isolation.invalid/image-a');
  await image.loadDocument(fixture('B-image'),'https://isolation.invalid/image-b');await complete(image);
  const imageBefore=state(image);let notifications=0;image.on('resources-loaded',()=>notifications++);held.resolve();await tick();
  scenarios.image={before:imageBefore,after:state(image),notifications};image.destroy();
  // Runtime initialization out of order: old factory gets disposed and cannot
  // execute the old script against the replacement runtime or claim sinks.
  const startA=deferred(),startB=deferred(),gateA=deferred(),gateB=deferred(),evaluated=[];
  let count=0;const gated=create({scriptRuntimeFactory:()=>{if(++count===1){startA.resolve();return gateA.promise;}startB.resolve();return gateB.promise;}});
  const make=label=>({label,disposed:false,consoleSink:null,onError:null,evalScript(code){evaluated.push({label,code});},evalModule(){},fireWindowEvent(){},dispose(){this.disposed=true;}});
  const a=gated.loadDocument('<html><body><script>OLD_INIT_SCRIPT</script></body></html>','https://isolation.invalid/init-a');await startA.promise;
  const b=gated.loadDocument('<html><body><script>NEW_INIT_SCRIPT</script></body></html>','https://isolation.invalid/init-b');await startB.promise;
  const ra=make('A'),rb=make('B');gateB.resolve(rb);await b;gateA.resolve(ra);await a;
  scenarios.init={oldDisposed:ra.disposed,newLive:!rb.disposed,runtimeOwner:gated.scriptRuntime===rb,evaluated,url:gated.currentUrl};gated.destroy();
  // Preserve explicit manual DevTools JS on script-disabled documents without
  // automatically executing the page script.
  const manual=create({pageScripting:{javascript:false,lua:false}});
  await manual.loadDocument('<html><body><p id="owner">manual</p><script>globalThis.forbiddenAuto=true</script></body></html>','https://isolation.invalid/manual');
  const noRuntime=manual.scriptRuntime===null;await manual.evaluateConsole('javascript','globalThis.manualValue=42',true);
  scenarios.manual={noRuntime,manualValue:manual.scriptRuntime?.evalScript('globalThis.manualValue'),autoRan:manual.scriptRuntime?.evalScript('globalThis.forbiddenAuto===true')};manual.destroy();
  return scenarios;
 });
 mkdirSync('artifacts/js-web-generation',{recursive:true});writeFileSync('artifacts/js-web-generation/'+(before?'before':'after')+'.json',JSON.stringify(observed,null,2));
 console.log('JS_WEB_GENERATION_OBSERVED '+JSON.stringify({before,observed}));
 assert.ok(observed.script.before.owner==='B-script'&&observed.stylesheet.before.owner==='B-stylesheet'&&observed.navigation.before.owner==='B-navigation');
 assert.ok(observed.script.calls.some(r=>r.destination==='script'&&!r.signal));assert.ok(observed.stylesheet.calls.some(r=>r.destination==='stylesheet'&&!r.signal));assert.ok(observed.navigation.calls.some(r=>r.destination==='document'&&!r.signal));
 assert.equal(observed.manual.noRuntime,true);assert.equal(observed.manual.manualValue,42);assert.equal(observed.manual.autoRan,false);
 if(before){
  assert.equal(observed.script.after.stale,true,'baseline old script must execute in replacement guest');
  assert.ok(observed.stylesheet.after.sheets.some(url=>url?.includes('held-stylesheet')),'baseline old stylesheet must be appended');
  assert.ok(observed.navigation.after.url.includes('held-navigation'),'baseline old navigation must replace newer direct document');
 }else{
  for(const k of ['script','stylesheet','navigation']){const x=observed[k];assert.ok(x.ownerIdentity&&x.runtimeIdentity,k+' exact replacement ownership');assert.equal(x.after.generation,x.before.generation,k+' generation');assert.equal(x.after.owner,'B-'+k);assert.equal(x.after.ownerCount,1);assert.equal(x.after.stale,false);assert.equal(x.after.staleConsole,false);assert.deepEqual(x.after.sheets,x.before.sheets,k+' sheet ownership');assert.equal(x.after.dcl,x.before.dcl);assert.equal(x.after.loads,x.before.loads);assert.equal(x.readyEvents,0);assert.equal(x.resourceEvents,0);}
  assert.equal(observed.script.oldRuntimeDisposed,true);assert.equal(observed.image.notifications,0);assert.equal(observed.image.after.loads,observed.image.before.loads);
  assert.ok(observed.init.oldDisposed&&observed.init.newLive&&observed.init.runtimeOwner);assert.deepEqual(observed.init.evaluated,[{label:'B',code:'NEW_INIT_SCRIPT'}]);assert.equal(observed.init.url,'https://isolation.invalid/init-b');
 }
 console.log('JS_WEB_GENERATION_'+(before?'BASELINE_REPRODUCED':'ISOLATION_OK'));
}finally{await browser.close();}
