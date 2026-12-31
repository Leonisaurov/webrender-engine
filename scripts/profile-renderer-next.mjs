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
const out=resolve('artifacts/renderer-profile');await mkdir(out,{recursive:true});
const revisions=['candidate'];
const rootUrl='http://127.0.0.1:18401/webrender-engine/';const url=rootUrl+'index.html?doc=/webrender-engine/target/index.html&vw=1024&vh=768';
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
        if(label==='engine.paint'&&probe.crop){const c=p.isolatedBlurStats;if(c){probe.crop.groups+=c.croppedGroups;probe.crop.sourcePixels+=c.sourcePixels;probe.crop.fullPixels+=c.fullPixels;}probe.crop.frames++;}
      }
    };probe.wrapped.push(()=>owner[name]=old);
  };
  for(const name of ['tickInner','computeAllStyles','layoutDocument','flushLayout','computeSticky','paint'])instrument(e,name,'engine.'+name);
  instrument(e.animationEngine,'applyAt','animation.applyAt');
  instrument(p,'paintFrame','painter.paintFrame');
  for(const name of ['paintBackgroundAndBorders','paintBackgroundLayer','paintRadialGradient','paintInsetShadows','paintSvgInline','paintOwnInlineContent','paintImage','paintFragment','paintStackingContext'])instrument(p,name,'painter.'+name);
  const proto=CanvasRenderingContext2D.prototype;
  const oldDraw=proto.drawImage;
  proto.drawImage=function(...args){if(!probe.active||!probe.backdropDepth)return oldDraw.apply(this,args);
    const key='backdrop.drawImage:'+(this.canvas===window.__ENGINE__.canvas?'composite':this.canvas===p.backdropSource?'capture':'filter');
    const t=performance.now();try{return oldDraw.apply(this,args);}finally{const elapsed=performance.now()-t,s=probe.stats[key]??(probe.stats[key]={calls:0,totalMs:0,maxMs:0});s.calls++;s.totalMs+=elapsed;s.maxMs=Math.max(s.maxMs,elapsed);}};
  const oldBackdrop=p.paintBackdropFilter;
  p.paintBackdropFilter=function(...args){const raw=(args[0]?.style?.get('backdrop-filter')||args[0]?.style?.get('-webkit-backdrop-filter')||'none').trim();if(!probe.active||raw==='none')return oldBackdrop.apply(this,args);probe.backdropDepth=(probe.backdropDepth??0)+1;try{return oldBackdrop.apply(this,args);}finally{probe.backdropDepth--;}};

  instrument(p,'paintBackdropFilter','painter.backdrop',args=>{const b=args[0],raw=(b?.style?.get('backdrop-filter')||b?.style?.get('-webkit-backdrop-filter')||'none').trim();return raw==='none'?null:'painter.backdrop:'+raw});
  instrument(p,'paintIsolatedGroup','painter.isolated',args=>{const b=args[0],raw=(b?.style?.get('filter')||'none').trim();return 'painter.isolated:'+raw});
  function frame(t){if(probe.active){if(probe.last)probe.intervals.push(t-probe.last);probe.last=t;}requestAnimationFrame(frame);}requestAnimationFrame(frame);
  probe.begin=()=>{probe.active=true;probe.stats={};probe.crop={groups:0,sourcePixels:0,fullPixels:0,frames:0};probe.intervals=[];probe.last=0;probe.start=performance.now();};
  probe.end=()=>{
    const elapsed=performance.now()-probe.start;probe.active=false;
    const a=[...probe.intervals].sort((a,b)=>a-b);const percentile=p=>a.length?a[Math.min(a.length-1,Math.floor(a.length*p))]:null;
    const stats=Object.fromEntries(Object.entries(probe.stats).map(([k,s])=>[k,{...s,meanMs:s.totalMs/s.calls,perSecond:s.calls*1000/elapsed}]));
    const pool=Array.isArray(p.isolationCanvasPool)?p.isolationCanvasPool.filter(Boolean).map(c=>({width:c.width,height:c.height,nominalRgbaBytes:c.width*c.height*4})):[];
    return {crop:probe.crop,pool,elapsedMs:elapsed,frames:a.length,fps:a.length*1000/elapsed,frameMs:{p50:percentile(.5),p95:percentile(.95),max:a.at(-1)??null,over50ms:a.filter(x=>x>50).length},stats,engineViewport:e.viewport,rootScroll:{...e.rootScroll},paintStats:{...e.paintEngine.stats},animationRunning:e.animationEngine.hasRunningAnimations(),outerScroll:{windowY:scrollY,body:document.body.scrollHeight,stageHeight:document.querySelector('#stage')?.clientHeight,stageScroll:document.querySelector('#stage')?.scrollHeight,stageTop:document.querySelector('#stage')?.scrollTop,canvasWrapHeight:document.querySelector('.canvas-wrap')?.clientHeight,canvasWrapScroll:document.querySelector('.canvas-wrap')?.scrollHeight,canvasWrapTop:document.querySelector('.canvas-wrap')?.scrollTop},engineErrors:e.consoleEntries.filter(x=>x.level==='error').length};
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

const cases=[{name:'nebula',path:'index.html?doc=/webrender-engine/target/index.html&vw=1024&vh=768',wheel:true},{name:'wikipedia',path:'index.html?doc=/webrender-engine/target-sites/wiki-raw.html&vw=1024&vh=768',wheel:true},{name:'clavopolis',path:'playground.html',example:'clavopolis',ready:'commission-title'},{name:'sunnyCluck',path:'playground.html',example:'sunnyCluck',ready:'stage',start:true}];
for(const [name,type] of [['chromium',chromium],['firefox',firefox]]) {
 const browser=await type.launch({headless:true});const s=await startServer('candidate');
 try{for(const fixture of [...cases,...cases.map(f=>({...f,forceCpu:true}))]){
 const context=await browser.newContext({viewport:{width:1366,height:900},deviceScaleFactor:1,reducedMotion:'no-preference',locale:'en-US',timezoneId:'UTC'});
 if(fixture.forceCpu)await context.addInitScript(()=>{const old=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,options){if(type==='2d'&&this.id==='document-canvas')return old.call(this,type,{...options,willReadFrequently:true});return old.apply(this,arguments);};});
 const page=await context.newPage();const result={forceCpu:!!fixture.forceCpu,browser:name,browserVersion:browser.version(),fixture:fixture.name,revision:s.build.commit,segments:[],pageErrors:[]};page.on('pageerror',e=>result.pageErrors.push(e.message));
 try {
 await page.goto(rootUrl+fixture.path,{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__?.document?.readyState==='complete',null,{timeout:60000});
 if(fixture.example){
    await page.evaluate(example=>{window.confirm=()=>true;document.getElementById('play-example').value=example;document.getElementById('play-load-example').click();},fixture.example);
    await page.waitForFunction(id=>window.__ENGINE__?.ready && !!window.__ENGINE__.document.getElementById(id) && !document.getElementById('play-run').disabled,fixture.ready,{timeout:30000});
    await page.evaluate(example=>window.__ENGINE__.setViewport(example==='sunnyCluck'?820:1024,example==='sunnyCluck'?600:768),fixture.example);
    if(fixture.start){
      await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('style')==='transform:scale(1.0000)',null,{timeout:10000});
      await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('overlay-primary')._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;const x=r.left+(b.x+b.width/2)*r.width*d/e.canvas.width,y=r.top+(b.y+b.height/2)*r.height*d/e.canvas.height;for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:x,clientY:y,button:0,buttons,bubbles:true}));});
      await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('stage').getAttribute('data-state')==='playing',null,{timeout:10000});
    }
 }
 await delay(1000);result.contextAttributes=await page.evaluate(()=>window.__ENGINE__.canvas.getContext('2d').getContextAttributes?.());await installProbe(page);
 result.segments.push(await measure(page,'steady'));
 if(fixture.example==='clavopolis'){
 await page.evaluate(()=>{window.__ENGINE__.scrollElementIntoView(window.__ENGINE__.document.getElementById('strike'),{block:'center',inline:'nearest',behavior:'instant'});});
 result.segments.push(await measure(page,'active-hammer',async()=>{for(let i=0;i<3;i++){await page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('strike')._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr||1;const x=r.left+(b.x+b.width/2-e.rootScroll.x)*r.width*d/e.canvas.width,y=r.top+(b.y+Math.min(b.height/2,18)-e.rootScroll.y)*r.height*d/e.canvas.height;for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:x,clientY:y,button:0,buttons,bubbles:true}));});await delay(800);}}));
 }
 if(fixture.wheel){result.segments.push(await measure(page,'wheel',async()=>{const r=await page.locator('#document-canvas').boundingBox();await page.mouse.move(r.x+r.width*.55,r.y+r.height*.45);await page.mouse.wheel(0,640);}));}
 await page.screenshot({path:join(out,name+'-'+fixture.name+(fixture.forceCpu?'-cpu':'-auto')+'.png')});
 }catch(e){result.failure=String(e.stack??e);failures++;}
 finally{results.push(result);console.log('RENDERER_PROFILE_CASE',JSON.stringify(result));await persist();await context.close();}
 }}finally{await stopServer(s);await browser.close();}
}
console.log('RENDERER_PROFILE_DONE',JSON.stringify({cases:results.length,failures}));if(failures)process.exitCode=1;
