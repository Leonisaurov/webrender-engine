import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {createHash} from 'node:crypto';import pw from './cdp.mjs';
const out='artifacts/converter-lifecycle';await mkdir(out,{recursive:true});
const root=await mkdtemp(join(tmpdir(),'aurora-converter-lifecycle-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
// This test-only module imports the actual production converter worker and adds
// explicit 1200 ms CPU stress BEFORE conversion to make host responsiveness and
// real termination observable. No fake conversion response or production hook.
await writeFile('dist/assets/converter-lifecycle-stress-worker.js', "import './pages-converter-worker.js'; const original=self.onmessage; self.onmessage=e=>{if(e.data?.type==='convert'){const end=performance.now()+1200;while(performance.now()<end){} }original(e);};\n");
const server=spawn('python3',['-m','http.server','18427','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const base='http://127.0.0.1:18427/webrender-engine/',hash=s=>createHash('sha256').update(s).digest('hex');
let browser,page;const evidence={cases:[]};
const inject=`(()=>{
 const NativeWorker=window.Worker;window.__trace=[];window.__stress=false;window.__replyDelay=0;window.__frames=0;window.__late=0;
 const frame=()=>{window.__frames++;requestAnimationFrame(frame);};requestAnimationFrame(frame);
 let sequence=0;
 class Probe extends NativeWorker{
  constructor(url,opts){
   const converter=String(url).includes('pages-converter-worker.js');
   const actual=converter&&window.__stress?new URL('converter-lifecycle-stress-worker.js',url):url;
   super(actual,opts);this.converter=converter;this.id=++sequence;
   if(converter){__trace.push({kind:'create',id:this.id,stress:window.__stress});this.addEventListener('message',e=>{__trace.push({kind:'reply',id:this.id,type:e.data.type,requestId:e.data.requestId,ok:e.data.ok,code:e.data.code,message:e.data.message});});}
  }
  set onmessage(handler){
   if(!handler){super.onmessage=null;return;}
   super.onmessage=e=>{
    if(this.converter&&window.__replyDelay&&e.data?.type==='result'){
     const delay=window.__replyDelay;setTimeout(()=>{__late++;handler(e);},delay);
    }else handler(e);
   };
  }
  get onmessage(){return super.onmessage;}
  postMessage(data,...rest){if(this.converter)__trace.push({kind:'post',id:this.id,type:data.type,requestId:data.requestId});return super.postMessage(data,...rest);}
  terminate(){if(this.converter)__trace.push({kind:'terminate',id:this.id});return super.terminate();}
 }
 window.Worker=Probe;
})();`;
const wait=(fn,arg=null,ms=30000)=>page.waitForFunction(fn,arg,{timeout:ms});
const click=id=>page.evaluate(id=>document.getElementById(id).click(),id);
const choose=(id,v)=>page.evaluate(({id,v})=>{const el=document.getElementById(id);el.value=v;el.dispatchEvent(new Event('change',{bubbles:true}));},{id,v});
const ready=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&!/Convirtiendo|Preparando|Ejecutando/.test(document.getElementById('play-state').textContent));
const state=()=>page.evaluate(()=>{const q=id=>document.getElementById(id),raw=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')||'{"drafts":[]}');return{status:q('play-state').textContent,language:q('play-script-language').value,selection:q('play-example').value,lua:q('play-lua').value,javascript:q('play-javascript').value,drafts:raw.drafts.length,active:raw.active,busy:q('play-convert').dataset.converting,aria:q('play-convert').getAttribute('aria-busy'),disabled:q('play-convert').disabled,cancel:q('play-convert-cancel').hidden,frames:__frames,trace:__trace.slice(),late:__late,tab:document.querySelector('.play-tabs [aria-selected="true"]')?.dataset.language};});
const load=async id=>{await choose('play-example',id);await click('play-load-example');await ready();};
const postCount=s=>s.trace.filter(x=>x.kind==='post'&&x.type==='convert').length;
const createCount=s=>s.trace.filter(x=>x.kind==='create').length;
const terminateCount=s=>s.trace.filter(x=>x.kind==='terminate').length;
const start=async()=>{const before=await state();await click('play-convert');await wait(n=>__trace.filter(x=>x.kind==='post'&&x.type==='convert').length>n,postCount(before));return before;};
const actualResult=s=>s.trace.filter(x=>x.kind==='reply'&&x.type==='result').at(-1);
const record=(name,before,after,extra={})=>{evidence.cases.push({name,before:{selection:before.selection,language:before.language,drafts:before.drafts,posts:postCount(before),creates:createCount(before)},after:{selection:after.selection,language:after.language,drafts:after.drafts,status:after.status,posts:postCount(after),creates:createCount(after),terminates:terminateCount(after),late:after.late},...extra});};
try{
 for(let i=0;i<80;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();page=await browser.newPage({viewport:{width:1280,height:900}});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:inject});await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});await ready();
 await load('clavopolis');await choose('play-convert-strategy','fidelity');
 await page.evaluate(()=>window.__stress=true);
 let before=await start();let busy=await state();assert.equal(busy.busy,'true');assert.equal(busy.aria,'true');assert.equal(busy.disabled,true);assert.equal(busy.cancel,false);
 const animation=await page.evaluate(()=>getComputedStyle(document.getElementById('play-convert')).animationName);assert.notEqual(animation,'none');
 await page.screenshot({path:join(out,'busy.png')});
 await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 assert.equal(await page.evaluate(()=>getComputedStyle(document.getElementById('play-convert')).animationName),'none');
 await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
 // Actual UI tab interaction and animation frames while worker is CPU busy.
 const framesBefore=await page.evaluate(()=>__frames);await click('play-tab-css');assert.equal((await state()).tab,'css');
 await page.evaluate(()=>document.getElementById('play-convert').dispatchEvent(new MouseEvent('click',{bubbles:true})));
 await wait(n=>__frames>=n+3,framesBefore,1000);
 const interactive=await state();assert.equal(interactive.busy,'true');assert.equal(postCount(interactive),postCount(before)+1);
 await ready();let after=await state();const firstResult=actualResult(after);assert.equal(firstResult.ok,true);assert.equal(after.javascript,firstResult.code);assert.equal(after.drafts,before.drafts+1);assert.equal(after.aria,'false');assert.equal(after.cancel,true);record('busy-real-worker-stress',before,after,{framesWhileBusy:interactive.frames-framesBefore,hash:hash(after.javascript)});
 // Same original source, same worker, exact result and no duplicate draft.
 await load('clavopolis');before=await start();await ready();after=await state();assert.equal(createCount(after),createCount(before));assert.equal(after.javascript,firstResult.code);assert.equal(after.drafts,before.drafts);record('repeat-reuse-no-duplicate',before,after);
 // Cancellation really terminates a worker while its CPU stress is ongoing.
 await load('clavopolis');before=await start();await click('play-convert-cancel');await ready();after=await state();assert.equal(after.language,before.language);assert.equal(after.lua,before.lua);assert.equal(after.drafts,before.drafts);assert.equal(terminateCount(after),terminateCount(before)+1);assert.match(after.status,/cancelada/i);await new Promise(r=>setTimeout(r,1400));assert.equal((await state()).drafts,before.drafts);record('cancel-real-worker',before,after);
 // A real result is delivered late by the observation wrapper after editing;
 // the retired worker callback must never mutate the new project/drafts.
 await page.evaluate(()=>{window.__stress=false;window.__replyDelay=550;});before=await start();
 await wait(n=>__trace.filter(x=>x.kind==='reply'&&x.type==='result').length>n,before.trace.filter(x=>x.kind==='reply'&&x.type==='result').length);
 await page.evaluate(()=>{const f=document.getElementById('play-lua');f.value+='\n-- edición posterior';f.dispatchEvent(new Event('input',{bubbles:true}));});
 await ready();after=await state();assert.equal(after.language,'lua');assert.match(after.lua,/edición posterior/);assert.ok(after.drafts===before.drafts||after.drafts===before.drafts+1);assert.match(after.status,/cancelada/i);
 const edited=after;await wait(n=>__late>n,before.late,4000);after=await state();assert.equal(after.selection,edited.selection);assert.equal(after.lua,edited.lua);assert.equal(after.drafts,edited.drafts);record('late-result-after-edit',before,after);
 // Navigation to a different loaded project cancels the current conversion.
 await page.evaluate(()=>{window.__replyDelay=0;window.__stress=true;});await load('clavopolis');before=await start();await choose('play-example','runes');await click('play-load-example');await ready();after=await state();assert.equal(after.selection,'runes');assert.equal(after.language,'lua');await new Promise(r=>setTimeout(r,1400));assert.equal((await state()).selection,'runes');record('navigate-cancel',before,after);
 // Actual converter refusal: no partial output/draft or source overwrite.
 await page.evaluate(()=>{window.__stress=false;const f=document.getElementById('play-lua');f.value='local = invalid syntax';f.dispatchEvent(new Event('input',{bubbles:true}));});before=await start();await ready();after=await state();const refused=actualResult(after);assert.equal(refused.ok,false);assert.equal(after.status,refused.message);assert.equal(after.lua,before.lua);assert.equal(after.selection,before.selection);assert.equal(after.drafts,before.drafts);assert.equal(after.aria,'false');record('actual-error-original-intact',before,after);
 // Actual long original source (not synthetic busy-loop) stays in worker;
 // test only asserts semantic/result integrity, not a fabricated speedup.
 await load('runes');await choose('play-convert-strategy','readable');await page.evaluate(()=>{const f=document.getElementById('play-lua');f.value='local n = 0\n'+'n = n + 1\n'.repeat(2500)+'print(n)';f.dispatchEvent(new Event('input',{bubbles:true}));});before=await start();await ready();after=await state();const long=actualResult(after);if(long.ok){assert.equal(after.javascript,long.code);}else{assert.equal(after.lua,before.lua);assert.equal(after.drafts,before.drafts);}record('large-actual-source',before,after,{sourceLength:before.lua.length,resultOk:long.ok});
 // A real same-origin second tab changes the workspace while the first is
 // awaiting conversion. The first must cancel, never overwrite the new state.
 await load('clavopolis');await choose('play-convert-strategy','fidelity');
 await page.evaluate(()=>window.__replyDelay=1200);
 const other=await browser.newPage({viewport:{width:640,height:480}});await other.goto(base+'target-sites/search-compatibility.html',{waitUntil:'domcontentloaded'});
 before=await start();await other.evaluate(()=>{const key='aurora-playground-workspace-v2';const value=JSON.parse(localStorage.getItem(key));value.externalTest=true;localStorage.setItem(key,JSON.stringify(value));});
 await ready();after=await state();assert.equal(after.language,before.language);assert.equal(after.lua,before.lua);assert.equal(after.drafts,before.drafts);assert.match(after.status,/cancelada/i);
 assert.equal(await other.evaluate(()=>JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')).externalTest),true);
 await other.close();record('actual-cross-tab-workspace-conflict',before,after);
 console.log('CONVERTER_WORKER_LIFECYCLE_OK');
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});await rm('dist/assets/converter-lifecycle-stress-worker.js',{force:true});await writeFile(join(out,'report.json'),JSON.stringify(evidence,null,2)+'\n');}
