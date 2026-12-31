// Diagnostic only. No production source modification, no browser/device access,
// no network page outside the exact local Pages builds. Fresh browser context per case.
import { createRequire } from 'node:module';
import { mkdtemp,mkdir,writeFile,symlink,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const {chromium,firefox}=createRequire(import.meta.url)(process.env.PW_DIR);
const out=resolve('artifacts/nebula-browser-performance');await mkdir(out,{recursive:true});
const revisions=['374898a','3ebc44a','f7553c8'];
const url='http://127.0.0.1:18401/webrender-engine/index.html?doc=/webrender-engine/target/index.html&vw=1024&vh=768';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const results=[];let failures=0;
const persist=()=>writeFile(join(out,'measurements.json'),JSON.stringify({url,viewport:{width:1366,height:900,deviceScaleFactor:1},guestViewport:{width:1024,height:768},durationMs:3000,results},null,2));
async function startServer(revision){
  const root=await mkdtemp(join(tmpdir(),'aurora-nebula-perf-'));
  await symlink(resolve('revisions',revision,'dist'),join(root,'webrender-engine'));
  const server=spawn('python3',['-m','http.server','18401','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
  for(let i=0;i<80;i++){try{const r=await fetch('http://127.0.0.1:18401/webrender-engine/preview-build.json');if(r.ok){const build=await r.json();if(!build.commit.startsWith(revision))throw new Error('mismatched server revision');return {server,root,build};}}catch{}await delay(100);}
  server.kill();await rm(root,{recursive:true,force:true});throw new Error('local server not ready');
}
async function stopServer(s){if(s.server.exitCode===null){const done=once(s.server,'exit');s.server.kill();await done;}await rm(s.root,{recursive:true,force:true});}
async function installProbe(page){
 await page.evaluate(()=>{
  const e=window.__ENGINE__,p=e.paintEngine;
  const probe={active:false,stats:{},intervals:[],last:0,start:0,wrapped:[],methods:[]};window.__nebulaPerf=probe;
  const instrument=(owner,name,label,filter)=>{
    if(!owner||typeof owner[name]!=='function')return;
    const old=owner[name];probe.methods.push(label);
    owner[name]=function(...args){
      if(!probe.active)return old.apply(this,args);
      const key=filter?filter(args):label;if(!key)return old.apply(this,args);
      const t=performance.now();try{return old.apply(this,args);}finally{
        const elapsed=performance.now()-t;const s=probe.stats[key]??(probe.stats[key]={calls:0,totalMs:0,maxMs:0});
        s.calls++;s.totalMs+=elapsed;s.maxMs=Math.max(s.maxMs,elapsed);
      }
    };probe.wrapped.push(()=>owner[name]=old);
  };
  for(const name of ['tickInner','computeAllStyles','layoutDocument','flushLayout','computeSticky','paint'])instrument(e,name,'engine.'+name);
  instrument(e.animationEngine,'applyAt','animation.applyAt');
  instrument(p,'paintFrame','painter.paintFrame');
  instrument(p,'paintBackdropFilter','painter.backdrop',args=>{const b=args[0],raw=(b?.style?.get('backdrop-filter')||b?.style?.get('-webkit-backdrop-filter')||'none').trim();return raw==='none'?null:'painter.backdrop:'+raw});
  instrument(p,'paintIsolatedGroup','painter.isolated',args=>{const b=args[0],raw=(b?.style?.get('filter')||'none').trim();return 'painter.isolated:'+raw});
  function frame(t){if(probe.active){if(probe.last)probe.intervals.push(t-probe.last);probe.last=t;}requestAnimationFrame(frame);}requestAnimationFrame(frame);
  probe.begin=()=>{probe.active=true;probe.stats={};probe.intervals=[];probe.last=0;probe.start=performance.now();};
  probe.end=()=>{
    const elapsed=performance.now()-probe.start;probe.active=false;
    const a=[...probe.intervals].sort((a,b)=>a-b);const percentile=p=>a.length?a[Math.min(a.length-1,Math.floor(a.length*p))]:null;
    const stats=Object.fromEntries(Object.entries(probe.stats).map(([k,s])=>[k,{...s,meanMs:s.totalMs/s.calls,perSecond:s.calls*1000/elapsed}]));
    return {elapsedMs:elapsed,frames:a.length,fps:a.length*1000/elapsed,frameMs:{p50:percentile(.5),p95:percentile(.95),max:a.at(-1)??null,over50ms:a.filter(x=>x>50).length},stats,engineViewport:e.viewport,rootScroll:{...e.rootScroll},paintStats:{...e.paintEngine.stats},animationRunning:e.animationEngine.hasRunningAnimations(),outerScroll:{windowY:scrollY,body:document.body.scrollHeight,stageHeight:document.querySelector('#stage')?.clientHeight,stageScroll:document.querySelector('#stage')?.scrollHeight,stageTop:document.querySelector('#stage')?.scrollTop,canvasWrapHeight:document.querySelector('.canvas-wrap')?.clientHeight,canvasWrapScroll:document.querySelector('.canvas-wrap')?.scrollHeight,canvasWrapTop:document.querySelector('.canvas-wrap')?.scrollTop},engineErrors:e.consoleEntries.filter(x=>x.level==='error').length};
  };
 });
}
async function measure(page,name,action){
 await page.evaluate(()=>window.__nebulaPerf.begin());
 const start=performance.now();if(action)await action();await delay(Math.max(0,3000-(performance.now()-start)));
 const m=await page.evaluate(()=>window.__nebulaPerf.end());return {...m,name};
}
async function filterCapabilities(page){
 return page.evaluate(()=>{const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');const filterProperty='filter'in ctx,original=ctx.filter;ctx.filter='blur(60px)';return {filterProperty,filterValue:ctx.filter??null,original:original??null,offscreen:typeof OffscreenCanvas!=='undefined',dpr:devicePixelRatio,ua:navigator.userAgent};});
}
async function runCase(browser,browserName,revision,round,staticMode=false,filterMode=false){
 const context=await browser.newContext({viewport:{width:1366,height:900},deviceScaleFactor:1,reducedMotion:'no-preference',locale:'en-US',timezoneId:'UTC'});
 const page=await context.newPage();const pageErrors=[];page.on('pageerror',e=>pageErrors.push(String(e.message??e)));
 const result={browser:browserName,browserVersion:browser.version(),revision,round,staticMode,filterMode,pageErrors,segments:[]};
 try{
   const start=performance.now();await page.goto(url,{waitUntil:'domcontentloaded',timeout:90000});
   await page.waitForFunction(()=>window.__ENGINE__?.ready===true&&window.__ENGINE__.document?.readyState==='complete',null,{timeout:90000});
   result.readyMs=performance.now()-start;
   result.navigation=await page.evaluate(()=>{const n=performance.getEntriesByType('navigation')[0];return {domContentLoadedMs:n?.domContentLoadedEventEnd,loadMs:n?.loadEventEnd,documentUrl:window.__ENGINE__.currentUrl,resourceCount:performance.getEntriesByType('resource').length};});
   result.host=await filterCapabilities(page);
   await installProbe(page);
   if(staticMode){
     // Existing demo's own static test CSS, no source change: isolates ongoing animation work.
     await page.evaluate(()=>window.__ENGINE__.scriptRuntime.evalScript('document.body.classList.add("static")'));
     await delay(700);
   }
   if(filterMode){
     // Diagnostic only: keep motion, remove exactly the two hero blur filters
     // and sticky header backdrop blur to measure their contribution.
     await page.evaluate(()=>window.__ENGINE__.scriptRuntime.evalScript('var bs=document.querySelectorAll(".blob");for(var i=0;i<bs.length;i++)bs[i].style.setProperty("filter","none");document.getElementById("siteHeader").style.setProperty("backdrop-filter","none");'));
     await delay(700);
   }
   result.segments.push(await measure(page,'aurora-idle'));
   if(!staticMode&&!filterMode){
     result.segments.push(await measure(page,'aurora-wheel',async()=>{
       const canvas=page.locator('#document-canvas');const r=await canvas.boundingBox();
       await page.mouse.move(r.x+r.width*.55,r.y+r.height*.45);await page.mouse.wheel(0,640);
     }));
     await page.locator('[data-tab="elements"]').click();
     result.segments.push(await measure(page,'elements-pane'));
     await page.locator('[data-tab="console"]').click();
     await page.locator('[data-compare-mode="side"]').click();
     result.segments.push(await measure(page,'side-by-side'));
   }
   await page.screenshot({path:join(out,browserName+'-'+revision+'-'+round+(staticMode?'-static':filterMode?'-no-filter':'')+'.png')});
 }catch(error){result.failure=String(error?.stack??error);failures++;try{await page.screenshot({path:join(out,browserName+'-'+revision+'-'+round+'-failure.png')});}catch{}}
 finally{results.push(result);await persist();console.log('NEBULA_BROWSER_CASE',JSON.stringify(result));await context.close();}
}
for(const [name,type] of [['chromium',chromium],['firefox',firefox]]){
 let browser;
 try{
  browser=await type.launch({headless:true});
  for(let round=1;round<=2;round++){
    const order=round===1?revisions:[...revisions].reverse();
    for(const revision of order){const server=await startServer(revision);try{await runCase(browser,name,revision,round);}finally{await stopServer(server);}}
  }
  const latest=await startServer('f7553c8');try{await runCase(browser,name,'f7553c8',3,true);await runCase(browser,name,'f7553c8',4,false,true);}finally{await stopServer(latest);}
 }catch(error){failures++;results.push({browser:name,failure:String(error?.stack??error)});await persist();console.error('NEBULA_BROWSER_FAILURE',name,error);}
 finally{await browser?.close();}
}
console.log('NEBULA_DIAGNOSTIC_DONE',JSON.stringify({cases:results.length,failures}));
if(failures)process.exitCode=1;
