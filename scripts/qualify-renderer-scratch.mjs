// Diagnostic only. No production source modification, no browser/device access,
// no network page outside the exact local Pages builds. Fresh browser context per case.
import { createRequire } from 'node:module';
import { PNG } from 'pngjs';
import { mkdtemp,mkdir,writeFile,symlink,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const {chromium,firefox}=createRequire(import.meta.url)(process.env.PW_DIR);
const out=resolve('artifacts/renderer-scratch-qualification');await mkdir(out,{recursive:true});
const revisions=['d90ec12','candidate'];
const url='http://127.0.0.1:18401/webrender-engine/index.html?doc=/webrender-engine/target/index.html&vw=1024&vh=768';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const results=[];let failures=0;
const persist=()=>writeFile(join(out,'measurements.json'),JSON.stringify({url,viewport:{width:1366,height:900,deviceScaleFactor:1},guestViewport:{width:1024,height:768},durationMs:3000,results},null,2));
async function startServer(revision){
  const root=await mkdtemp(join(tmpdir(),'aurora-nebula-perf-'));
  await symlink(revision==='candidate'?resolve('dist'):resolve('revisions',revision,'dist'),join(root,'webrender-engine'));
  const server=spawn('python3',['-m','http.server','18401','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
  for(let i=0;i<80;i++){try{const r=await fetch('http://127.0.0.1:18401/webrender-engine/preview-build.json');if(r.ok){const build=await r.json();if(revision==='candidate'?build.commit!==process.env.GITHUB_SHA:!build.commit.startsWith(revision))throw new Error('mismatched server revision');return {server,root,build};}}catch{}await delay(100);}
  server.kill();await rm(root,{recursive:true,force:true});throw new Error('local server not ready');
}
async function stopServer(s){if(s.server.exitCode===null){const done=once(s.server,'exit');s.server.kill();await done;}await rm(s.root,{recursive:true,force:true});}
async function installProbe(page){
 await page.evaluate(()=>{
  const e=window.__ENGINE__,p=e.paintEngine;
  const probe={active:false,resizes:0,stats:{},intervals:[],last:0,start:0,wrapped:[],methods:[]};window.__nebulaPerf=probe;
  const instrument=(owner,name,label,filter)=>{
    if(!owner||typeof owner[name]!=='function')return;
    const old=owner[name];probe.methods.push(label);
    owner[name]=function(...args){
      if(!probe.active)return old.apply(this,args);
      const key=filter?filter(args):label;if(!key)return old.apply(this,args);
      const t=performance.now();try{return old.apply(this,args);}finally{
        const elapsed=performance.now()-t;const s=probe.stats[key]??(probe.stats[key]={calls:0,totalMs:0,maxMs:0});
        s.calls++;s.totalMs+=elapsed;s.maxMs=Math.max(s.maxMs,elapsed);
        if(label==='engine.paint'&&probe.crop){const c=p.isolatedBlurStats;if(c){probe.crop.groups+=c.croppedGroups;probe.crop.sourcePixels+=c.sourcePixels;probe.crop.fullPixels+=c.fullPixels;}probe.crop.frames++;if(p.croppedIsolationStats){probe.crop.poolHits+=p.croppedIsolationStats.hits;probe.crop.poolAllocations+=p.croppedIsolationStats.allocations;probe.crop.poolResizes+=p.croppedIsolationStats.resizes;probe.crop.poolPeak=Math.max(probe.crop.poolPeak,p.croppedIsolationStats.retainedPixels);}}
      }
    };probe.wrapped.push(()=>owner[name]=old);
  };
  for(const dimension of ['width','height']){const d=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,dimension);if(!d?.set)continue;Object.defineProperty(HTMLCanvasElement.prototype,dimension,{...d,set(value){if(probe.active&&this[dimension]!==value&&(p.isolationCanvasPool?.includes(this)||p.croppedIsolationSurfaces?.some(s=>s.canvas===this)))probe.resizes++;return d.set.call(this,value);}});}
  for(const name of ['tickInner','computeAllStyles','layoutDocument','flushLayout','computeSticky','paint'])instrument(e,name,'engine.'+name);
  instrument(e.animationEngine,'applyAt','animation.applyAt');
  instrument(p,'paintFrame','painter.paintFrame');
  instrument(p,'paintBackdropFilter','painter.backdrop',args=>{const b=args[0],raw=(b?.style?.get('backdrop-filter')||b?.style?.get('-webkit-backdrop-filter')||'none').trim();return raw==='none'?null:'painter.backdrop:'+raw});
  instrument(p,'paintIsolatedGroup','painter.isolated',args=>{const b=args[0],raw=(b?.style?.get('filter')||'none').trim();return 'painter.isolated:'+raw});
  function frame(t){if(probe.active){if(probe.last)probe.intervals.push(t-probe.last);probe.last=t;}requestAnimationFrame(frame);}requestAnimationFrame(frame);
  probe.begin=()=>{probe.active=true;probe.resizes=0;probe.stats={};probe.crop={groups:0,sourcePixels:0,fullPixels:0,frames:0,poolHits:0,poolAllocations:0,poolResizes:0,poolPeak:0};probe.intervals=[];probe.last=0;probe.start=performance.now();};
  probe.end=()=>{
    const elapsed=performance.now()-probe.start;probe.active=false;
    const a=[...probe.intervals].sort((a,b)=>a-b);const percentile=p=>a.length?a[Math.min(a.length-1,Math.floor(a.length*p))]:null;
    const stats=Object.fromEntries(Object.entries(probe.stats).map(([k,s])=>[k,{...s,meanMs:s.totalMs/s.calls,perSecond:s.calls*1000/elapsed}]));
    const pool=Array.isArray(p.isolationCanvasPool)?p.isolationCanvasPool.filter(Boolean).map(c=>({width:c.width,height:c.height,nominalRgbaBytes:c.width*c.height*4})):[];
    return {crop:probe.crop,dimensionWrites:probe.resizes,pool,elapsedMs:elapsed,frames:a.length,fps:a.length*1000/elapsed,frameMs:{p50:percentile(.5),p95:percentile(.95),max:a.at(-1)??null,over50ms:a.filter(x=>x>50).length},stats,engineViewport:e.viewport,rootScroll:{...e.rootScroll},paintStats:{...e.paintEngine.stats},animationRunning:e.animationEngine.hasRunningAnimations(),outerScroll:{windowY:scrollY,body:document.body.scrollHeight,stageHeight:document.querySelector('#stage')?.clientHeight,stageScroll:document.querySelector('#stage')?.scrollHeight,stageTop:document.querySelector('#stage')?.scrollTop,canvasWrapHeight:document.querySelector('.canvas-wrap')?.clientHeight,canvasWrapScroll:document.querySelector('.canvas-wrap')?.scrollHeight,canvasWrapTop:document.querySelector('.canvas-wrap')?.scrollTop},engineErrors:e.consoleEntries.filter(x=>x.level==='error').length};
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
   result.segments.push(await measure(page,'aurora-steady'));
   if(!staticMode&&!filterMode){
     result.segments.push(await measure(page,'aurora-wheel',async()=>{
       const canvas=page.locator('#document-canvas');const r=await canvas.boundingBox();
       await page.mouse.move(r.x+r.width*.55,r.y+r.height*.45);await page.mouse.wheel(0,640);
     }));

   }
   await page.screenshot({path:join(out,browserName+'-'+revision+'-'+round+(staticMode?'-static':filterMode?'-no-filter':'')+'.png')});
 }catch(error){result.failure=String(error?.stack??error);failures++;try{await page.screenshot({path:join(out,browserName+'-'+revision+'-'+round+'-failure.png')});}catch{}}
 finally{results.push(result);await persist();console.log('NEBULA_BROWSER_CASE',JSON.stringify(result));await context.close();}
}
const pixelResults=[];const pixelImages=new Map();
const synthetic=`<!doctype html><html><head><style>
body{margin:0;background:#1b2437;padding:24px}
#clip{position:relative;width:300px;height:220px;overflow:hidden;transform:translate(17px,13px) scale(1.07);border-radius:20px;background:#283144}
#leaf{position:absolute;display:block;width:156px;height:116px;left:-24px;top:32px;border-radius:44%;background:radial-gradient(circle,#ff805a,transparent 72%);filter:blur(20px);opacity:.7;transform:translate(13.25px,5.5px) rotate(8deg)}
#fallback{position:absolute;left:160px;top:90px;width:90px;height:80px;filter:blur(10px);background:#58b58a}
#fallback span{display:block;width:20px;height:20px;background:white}
</style></head><body><div id="clip"><span id="leaf"></span><div id="fallback"><span></span></div></div></body></html>`;
const fallback=`<!doctype html><html><head><style>body{background:#283144;margin:0}.group{position:absolute;width:120px;height:90px;left:30px;top:40px;filter:blur(20px);background:#fd875d;box-shadow:0 0 12px #fff}.group span{display:block;width:28px;height:20px;background:white}</style></head><body><div class="group"><span></span></div></body></html>`;
async function captureRaster(page,key,browserName,revision,dpr,expectedCrop){
 const shot=await page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();e.paint();return {poolStats:e.paintEngine.croppedIsolationStats??null,png:e.canvas.toDataURL('image/png'),crop:e.paintEngine.isolatedBlurStats??null,pool:(e.paintEngine.isolationCanvasPool??[]).filter(Boolean).map(c=>({width:c.width,height:c.height,nominalRgbaBytes:c.width*c.height*4})),viewport:e.viewport,dpr:e.dpr};});
 const bytes=Buffer.from(shot.png.split(',')[1],'base64');const image=PNG.sync.read(bytes);const pair=browserName+'-'+dpr+'-'+key;
 await writeFile(join(out,pair+'-'+revision+'.png'),bytes);delete shot.png;
 const entry={browser:browserName,revision,dpr,key,capture:shot};
 if(revision==='d90ec12')pixelImages.set(pair,image);
 else {
   const base=pixelImages.get(pair);if(!base||base.width!==image.width||base.height!==image.height)throw Error('parity raster dimensions differ '+pair);
   let changed=0,max=0,total=0;for(let i=0;i<image.data.length;i+=4){let d=0;for(let k=0;k<4;k++)d=Math.max(d,Math.abs(image.data[i+k]-base.data[i+k]));if(d)changed++;max=Math.max(max,d);total+=d;}
   entry.diff={pixels:image.width*image.height,changed,max,mean:total/(image.width*image.height)};
   if(changed!==0){failures++;console.log('NEBULA_CROP_PIXEL_DIFFERENCE',JSON.stringify(entry));}
   if(expectedCrop===true&&!(shot.crop?.croppedGroups>0)){failures++;entry.cropFailure='eligible case not cropped';}
   if((shot.poolStats?.retainedPixels??0)>4194304){failures++;entry.poolFailure='memory bound exceeded';}
   if(expectedCrop===false&&shot.crop?.croppedGroups!==0){failures++;entry.cropFailure='fallback case cropped unexpectedly';}
 }
 pixelResults.push(entry);console.log('NEBULA_CROP_PIXEL_CASE',JSON.stringify(entry));await writeFile(join(out,'pixel-parity.json'),JSON.stringify(pixelResults,null,2));
}
async function parityRun(browser,browserName,revision,dpr){
 const ctx=await browser.newContext({viewport:{width:1366,height:900},deviceScaleFactor:dpr,locale:'en-US',timezoneId:'UTC'});
 const page=await ctx.newPage();
 try{
   await page.goto(url,{waitUntil:'domcontentloaded',timeout:90000});
   await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.document?.readyState==='complete',null,{timeout:90000});
   await page.evaluate(async()=>{const e=window.__ENGINE__;const u=e.currentUrl;e.pageScripting={javascript:false,lua:false};await e.loadUrl(u);e.document.body.classList.add('static');e.invalidate('style');e.flushLayout();});
   await page.waitForFunction(()=>!window.__ENGINE__.animationEngine.hasRunningAnimations(),null,{timeout:15000});
   for(const [phase,transform] of [[0,'translate(0px,0px) scale(1)'],[1,'translate(20.5px,12.25px) scale(1.06)'],[2,'translate(40.96px,23.04px) scale(1.12)']]){
     await page.evaluate(transform=>{const e=window.__ENGINE__;const blobs=e.document.querySelectorAll('.blob');for(const blob of blobs)blob.style.setProp('transform',transform);e.invalidate('style');e.flushLayout();e.paint();},transform);
     await captureRaster(page,'nebula-phase-'+phase,browserName,revision,dpr,phase===0?true:undefined);
   }
   await page.evaluate(()=>{const e=window.__ENGINE__;e.setRootScroll(0,640,{behavior:'instant'});e.flushLayout();e.paint();});await captureRaster(page,'nebula-scroll-640',browserName,revision,dpr,undefined);
   await page.evaluate(async html=>{const e=window.__ENGINE__;await e.loadDocument(html,location.origin+'/fixture.html');e.flushLayout();e.paint();},synthetic);await captureRaster(page,'affine-clipped-leaf',browserName,revision,dpr,true);
   await page.evaluate(()=>{const e=window.__ENGINE__,leaf=e.document.getElementById('leaf');leaf.style.setProp('background-image','radial-gradient(circle,#77e8ff,transparent 72%)');leaf.style.setProp('width','182px');leaf.style.setProp('transform','translate(31.75px,-12.5px) scale(.93)');e.invalidate('style');e.flushLayout();e.paint();});await captureRaster(page,'mutated-leaf',browserName,revision,dpr,true);
   await page.evaluate(async html=>{const e=window.__ENGINE__;await e.loadDocument(html,location.origin+'/fallback.html');e.flushLayout();e.paint();},fallback);await captureRaster(page,'fallback-descendant-shadow',browserName,revision,dpr,false);
 }catch(error){failures++;console.error('NEBULA_PIXEL_PARITY_FAILURE',browserName,revision,dpr,error);pixelResults.push({browser:browserName,revision,dpr,failure:String(error?.stack??error)});await writeFile(join(out,'pixel-parity.json'),JSON.stringify(pixelResults,null,2));}
 finally{await ctx.close();}
}
for(const [name,type] of [['chromium',chromium],['firefox',firefox]]){
 let browser;
 try{
  browser=await type.launch({headless:true});
  for(const revision of revisions){const s=await startServer(revision);try{for(const dpr of [1,2])await parityRun(browser,name,revision,dpr);}finally{await stopServer(s);}}
  for(let round=1;round<=2;round++){
    const order=round===1?revisions:[...revisions].reverse();
    for(const revision of order){const server=await startServer(revision);try{await runCase(browser,name,revision,round);}finally{await stopServer(server);}}
  }

 }catch(error){failures++;results.push({browser:name,failure:String(error?.stack??error)});await persist();console.error('NEBULA_BROWSER_FAILURE',name,error);}
 finally{await browser?.close();}
}
const summary={};for(const name of ['chromium','firefox']){const mean=(revision,key)=>{const a=results.filter(r=>r.browser===name&&r.revision===revision).map(r=>r.segments?.find(s=>s.name==='aurora-steady')).filter(Boolean).map(key);return a.length?a.reduce((s,v)=>s+v,0)/a.length:null;};const prior=mean('d90ec12',s=>s.stats['engine.paint']?.meanMs??0),next=mean('candidate',s=>s.stats['engine.paint']?.meanMs??0),oldFps=mean('d90ec12',s=>s.fps),newFps=mean('candidate',s=>s.fps);summary[name]={priorPaintMs:prior,candidatePaintMs:next,priorFps:oldFps,candidateFps:newFps};const oldWrites=mean('d90ec12',s=>s.dimensionWrites/s.crop.frames),newWrites=mean('candidate',s=>s.dimensionWrites/s.crop.frames);summary[name].dimensionWritesPerPaint={oldWrites,newWrites};summary[name].poolPeakPixels=mean('candidate',s=>s.crop.poolPeak);if(!prior||!next||!oldFps||!newFps||!(newWrites<oldWrites)||summary[name].poolPeakPixels>4194304||next>prior*1.05||newFps<oldFps*.93){failures++;summary[name].performanceGate='FAIL';}}
console.log('NEBULA_CROP_AB_SUMMARY',JSON.stringify(summary));await writeFile(join(out,'summary.json'),JSON.stringify({summary,failures},null,2));
console.log('NEBULA_DIAGNOSTIC_DONE',JSON.stringify({cases:results.length,pixelCases:pixelResults.length,failures}));
if(failures)process.exitCode=1;
