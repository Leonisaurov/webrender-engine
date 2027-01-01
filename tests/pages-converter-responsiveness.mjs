import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';import pw from './cdp.mjs';
const out=process.env.CONVERTER_PROFILE_OUT??'artifacts/converter-responsiveness';
const phase=process.env.CONVERTER_PROFILE_PHASE??'baseline';
await mkdir(out,{recursive:true});
const root=await mkdtemp(join(tmpdir(),'aurora-converter-profile-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
await writeFile('dist/assets/converter-profile-probe-worker.js',"import './pages-converter-worker.js'; self.postMessage({probeReady:true});\n");
const server=spawn('python3',['-m','http.server','18426','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const base='http://127.0.0.1:18426/webrender-engine/';
const hash=s=>typeof s==='string'?createHash('sha256').update(s).digest('hex'):null;
let browser,page;
const report={phase,cases:[],direct:[],interactions:[]};
const inject=`(()=>{
 const NativeWorker=window.Worker;
 const records=[];let active=null,serial=0,last=performance.now();
 const observer=new PerformanceObserver(list=>{for(const e of list.getEntries())if(active)active.longTasks.push({start:e.startTime,duration:e.duration});});
 try{observer.observe({entryTypes:['longtask']});}catch{}
 const tick=t=>{if(active)active.frames.push({time:t,gap:t-last});last=t;requestAnimationFrame(tick);};requestAnimationFrame(tick);
 class ProbeWorker extends NativeWorker{
  constructor(url,options){super(url,options);this.__converter=String(url).includes('pages-converter-worker.js');if(!this.__converter)return;
   this.__id=++serial;if(active)active.worker.push({kind:'create',id:this.__id,time:performance.now()});
   this.addEventListener('message',event=>{const x=event.data??{};if(active)active.worker.push({kind:'reply',id:this.__id,time:performance.now(),type:x.type??null,requestId:x.requestId??null,ok:x.ok,code:x.code,message:x.message,computeMs:x.computeMs});});
  }
  postMessage(data,...rest){if(this.__converter&&active)active.worker.push({kind:'post',id:this.__id,time:performance.now(),type:data?.type??null,requestId:data?.requestId??null});return super.postMessage(data,...rest);}
  terminate(){if(this.__converter&&active)active.worker.push({kind:'terminate',id:this.__id,time:performance.now()});return super.terminate();}
 }
 window.Worker=ProbeWorker;
 window.__converterProfile={
  start(label){active={label,start:performance.now(),worker:[],frames:[],longTasks:[],preview:[]};return active.start;},
  async stop(){await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));if(!active)return null;const r=active;active=null;r.end=performance.now();records.push(r);return r;},
  wrapPreview(){const original=window.__auroraRunPlayground;if(typeof original!=='function'||original.__profileWrapped)return;
   const wrapped=async function(...args){const row={start:performance.now(),mode:args[1]};const record=active;if(record)record.preview.push(row);try{return await original.apply(this,args);}finally{row.end=performance.now();}};wrapped.__profileWrapped=true;window.__auroraRunPlayground=wrapped;},
  nativeWorkers:()=>serial,
  get active(){return active;}
 };
})();`;
const wait=(fn,arg=null,ms=30000)=>page.waitForFunction(fn,arg,{timeout:ms});
const click=id=>page.evaluate(id=>document.getElementById(id).click(),id);
const choose=(id,value)=>page.evaluate(({id,value})=>{const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});
const ready=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&!/Convirtiendo|Preparando|Ejecutando/.test(document.getElementById('play-state').textContent));
const state=()=>page.evaluate(()=>({status:document.getElementById('play-state').textContent,selection:document.getElementById('play-example').value,language:document.getElementById('play-script-language').value,lua:document.getElementById('play-lua').value,javascript:document.getElementById('play-javascript').value,mode:document.getElementById('play-convert-strategy').value,drafts:JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')||'{"drafts":[]}').drafts.length,ready:window.__ENGINE__?.ready,previewReused:document.getElementById('play-state').dataset.previewReused,previewReuseReason:document.getElementById('play-state').dataset.previewReuseReason,scripting:window.__ENGINE__?.pageScripting}));
const go=async url=>{await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});await ready();await page.evaluate(()=>window.__converterProfile.wrapPreview());};
const load=async id=>{await choose('play-example',id);await click('play-load-example');await ready();};
function summarize(raw){
 const w=raw.worker,reply=w.find(x=>x.kind==='reply'&&typeof x.ok==='boolean'),post=w.find(x=>x.kind==='post'&&x.type!=='init');
 const starts=w.filter(x=>x.kind==='create').map(x=>x.id),gaps=raw.frames.map(f=>f.gap);
 const initReady=w.find(x=>x.kind==='reply'&&x.type==='ready'),created=w.find(x=>x.kind==='create');
 const times={total:raw.end-raw.start,workerInit:created&&initReady?initReady.time-created.time:null,prePost:post?post.time-raw.start:null,workerRoundTrip:reply&&post?reply.time-post.time:null,workerCompute:reply?.computeMs??null,afterReply:reply?raw.end-reply.time:null,preview:raw.preview.map(x=>({mode:x.mode,duration:x.end-x.start})),maxFrameGap:Math.max(0,...gaps),frames:raw.frames.length,longTasks:raw.longTasks.map(x=>({start:x.start-raw.start,duration:x.duration}))};
 return {times,workerIds:starts,workerEvents:w.map(({code,...x})=>({...x,codeLength:code?.length??null,codeHash:hash(code)})),result:reply?{ok:reply.ok,message:reply.message,hash:hash(reply.code),length:reply.code?.length??0}:null};
}
const profile=async(name,mode)=>{
 await choose('play-convert-strategy',mode);const before=await state();
 await page.evaluate(label=>{window.__converterProfile.start(label);document.getElementById('play-convert').click();},name);
 await ready();
 const raw=await page.evaluate(()=>window.__converterProfile.stop());const after=await state(),summary=summarize(raw);
 assert.ok(summary.result,'conversion did not enter real worker: '+name);
 if(summary.result.ok){assert.equal(after.language,before.language==='lua'?'javascript':'lua');assert.equal(hash(after[after.language]),summary.result.hash);assert.equal(after.scripting.javascript,false);assert.equal(after.scripting.lua,false);}
 else{assert.equal(after.language,before.language);assert.equal(after[before.language],before[before.language]);assert.equal(after.drafts,before.drafts);}
 const row={name,mode,direction:before.language+'→'+(before.language==='lua'?'javascript':'lua'),sourceLength:before[before.language].length,sourceHash:hash(before[before.language]),beforeDrafts:before.drafts,afterDrafts:after.drafts,status:after.status,previewReused:after.previewReused,previewReuseReason:after.previewReuseReason,...summary};
 report.cases.push(row);console.log('PROFILE',JSON.stringify({...row,workerEvents:row.workerEvents.map(({message,...x})=>x)}));return {before,after,result:summary.result};
};
const direct=async(name,source,from,mode)=>{
 const data=await page.evaluate(async({source,from,mode})=>{
  const start=performance.now(),w=new Worker(new URL('assets/converter-profile-probe-worker.js',location.href),{type:'module'});
  try{
   const ready=await new Promise((resolve,reject)=>{w.onmessage=e=>{if(e.data.probeReady)resolve(performance.now()-start);};w.onerror=reject;});
   const runs=[];
   for(let i=0;i<3;i++){const before=performance.now();const response=await new Promise((resolve,reject)=>{w.onmessage=e=>resolve(e.data);w.onerror=reject;w.postMessage({source,from,strategy:mode});});runs.push({duration:performance.now()-before,ok:response.ok,code:response.code,message:response.message});}
   return {initMs:ready,runs};
  }finally{w.terminate();}
 },{source,from,mode});
 const rows=data.runs.map(({code,...r})=>({...r,hash:hash(code),length:code?.length??0}));
 assert.ok(rows.every(r=>r.ok===rows[0].ok&&r.hash===rows[0].hash&&r.message===rows[0].message),'warm output changed: '+name);
 report.direct.push({name,initMs:data.initMs,runs:rows});
};
try{
 for(let i=0;i<80;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();page=await browser.newPage({viewport:{width:1280,height:900}});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:inject});
 await go(base+'playground.html');await load('clavopolis');
 const game=await profile('game-cold-fidelity','fidelity');await direct('game-fidelity',game.before.lua,'lua','fidelity');
 await load('clavopolis');const gameWarm=await profile('game-repeat-fidelity','fidelity');assert.equal(gameWarm.result.hash,game.result.hash);assert.equal(gameWarm.after.drafts,gameWarm.before.drafts,'repeated conversion created duplicate draft');
 await load('clavopolis');const readable=await profile('game-readable','readable');await direct('game-readable',readable.before.lua,'lua','readable');
 await go(base+'playground.html?comparison=target%2Findex.html');const comparisonOriginal=(await state()).selection;
 const comp=await profile('comparison-fidelity','fidelity');await direct('comparison-fidelity',comp.before.javascript,'javascript','fidelity');
 await load(comparisonOriginal);const compRead=await profile('comparison-readable','readable');await direct('comparison-readable',compRead.before.javascript,'javascript','readable');
 if(phase!=='baseline'){
   assert.ok(report.cases[0].workerIds.length===1);
   assert.equal(report.cases[1].workerIds.length,0,'warm UI created a new worker');
   assert.equal(report.cases[2].workerIds.length,0,'changing strategy recreated worker');
   const preserved=report.cases.find(x=>x.name==='comparison-fidelity');
   assert.equal(preserved.previewReused,'true','unchanged script-disabled comparison must reuse exact existing preview: '+preserved.previewReuseReason);
   assert.equal(preserved.times.preview.length,0,'redundant static render');
   // A real guest DOM change invalidates the reuse shortcut and is discarded
   // by the conventional clean static render, without duplicating conversion.
   await page.evaluate(()=>{const e=window.__ENGINE__;e.document.documentElement.setAttribute('data-conversion-probe','changed');e.invalidate('dom');});
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const dirty=await profile('comparison-mutated-fidelity','fidelity');assert.equal(dirty.result.hash,comp.result.hash);
   assert.equal(dirty.after.previewReused,'false');
   assert.equal(await page.evaluate(()=>window.__ENGINE__.document.documentElement.getAttribute('data-conversion-probe')),null);
 }
 console.log('CONVERTER_RESPONSIVENESS_PROFILE_OK',phase);
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});await rm('dist/assets/converter-profile-probe-worker.js',{force:true});await writeFile(join(out,'report.json'),JSON.stringify(report,null,2)+'\n');}
