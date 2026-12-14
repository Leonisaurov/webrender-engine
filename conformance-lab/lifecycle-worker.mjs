import pw from '../tests/cdp.mjs';
import {PNG} from 'pngjs';
import {writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {lifecycleSizes,distribution,trend} from './lifecycle-policy.mjs';
import {sampleTree} from './memory.mjs';
const [id,out,base]=process.argv.slice(2),side=id.endsWith('-aurora')?'aurora':'chromium';
const viewport={width:320,height:200},url=n=>base+'/lab-fixtures/lifecycle-'+n+'.html';
let browser,page,phase='boot',result={id,side,status:'blocked',cycles:[],paths:{}};
const started=performance.now();
function save(){const p=join(out,id+'.json');writeFileSync(p+'.tmp',JSON.stringify({...result,phase,probeDurationMs:Math.round(performance.now()-started)},null,2));renameSync(p+'.tmp',p)}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const navigate=async target=>{const n=await page.send('Page.navigate',{url:target});if(n.errorText)throw Error(n.errorText);await page.waitForFunction(u=>location.href===u&&document.readyState==='complete',target,{timeout:12000})};
const geometryCode='(()=>{const s=document.getElementById("stage"),p=document.getElementById("nodes");const r=s.getBoundingClientRect();return JSON.stringify({count:p.children.length,first:p.firstElementChild?.getAttribute("data-index")??null,last:p.lastElementChild?.getAttribute("data-index")??null,width:r.width,height:r.height})})()';
const mutationCode='(()=>{const s=document.getElementById("stage"),p=document.getElementById("nodes");s.className="changed";const list=p.children;for(let i=0;i<list.length;i+=100)list[i].setAttribute("data-mutated","yes");return JSON.stringify({count:p.querySelectorAll("[data-mutated]").length})})()';
try{
 browser=await pw.chromium.launch({args:['--disable-background-networking','--disable-component-update','--no-first-run','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
 result.chrome=(await browser.connection.send('Browser.getVersion')).product;
 page=await browser.newPage({viewport:side==='aurora'?{width:1000,height:700}:viewport,deviceScaleFactor:1});
 if(side==='aurora'){
  await navigate(base+'/?vw=320&vh=200&doc='+encodeURIComponent(url(0)));
  await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000});
 }else await navigate(url(0));
 await page.send('Page.bringToFront');
 for(const [index,n] of lifecycleSizes.entries()){
  const target=url(n)+'?cycle='+index;
  phase='navigation '+index;
  const token='previous-document-'+index;
  const markerSet=await page.evaluate(({side,token})=>{
   const code='globalThis.__labLifecycleMarker='+JSON.stringify(token)+';String(globalThis.__labLifecycleMarker)';
   return side==='aurora'?window.__ENGINE__.scriptRuntime.evalScript(code,'lifecycle-marker.js'):(0,eval)(code);
  },{side,token});
  if(markerSet!==token)throw Error('failed to seed previous-document marker');
  const t0=performance.now();
  let identity=null;
  if(side==='aurora'){
   identity=await page.evaluate(async target=>{
    const e=window.__ENGINE__,old=e.scriptRuntime,oldDocument=e.document;
    e.loadError=null;await e.loadUrl(target);e.flushLayout();e.paint();
    return {ready:e.ready,url:e.currentUrl,error:e.loadError,viewport:e.viewport,dpr:e.dpr,runtimePresent:!!e.scriptRuntime,runtimeReused:!!e.scriptRuntime&&e.scriptRuntime===old,newDocument:!!e.document&&e.document!==oldDocument};
   },target);
   if(!identity.ready||identity.url!==target||identity.error||!identity.runtimePresent||!identity.newDocument||identity.dpr!==1||identity.viewport.width!==320||identity.viewport.height!==200)throw Error('navigation identity '+JSON.stringify(identity));
  }else await navigate(target);
  const loadMs=performance.now()-t0;
  phase='query and mutation '+index;
  const measured=await page.evaluate(({side,geometryCode,mutationCode})=>{
   const e=side==='aurora'?window.__ENGINE__:null;
   const run=code=>e?e.scriptRuntime.evalScript(code,'lifecycle.js'):(0,eval)(code);
   const measure=fn=>{const t=performance.now(),value=fn();return {value,ms:performance.now()-t}};
   const oldMarker=run('typeof globalThis.__labLifecycleMarker === "undefined" ? "absent" : String(globalThis.__labLifecycleMarker)');
   const before=measure(()=>run(geometryCode));
   const mutation=measure(()=>run(mutationCode));
   const layout=measure(()=>{if(e)e.flushLayout();return run(geometryCode)});
   const paint=e?measure(()=>e.paint()).ms:null;
   const countTree=root=>{if(!root)return null;let count=0;const seen=new Set(),stack=[root];while(stack.length){const x=stack.pop();if(!x||seen.has(x))continue;seen.add(x);count++;for(const child of x.children??[])stack.push(child)}return count};
   const size=x=>typeof x?.size==='number'?x.size:Array.isArray(x)?x.length:null;
   const rt=e?.scriptRuntime,res=e?.resources;
   const internals=e?{layoutBoxes:countTree(e.rootBox),stylesheets:size(e.styleSheets),nodeWrappers:size(rt?.nodeWrappers),nodeByUid:size(rt?.nodeByUid),timerHandles:size(rt?.timerHandles),imageCache:size(res?.imageCache),svgCache:size(res?.svgDocumentCache),quickJSMemory:null}:null;
   // Only use the documented handle-returning API when actually exposed; always dispose the returned handle.
   if(e&&typeof rt?.vm?.computeMemoryUsage==='function'){
    let h;try{h=rt.vm.computeMemoryUsage();const raw=rt.ctx.dump(h);internals.quickJSMemory=Object.fromEntries(Object.entries(raw??{}).filter(([,v])=>typeof v==='number'&&Number.isFinite(v)))}catch(err){internals.quickJSMemoryError=String(err)}finally{h?.dispose?.()}
   }
   return {oldMarker,before,mutation,layout,paint,internals,hostHeapBytes:performance.memory?.usedJSHeapSize??null};
  },{side,geometryCode,mutationCode});
  const parse=x=>{try{return JSON.parse(x.value)}catch{return null}};
  const before=parse(measured.before),after=parse(measured.layout),mutated=parse(measured.mutation);
  const expected={count:n,first:n?'0':null,last:n?String(n-1):null,height:40};
  const check=(a,w)=>a&&Object.keys(expected).every(k=>a[k]===expected[k])&&Math.abs(a.width-w)<=.5;
  const domCorrect=!!(check(before,160)&&check(after,200)&&mutated?.count===Math.ceil(n/100));
  const realmFresh=measured.oldMarker==='absent',correct=domCorrect&&realmFresh;
  // Full screenshot is retained at the large and empty checkpoints; only use
  // analytic solid-color sentinels, not text rasterization or scrollbars.
  let visual=null;
  if(n===3000||n===0){
   phase='capture '+index;
   let p;
   if(side==='aurora'){const data=await page.evaluate(()=>window.__ENGINE__.canvas.toDataURL('image/png'));p=PNG.sync.read(Buffer.from(data.split(',')[1],'base64'))}
   else{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));p=PNG.sync.read(await page.screenshot())}
   if(p.width!==320||p.height!==200)throw Error('viewport screenshot mismatch');
   const rgb=(x,y)=>[...p.data.subarray((y*p.width+x)*4,(y*p.width+x)*4+4)];
   const samples=[{at:[20,20],actual:rgb(20,20),expected:[0,0,255,255]},{at:[190,20],actual:rgb(190,20),expected:[0,0,255,255]},{at:[250,20],actual:rgb(250,20),expected:[255,255,255,255]}];
   const name=id+'-cycle-'+index+'.png';writeFileSync(join(out,name),PNG.sync.write(p));result.paths['cycle'+index]=name;
   visual={path:name,samples,correct:samples.every(s=>JSON.stringify(s.actual)===JSON.stringify(s.expected))};
  }
  await pause(150);
  result.cycles.push({index,n,loadMs,identity,previousRealmMarker:measured.oldMarker,realmFresh,domCorrect,before,after,mutated,expected,correct,visual,measurements:{queryMs:measured.before.ms,mutationMs:measured.mutation.ms,layoutAndQueryMs:measured.layout.ms,explicitPaintMs:measured.paint},internals:measured.internals,hostHeapBytes:measured.hostHeapBytes,memory:sampleTree(process.pid)});
  save();
 }
 const empty=result.cycles.filter(c=>c.n===0);
 result.summary={navigationMs:distribution(result.cycles.map(c=>c.loadMs)),perSize:Object.fromEntries([0,100,1000,3000].map(n=>[n,distribution(result.cycles.filter(c=>c.n===n).map(c=>c.loadMs))])),emptyPssKiB:trend(empty.map(c=>c.memory.pssKiB)),emptyHostHeapBytes:trend(empty.map(c=>c.hostHeapBytes)),emptyQuickJSBytes:trend(empty.map(c=>c.internals?.quickJSMemory?.memory_used_size)),realmFreshCycles:result.cycles.filter(c=>c.realmFresh).length,domCorrectCycles:result.cycles.filter(c=>c.domCorrect).length,runtimeReuseCycles:result.cycles.filter(c=>c.identity?.runtimeReused).length,correctCycles:result.cycles.filter(c=>c.correct&&(!c.visual||c.visual.correct)).length};
 result.status=result.summary.correctCycles===lifecycleSizes.length?'passed':'failed';phase='complete';
}catch(e){result.error=String(e)}
finally{save();if(browser)try{await browser.close()}catch(e){result.cleanupError=String(e);result.status='blocked';save()}}
