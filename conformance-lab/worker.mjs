import {harnessVerdict} from './wpt-harness-policy.mjs';
import {driveInput,inputVerdict} from './interaction-policy.mjs';
import {driveIme,imeVerdict} from './composition-policy.mjs';
import {navigationExpectation,navigationVerdict} from './guest-navigation-cases.mjs';
import pw from '../tests/cdp.mjs';
import {cases} from './cases.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import pixelmatch from 'pixelmatch';
import {pixelMetrics,within,graphSatisfied} from './reftest-policy.mjs';
import {moduleNegativeVerdict} from './module-negative-policy.mjs';
import {graphOrder,evaluateGraph} from './recursive-policy.mjs';
import {infraWithin,infraVerdict} from './wpt-infra-policy.mjs';
const [id,out,base]=process.argv.slice(2);
const t=cases.find(c=>c.id===id);
const viewport=t.viewport??{width:320,height:200};
let browser, aur, ref, result={id,status:'blocked'}, phase='browser startup';
const diagnostics=[];const start=performance.now();
const normalize=v=>t.normalize==='color'&&typeof v==='string'?v.replace(/\s/g,'').toLowerCase():v;
function equal(a,b){
 if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>equal(v,b[i]));
 if(typeof a==='number'&&typeof b==='number')return Math.abs(a-b)<=(t.tolerance??0);
 return normalize(a)===normalize(b);
}
const safe=async fn=>{try{return {value:await fn()}}catch(e){return {error:String(e)}}};
const expression=code=>'JSON.stringify(('+code+'))';
function decode(raw){if(typeof raw!=='string')throw Error('No serialized result: '+String(raw));return JSON.parse(raw)}
async function runProbe(evalFn){
 const start=await evalFn(expression(t.expression));
 if(!t.async)return decode(start);
 if(decode(start)!==true)throw Error('async setup did not return true');
 for(let i=0;i<100;i++){
  const v=decode(await evalFn(expression('globalThis.__labDone')));
  if(v!==null)return v;
  await new Promise(r=>setTimeout(r,20));
 }
 throw Error('async completion missing after polling');
}
try{
 browser=await pw.chromium.launch({args:['--disable-background-networking','--disable-component-update','--no-first-run',...((t.kind==='wpt-infra'||t.kind==='reftest-graph'||t.kind==='reftest-recursive'||t.kind==='mutation-stress'||t.foreground)?['--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--disable-background-timer-throttling']:[])]});
 const chrome=await browser.connection.send('Browser.getVersion');
 ref=await browser.newPage({viewport,deviceScaleFactor:1});
 aur=await browser.newPage({viewport:{width:Math.max(1000,viewport.width+500),height:Math.max(700,viewport.height+180)},deviceScaleFactor:1});
 // Reviewed local fixtures only. CI uses a verified loopback-only network namespace.
 const configure=async page=>{
  page.on('console',e=>{if(diagnostics.length<80)diagnostics.push({type:e.type,text:e.text.slice(0,1000)})});
  page.on('pageerror',e=>{if(diagnostics.length<80)diagnostics.push({type:'pageerror',text:e.message.slice(0,1000)})});
 };
 const navigate=async(page,url)=>{
  const n=await page.send('Page.navigate',{url});
  if(n.errorText)throw Error('Navigation '+url+': '+n.errorText);
  await page.waitForFunction(u=>location.href===u&&document.readyState==='complete',url,{timeout:8000});
 };
 await configure(ref);await configure(aur);
 const url=base+'/lab-fixtures/'+(t.fixture||id+'.html');
 phase='reference navigation';
 await navigate(ref,url);
 phase='Aurora navigation';
 const aurUrl=u=>base+'/?vw='+viewport.width+'&vh='+viewport.height+'&doc='+encodeURIComponent(u);
 await navigate(aur,aurUrl(url));
 await aur.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000});
 const identity=await aur.evaluate(()=>({url:window.__ENGINE__.currentUrl,viewport:window.__ENGINE__.viewport,dpr:window.__ENGINE__.dpr,quickjs:!!window.__ENGINE__.scriptRuntime}));
 if(identity.url!==url||identity.viewport.width!==viewport.width||identity.viewport.height!==viewport.height||identity.dpr!==1||!identity.quickjs)throw Error('unexpected engine identity: '+JSON.stringify(identity));
 result={id,chrome:chrome.product,identity,networkIsolation:process.env.LAB_ISOLATED==='1',source:t.source,referenceSource:t.referenceSource,status:'blocked'};
 phase='probe';
 const aurEval=(page,code)=>page.evaluate(code=>window.__ENGINE__.scriptRuntime.evalScript(code,'conformance-lab.js'),code);
 const captureAur=async page=>{await page.waitForTimeout(100);const data=await page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();e.paint();return e.canvas.toDataURL('image/png')});return PNG.sync.read(Buffer.from(data.split(',')[1],'base64'))};
 const savePNG=(name,p)=>{const path=id+'-'+name+'.png';writeFileSync(join(out,path),PNG.sync.write(p));return path};
 const exactDiff=(a,b)=>{
  if(a.width!==b.width||a.height!==b.height||a.width!==viewport.width||a.height!==viewport.height)throw Error('reftest viewport mismatch');
  const diff=new PNG({width:a.width,height:a.height});let changed=0;
  for(let i=0;i<a.data.length;i+=4){
   const different=[0,1,2,3].some(j=>a.data[i+j]!==b.data[i+j]);if(different)changed++;
   diff.data.set(different?[255,0,80,255]:[245,245,245,255],i);
  }
  return {changed,diff};
 };
 if(t.kind==='test262'){
  const marker='__AURORA_TEST262_COMPLETED__';
  const strictPrefix=t.strict?'"use strict";\n':'';
  const rawRef=async code=>{
   const r=await ref.send('Runtime.evaluate',{expression:code,awaitPromise:false,returnByValue:true});
   return {value:r.result?.value,error:r.exceptionDetails?{name:r.exceptionDetails.exception?.className,description:r.exceptionDetails.exception?.description??r.exceptionDetails.text}:null};
  };
  const rawAur=async code=>aur.evaluate(code=>{
   const rt=window.__ENGINE__.scriptRuntime,prev=rt.onError;let err=null;
   rt.onError=(e)=>{err={name:e?.name??null,description:String(e?.message??e)}};
   try{return {value:rt.evalScript(code,'test262-original.js'),error:err}}finally{rt.onError=prev}
  },code);
  const detailed=async evalRaw=>{
   if(t.async){
    const setup=await evalRaw('globalThis.__labPrint=[];globalThis.print=function(msg){__labPrint.push(String(msg));};'+JSON.stringify(marker));
    if(setup.value!==marker||setup.error)return {harness:false,error:setup.error};
   }
   for(const h of t.harness){
    const r=await evalRaw(h+'\n;'+JSON.stringify(marker));
    if(r.value!==marker||r.error)return {harness:false,error:r.error};
   }
   const code=strictPrefix+t.code+(t.negative?'':'\n;'+JSON.stringify(marker));
   const run=await evalRaw(code);
   if(t.negative)return {harness:true,completed:run.error?.name===t.negative.type,error:run.error,negative:t.negative};
   if(run.value!==marker||run.error)return {harness:true,completed:false,error:run.error};
   if(!t.async)return {harness:true,completed:true};
   for(let i=0;i<150;i++){
    const poll=await evalRaw('JSON.stringify(globalThis.__labPrint)');
    if(poll.error)return {harness:true,completed:false,error:poll.error};
    const messages=JSON.parse(poll.value);
    if(messages.length)return {harness:true,completed:messages.length===1&&messages[0]==='Test262:AsyncTestComplete',messages};
    await new Promise(r=>setTimeout(r,20));
   }
   return {harness:true,completed:false,error:{name:'Timeout',description:'$DONE not observed'}};
  };
  const evalSuite=async evalFn=>{
   for(const h of t.harness){if(await evalFn(h+'\n;'+JSON.stringify(marker))!==marker)return {harness:false};}
   const code=(t.strict?'"use strict";\n':'')+t.code+'\n;'+JSON.stringify(marker);
   const run=await safe(()=>evalFn(code));
   return {harness:true,completed:run.value===marker,error:run.error};
  };
  const advanced=!!(t.negative||t.async||t.features?.length);
  const reference=await safe(()=>advanced?detailed(rawRef):evalSuite(code=>ref.evaluate(code)));
  const actual=await safe(()=>advanced?detailed(rawAur):evalSuite(code=>aurEval(aur,code)));
  Object.assign(result,{strict:t.strict,reference,actual,status:!reference.value?.completed||!actual.value?.harness?'blocked':actual.value.completed?'passed':'failed'});
 }else if(t.kind==='module262'){
  // The original module's appended completion statement only runs if all
  // preceding assertions and imports succeed. Never evaluate it as a classic script.
  const poll=async evalFn=>{
   for(let i=0;i<60;i++){
    const value=await evalFn('String(globalThis.__labModuleResult)');
    if(value==='complete')return {value,completed:true};
    await new Promise(r=>setTimeout(r,25));
   }
   return {completed:false,value:await evalFn('String(globalThis.__labModuleResult)')};
  };
  const reference=await safe(()=>poll(code=>ref.evaluate(code)));
  const actual=await safe(()=>poll(code=>aurEval(aur,code)));
  Object.assign(result,{reference,actual,status:!reference.value?.completed||actual.error||!actual.value||actual.value.value==='undefined'?'blocked':actual.value.completed?'passed':'failed',moduleVariant:true});
 }else if(t.kind==='module-negative'){
  const reference=await safe(()=>ref.evaluate(async ({control,test})=>{
   const capture=async url=>{try{await import(url);return {completed:true}}catch(e){return {completed:false,error:{name:e.name,message:e.message}}}};
   const controlResult=await capture(control);
   return {control:controlResult,controlMarker:globalThis.__labModuleControl===true,test:await capture(test)};
  },{control:base+'/lab-fixtures/'+t.controlFixture,test:base+'/lab-fixtures/'+t.moduleFixture}));
  const actual=await safe(()=>aur.evaluate(({control,code,controlUrl,testUrl})=>{
   const e=window.__ENGINE__,rt=e.scriptRuntime;
   const old=rt.onError;
   const invoke=(source,url)=>{
    const errors=[];
    rt.onError=(err,filename)=>errors.push({name:err?.name??null,message:String(err?.message??err),filename});
    try{e.runScript(source,url,true);return {errors}}finally{rt.onError=old}
   };
   const controlResult=invoke(control,controlUrl);
   const marker=rt.evalScript('globalThis.__labModuleControl===true','lab-control-check.js');
   return {control:controlResult,controlMarker:marker===true,test:invoke(code,testUrl)};
  },{control:t.controlSource,code:t.moduleSource,controlUrl:base+'/lab-fixtures/'+t.controlFixture,testUrl:base+'/lab-fixtures/'+t.moduleFixture}));
  Object.assign(result,{reference,actual,negative:t.negative,...moduleNegativeVerdict(reference,actual,t.negative)});
 }else if(t.kind==='module-phase'){
  const reference=await safe(()=>ref.evaluate(async ({control,test})=>{
   const capture=async url=>{try{await import(url);return {completed:true}}catch(e){return {completed:false,error:{name:e?.constructor?.name??e?.name,message:String(e?.message??e)}}}};
   const controlResult=await capture(control);globalThis.__labBodyEntered=false;
   const run=await capture(test);return {control:controlResult,controlMarker:globalThis.__labPhaseControl===true,test:run,bodyEntered:globalThis.__labBodyEntered===true};
  },{control:base+'/lab-fixtures/'+t.controlFixture,test:base+'/lab-fixtures/'+t.moduleFixture}));
  const actual=await safe(()=>aur.evaluate(({control,code,controlUrl,testUrl})=>{
   const e=window.__ENGINE__,rt=e.scriptRuntime,old=rt.onError;
   const invoke=(s,u)=>{const errors=[];rt.onError=(err,filename)=>errors.push({name:err?.name??null,message:String(err?.message??err),filename});try{e.runScript(s,u,true);return {errors}}finally{rt.onError=old}};
   const controlResult=invoke(control,controlUrl);
   const controlMarker=rt.evalScript('globalThis.__labPhaseControl===true','phase-control.js')===true;
   rt.evalScript('globalThis.__labBodyEntered=false','phase-reset.js');
   const test=invoke(code,testUrl);
   return {control:controlResult,controlMarker,test,bodyEntered:rt.evalScript('globalThis.__labBodyEntered===true','phase-observe.js')===true};
  },{control:t.controlSource,code:t.moduleSource,controlUrl:base+'/lab-fixtures/'+t.controlFixture,testUrl:base+'/lab-fixtures/'+t.moduleFixture}));
  const n=reference.value,g=actual.value,bodyExpected=t.negative.phase==='runtime';
  const oracle=n?.control?.completed&&n.controlMarker&&n.test?.error?.name===t.negative.type&&n.bodyEntered===bodyExpected;
  const supported=g?.controlMarker&&g.control?.errors?.length===0&&!g.test?.errors?.some(e=>/unsupported keyword|not implemented|not supported/i.test(e.message));
  const exact=g?.test?.errors?.length===1&&g.test.errors[0].name===t.negative.type&&g.bodyEntered===bodyExpected;
  Object.assign(result,{reference,actual,negative:t.negative,bodyExpected,phaseEvidence:'body entry marker on served copy; original source retained unchanged',status:!oracle||!g?'blocked':!supported?'blocked':exact?'passed':'failed',blockKind:!oracle||!g?'infrastructure':!supported?'capability':undefined,reason:!oracle?'native phase oracle invalid':!g?'guest probe unavailable':!supported?'corresponding module grammar/import control not supported':undefined});
 }else if(t.kind==='testharness'){
  const readResult=async evalFn=>{
   for(let i=0;i<80;i++){
    const raw=await evalFn('typeof globalThis.__labWptResult==="string"?globalThis.__labWptResult:""');
    if(raw)return JSON.parse(raw);
    await new Promise(r=>setTimeout(r,50));
   }
   throw Error('testharness completion callback not observed');
  };
  const reference=await safe(()=>readResult(code=>ref.evaluate(code)));
  const actual=await safe(()=>readResult(code=>aurEval(aur,code)));
  Object.assign(result,{reference,actual,...harnessVerdict(reference,actual,t.expectedSubtests)});
 }else if(t.kind==='device-composition'){
  const reference=await driveIme(ref,t,'reference',code=>ref.evaluate(code));
  const actual=await driveIme(aur,t,'actual',code=>aurEval(aur,code));
  Object.assign(result,{reference,actual,...imeVerdict(t,actual,reference)});
 }else if(t.kind==='device-input'){
  const reference=await driveInput(ref,t,'reference',code=>ref.evaluate(code));
  const actual=await driveInput(aur,t,'actual',code=>aurEval(aur,code));
  Object.assign(result,{reference,actual,expected:t.expected,...inputVerdict(actual,reference,t.expected,t.actions,t.coordinatePolicy)});
 }else if(t.kind==='guest-navigation'){
  const expected=navigationExpectation(t,base);
  // Seed the old realm, then navigate only through the actual guest location API.
  // A cross-origin destination is a distinct loopback hostname, not an external site.
  const seed='(()=>{globalThis.__labPrevious="old-realm";localStorage.setItem("lab-nav-key","persisted");return [document.getElementById("page").textContent,globalThis.__labPrevious]})()';
  const trigger='(()=>{setTimeout(()=>location.assign('+JSON.stringify(expected.url)+'),20);return true})()';
  const inspect='JSON.stringify(typeof globalThis.__labNext==="undefined"?null:globalThis.__labNext)';
  async function probe(side){
   const page=side==='actual'?aur:ref;
   const evalFn=code=>side==='actual'?aurEval(page,code):page.evaluate(code);
   const result={targetObserved:false,url:null,values:null};
   try{
    const initial=await evalFn('JSON.stringify('+seed+')');
    result.initial=JSON.parse(initial);
    if(JSON.stringify(result.initial)!==JSON.stringify(['A','old-realm']))throw Error('initial guest realm setup failed');
    result.triggered=await evalFn(trigger);
    if(result.triggered!==true)throw Error('navigation scheduling failed');
    for(let i=0;i<120;i++){
     try{
      const state=side==='actual'?await page.evaluate(()=>({url:window.__ENGINE__?.currentUrl,ready:window.__ENGINE__?.ready,hostDocument:window.__ENGINE__?.document?.getElementById('page')?.textContent})):await page.evaluate(()=>({url:location.href,ready:document.readyState==='complete',hostDocument:document.getElementById('page')?.textContent}));
      Object.assign(result,state);
      if(state.url===expected.url&&state.ready&&state.hostDocument==='B'){
       result.targetObserved=true;
       try{result.values=JSON.parse(await evalFn(inspect))}catch(e){result.inspectError=String(e)}
       if(result.values!==null)break;
      }
     }catch(e){result.pollError=String(e)}
     await new Promise(r=>setTimeout(r,50));
    }
   }catch(e){result.error=String(e)}
   return result;
  }
  const reference=await probe('reference'),actual=await probe('actual');
  Object.assign(result,{reference,actual,expected,...navigationVerdict(reference,actual,expected)});
 }else if(t.kind==='mutation-stress'){
  const frames=[],paths={},actualTimes=[],referenceTimes=[];
  await ref.send('Page.bringToFront');
  const samples=(p,x,y)=>[...p.data.subarray((y*p.width+x)*4,(y*p.width+x)*4+4)];
  for(let i=0;i<t.steps;i++){
   const w=120+40*(i%3),rgb=i%2?[255,0,0,255]:[0,0,255,255],color=i%2?'#ff0000':'#0000ff';
   const code='(()=>{const stage=document.getElementById("stage"),target=document.getElementById("target");stage.style.width="'+w+'px";target.style.backgroundColor="'+color+'";const r=target.getBoundingClientRect();return JSON.stringify([r.x,r.y,r.width,r.height])})()';
   const a=await aur.evaluate(code=>{const e=window.__ENGINE__,start=performance.now();const raw=e.scriptRuntime.evalScript(code,'lab-stress.js');e.flushLayout();e.paint();return {raw,ms:performance.now()-start}},code);
   const b=await ref.evaluate(code=>{const start=performance.now();const raw=(0,eval)(code);return {raw,ms:performance.now()-start}},code);
   const expected=[w/2,0,w/2,40];
   let av,bv;try{av=JSON.parse(a.raw)}catch{}try{bv=JSON.parse(b.raw)}catch{}
   const geom=v=>Array.isArray(v)&&v.length===4&&v.every((x,j)=>typeof x==='number'&&Math.abs(x-expected[j])<=0.5);
   const frame={step:i,width:w,expected,actual:av??null,reference:bv??null,geometryActual:geom(av),geometryReference:geom(bv),actualMs:a.ms,referenceMs:b.ms};
   actualTimes.push(a.ms);referenceTimes.push(b.ms);
   if(t.captureSteps.includes(i)){
    const at=await captureAur(aur);
    await ref.send('Page.bringToFront');
    await ref.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const ct=PNG.sync.read(await ref.screenshot());
    const d=exactDiff(at,ct),x=Math.floor(w*.75),y=20;
    frame.visual={changed:d.changed,pixels:viewport.width*viewport.height,expected:rgb,actual:samples(at,x,y),reference:samples(ct,x,y),outsideActual:samples(at,300,100),outsideReference:samples(ct,300,100)};
    frame.visual.referenceValid=equal(frame.visual.reference,rgb)&&equal(frame.visual.outsideReference,[255,255,255,255]);
    frame.visual.actualValid=equal(frame.visual.actual,rgb)&&equal(frame.visual.outsideActual,[255,255,255,255])&&d.changed===0;
    paths['auroraStep'+i]=savePNG('step-'+i+'-aurora',at);
    paths['chromiumStep'+i]=savePNG('step-'+i+'-chromium',ct);
    paths['diffStep'+i]=savePNG('step-'+i+'-diff',d.diff);
   }
   frames.push(frame);
   Object.assign(result,{frames:[...frames],paths:{...paths}});
   writeFileSync(join(out,id+'.json'),JSON.stringify(result,null,2));
  }
  const referenceValid=frames.every(f=>f.geometryReference&&(!f.visual||f.visual.referenceValid));
  const actualValid=frames.every(f=>f.geometryActual&&(!f.visual||f.visual.actualValid));
  Object.assign(result,{frames,paths,status:!referenceValid?'blocked':actualValid?'passed':'failed',stress:{steps:t.steps,captures:t.captureSteps.length,actualTimes,referenceTimes,scope:'Aurora mutation + synchronous layout + paint; Chromium mutation + forced geometry only; timings NOT equivalent compositor benchmarks'}});
 }else if(t.kind==='wpt-infra'){
  const paths={},edges=[],samples={};
  const nativeCapture=async()=>{await ref.send('Page.bringToFront');await ref.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));return PNG.sync.read(await ref.screenshot())};
  const waitReady=async(side)=>{
   const isAur=side==='actual',evalFn=code=>isAur?aurEval(aur,code):ref.evaluate(code);
   if(!isAur){await ref.send('Page.bringToFront');await ref.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})}
   if(t.wait){
    const before=await evalFn('document.documentElement.classList.contains("reftest-wait")');
    await evalFn('document.documentElement.dispatchEvent(new Event("TestRendered",{bubbles:true})); true');
    let complete=false;
    for(let i=0;i<160;i++){if(await evalFn('!document.documentElement.classList.contains("reftest-wait")')===true){complete=true;break}await new Promise(r=>setTimeout(r,50))}
    samples[side]={before,complete};
    if(!complete)throw Error(side+' reftest-wait did not complete');
   }
  };
  await waitReady('reference');const ct=await nativeCapture();
  await waitReady('actual');const at=await captureAur(aur);
  paths.auroraTest=savePNG('aurora-test',at);paths.chromiumTest=savePNG('chromium-test',ct);
  for(const [i,l] of t.refs.entries()){
   const u=base+'/lab-fixtures/upstream/wpt/'+l.url;
   phase='infra reference '+i;
   await navigate(ref,u);const cb=await nativeCapture();
   await navigate(aur,aurUrl(u));await aur.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000});
   const ident=await aur.evaluate(()=>({url:window.__ENGINE__.currentUrl,viewport:window.__ENGINE__.viewport,dpr:window.__ENGINE__.dpr}));
   if(ident.url!==u||ident.viewport.width!==viewport.width||ident.viewport.height!==viewport.height||ident.dpr!==1)throw Error('reference identity mismatch '+u);
   const ab=await captureAur(aur),{diff:ad,...am}=pixelMetrics(at,ab),{diff:cd,...cm}=pixelMetrics(ct,cb);
   const png=d=>{const p=new PNG({width:viewport.width,height:viewport.height});p.data=Buffer.from(d);return p};
   paths['auroraRef'+i]=savePNG('aurora-reference-'+i,ab);paths['chromiumRef'+i]=savePNG('chromium-reference-'+i,cb);
   paths['auroraDiff'+i]=savePNG('aurora-diff-'+i,png(ad));paths['chromiumDiff'+i]=savePNG('chromium-diff-'+i,png(cd));
   edges.push({rel:l.rel,url:l.url,source:l.source,tolerance:l.tolerance,actual:{...am,equal:infraWithin(am,l.tolerance)},reference:{...cm,equal:infraWithin(cm,l.tolerance)}});
   Object.assign(result,{paths,edges,samples});writeFileSync(join(out,id+'.json'),JSON.stringify(result,null,2));
  }
  const actual=infraVerdict(edges.map(e=>({rel:e.rel,equal:e.actual.equal}))),reference=infraVerdict(edges.map(e=>({rel:e.rel,equal:e.reference.equal})));
  Object.assign(result,{paths,edges,samples,expectedVerdict:t.expectedVerdict,actualVerdict:actual,referenceVerdict:reference,status:reference!==t.expectedVerdict?'blocked':actual===t.expectedVerdict?'passed':'failed',blockKind:reference!==t.expectedVerdict?'infrastructure':undefined});
 }else if(t.kind==='reftest-recursive'){
  const order=graphOrder(t.root,t.nodes),images={},paths={},edges=[];
  for(const key of order){
   const u=base+'/lab-fixtures/'+t.prefix+key+'.html';
   phase='recursive '+key+' native navigation';await navigate(ref,u);
   await ref.send('Page.bringToFront');
   await ref.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const native=PNG.sync.read(await ref.screenshot());
   phase='recursive '+key+' Aurora navigation';await navigate(aur,aurUrl(u));
   await aur.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000});
   const ident=await aur.evaluate(()=>({url:window.__ENGINE__.currentUrl,viewport:window.__ENGINE__.viewport,dpr:window.__ENGINE__.dpr}));
   if(ident.url!==u||ident.viewport.width!==viewport.width||ident.viewport.height!==viewport.height||ident.dpr!==1)throw Error('recursive identity mismatch '+key);
   const actual=await captureAur(aur);
   const color=t.nodes[key].color.slice(1).match(/../g).map(x=>parseInt(x,16)).concat(255);
   const sample=p=>[...p.data.subarray((50*p.width+50)*4,(50*p.width+50)*4+4)];
   images[key]={actual,native,actualValid:equal(sample(actual),color),nativeValid:equal(sample(native),color)};
   paths['aurora-'+key]=savePNG('aurora-'+key,actual);paths['chromium-'+key]=savePNG('chromium-'+key,native);
   Object.assign(result,{paths,visited:Object.keys(images),phase});writeFileSync(join(out,id+'.json'),JSON.stringify(result,null,2));
  }
  for(const key of order)for(const link of t.nodes[key].links){
   const a=exactDiff(images[key].actual,images[link.to].actual),b=exactDiff(images[key].native,images[link.to].native);
   edges.push({from:key,to:link.to,rel:link.rel,actualChanged:a.changed,referenceChanged:b.changed});
   paths['aurora-diff-'+key+'-'+link.to]=savePNG('aurora-diff-'+key+'-'+link.to,a.diff);
   paths['chromium-diff-'+key+'-'+link.to]=savePNG('chromium-diff-'+key+'-'+link.to,b.diff);
  }
  const evaluate=side=>evaluateGraph(t.root,t.nodes,edges.map(e=>({...e,equal:e[side+'Changed']===0})));
  const actual=evaluate('actual'),reference=evaluate('reference');
  const referenceValid=reference.passed&&Object.values(images).every(x=>x.nativeValid);
  const actualValid=actual.passed&&Object.values(images).every(x=>x.actualValid);
  Object.assign(result,{paths,edges,actual,reference,referenceValid,actualValid,status:!referenceValid?'blocked':actualValid?'passed':'failed',visited:order});
 }else if(t.kind==='reftest-wait-reviewed'){
  const paths={},states={};
  const inspect='JSON.stringify({waiting:document.documentElement.classList.contains("reftest-wait"),viewBoxes:'+JSON.stringify(t.waitState.ids)+'.map(id=>document.getElementById(id)?.getAttribute("viewBox")??null)})';
  async function waitOfficial(side){
   const page=side==='actual'?aur:ref;
   await page.send('Page.bringToFront');
   const evalFn=code=>side==='actual'?aurEval(page,code):page.evaluate(code);
   let state=null,error=null;
   for(let i=0;i<120;i++){
    try{state=JSON.parse(await evalFn(inspect));if(state?.waiting===false&&state.viewBoxes?.length===t.waitState.ids.length&&state.viewBoxes.every(v=>v===t.waitState.viewBox))return {ready:true,state,polls:i+1};}
    catch(e){error=String(e);}
    await new Promise(r=>setTimeout(r,50));
   }
   return {ready:false,state,error,polls:120};
  }
  const nativeCapture=async()=>{await ref.send('Page.bringToFront');await ref.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));return PNG.sync.read(await ref.screenshot())};
  phase='official native readiness';states.reference=await waitOfficial('reference');
  const nt=await nativeCapture();
  phase='official Aurora readiness';states.actual=await waitOfficial('actual');
  const at=await captureAur(aur);
  paths.chromiumTest=savePNG('chromium-test',nt);paths.auroraTest=savePNG('aurora-test',at);
  // Fresh full navigation for the static reference, avoiding stale guest realm.
  const u=base+'/lab-fixtures/'+t.referenceFixture;
  phase='official native reference';await navigate(ref,u);const nr=await nativeCapture();
  phase='official Aurora reference';await navigate(aur,aurUrl(u));await aur.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000});
  const ident=await aur.evaluate(()=>({url:window.__ENGINE__.currentUrl,viewport:window.__ENGINE__.viewport,dpr:window.__ENGINE__.dpr}));
  if(ident.url!==u||ident.viewport.width!==viewport.width||ident.viewport.height!==viewport.height||ident.dpr!==1)throw Error('reference identity mismatch');
  const ar=await captureAur(aur),nd=exactDiff(nt,nr),ad=exactDiff(at,ar);
  paths.chromiumReference=savePNG('chromium-reference',nr);paths.auroraReference=savePNG('aurora-reference',ar);paths.chromiumDiff=savePNG('chromium-diff',nd.diff);paths.auroraDiff=savePNG('aurora-diff',ad.diff);
  const ink=p=>{let n=0;for(let i=0;i<p.data.length;i+=4)if(p.data[i]!==255||p.data[i+1]!==255||p.data[i+2]!==255)n++;return n};
  const reference={ready:states.reference,changed:nd.changed,ink:[ink(nt),ink(nr)]},actual={ready:states.actual,changed:ad.changed,ink:[ink(at),ink(ar)]};
  const valid=r=>r.ready.ready&&r.changed===0&&r.ink.every(n=>n>20);
  const referenceValid=valid(reference),actualValid=valid(actual);
  Object.assign(result,{reference,actual,paths,referenceValid,actualValid,status:!referenceValid?'blocked':actualValid?'passed':'failed',blockKind:!referenceValid?'reference':undefined,reason:!referenceValid?'native official readiness or exact visual oracle failed':!actual.ready.ready?'guest did not signal official readiness or update all viewBoxes':undefined});
 }else if(t.kind==='reftest-graph'){
  // Reuse the two independent targets after complete top-level navigation:
  // each reviewed fixture is static, has no storage/script state, and every
  // Aurora identity is checked. Avoid accumulating four extra CDP targets.
  const stages=[];
  const checkpoint=()=>writeFileSync(join(out,id+'-progress.json'),JSON.stringify({id,phase,stages},null,2));
  async function step(label,fn,timeout=12000){
   phase=label;const at=performance.now();console.log(id,label);checkpoint();
   let timer;
   try{
    const value=await Promise.race([fn(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('CDP phase deadline: '+label)),timeout)})]);
    stages.push({label,ms:Math.round(performance.now()-at),status:'completed'});checkpoint();return value;
   }catch(e){stages.push({label,ms:Math.round(performance.now()-at),status:'blocked',error:String(e)});checkpoint();throw e;}
   finally{clearTimeout(timer)}
  }
  const at=await step('capture Aurora test',()=>captureAur(aur));
  async function captureNative(label){
   await step(label+' bring to front',()=>ref.send('Page.bringToFront'));
   // Wait two frames in the foreground before requesting the compositor image.
   await step(label+' foreground frames',()=>ref.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))),5000);
   return step(label+' capture',async()=>PNG.sync.read(await ref.screenshot()),18000);
  }
  const ct=await captureNative('Chromium test');
  const paths={auroraTest:savePNG('aurora-test',at),chromiumTest:savePNG('chromium-test',ct)};
  const edges=[];
  for(const [i,link] of t.refs.entries()){
   const refUrl=base+'/lab-fixtures/'+link.fixture;
   await step('reference '+i+' Chromium navigate',()=>navigate(ref,refUrl));
   await step('reference '+i+' Aurora navigate',()=>navigate(aur,aurUrl(refUrl)));
   await step('reference '+i+' Aurora ready',()=>aur.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000}),15000);
   const identity=await step('reference '+i+' Aurora identity',()=>aur.evaluate(()=>({url:window.__ENGINE__.currentUrl,viewport:window.__ENGINE__.viewport,dpr:window.__ENGINE__.dpr})));
   if(identity.url!==refUrl||identity.viewport.width!==viewport.width||identity.viewport.height!==viewport.height||identity.dpr!==1)throw Error('graph reference engine identity mismatch');
   const ab=await step('reference '+i+' Aurora capture',()=>captureAur(aur));
   const cb=await captureNative('reference '+i+' Chromium');
   const {diff:ad,...am}=pixelMetrics(at,ab),{diff:cd,...cm}=pixelMetrics(ct,cb);
   const png=d=>{const p=new PNG({width:viewport.width,height:viewport.height});p.data=Buffer.from(d);return p};
   paths['auroraRef'+i]=savePNG('aurora-reference-'+i,ab);
   paths['auroraDiff'+i]=savePNG('aurora-diff-'+i,png(ad));
   paths['chromiumRef'+i]=savePNG('chromium-reference-'+i,cb);
   paths['chromiumDiff'+i]=savePNG('chromium-diff-'+i,png(cd));
   edges.push({rel:link.rel,source:link.source,referenceIdentity:identity,actual:{...am,equal:within(am,t.tolerance)},reference:{...cm,equal:within(cm,t.tolerance)}});
   // Persist partial evidence, but do not report a pass until every edge ran.
   Object.assign(result,{paths:{...paths},edges:[...edges],stages:[...stages],tolerance:t.tolerance,guardMinNonWhitePixels:t.minInk});
   writeFileSync(join(out,id+'.json'),JSON.stringify(result,null,2));
  }
  const guard=side=>edges.every(e=>e[side].inkA>=t.minInk&&e[side].inkB>=t.minInk);
  const satisfied=side=>graphSatisfied(edges.map(e=>({rel:e.rel,equal:e[side].equal})));
  Object.assign(result,{paths,edges,stages,tolerance:t.tolerance,guardMinNonWhitePixels:t.minInk,referenceValid:guard('reference')&&satisfied('reference'),actualValid:guard('actual')&&satisfied('actual'),status:!guard('reference')||!satisfied('reference')?'blocked':guard('actual')&&satisfied('actual')?'passed':'failed'});
 }else if(t.kind==='reftest'){
  const refUrl=base+'/lab-fixtures/'+t.referenceFixture;
  const nr=await browser.newPage({viewport,deviceScaleFactor:1});
  const ar=await browser.newPage({viewport:{width:Math.max(1000,viewport.width+500),height:Math.max(700,viewport.height+180)},deviceScaleFactor:1});
  await configure(nr);await configure(ar);
  await navigate(nr,refUrl);await navigate(ar,aurUrl(refUrl));
  await ar.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000});
  const refIdentity=await ar.evaluate(()=>({url:window.__ENGINE__.currentUrl,viewport:window.__ENGINE__.viewport,dpr:window.__ENGINE__.dpr}));
  if(refIdentity.url!==refUrl||refIdentity.viewport.width!==viewport.width||refIdentity.viewport.height!==viewport.height||refIdentity.dpr!==1)throw Error('reference engine identity mismatch');
  const at=await captureAur(aur),ab=await captureAur(ar);
  const nativeCapture=async page=>{if(t.foreground){await page.send('Page.bringToFront');await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))}return PNG.sync.read(await page.screenshot())};
  const ct=await nativeCapture(ref),cb=await nativeCapture(nr);
  const ad=exactDiff(at,ab),cd=exactDiff(ct,cb);
  const green=p=>{const s=t.sentinel??{x:p.width-5,y:p.height-5,rgba:[0,128,0,255]};const i=(s.y*p.width+s.x)*4;return s.rgba.every((v,j)=>p.data[i+j]===v)};
  const paths={auroraTest:savePNG('aurora-test',at),auroraRef:savePNG('aurora-reference',ab),auroraDiff:savePNG('aurora-diff',ad.diff),chromiumTest:savePNG('chromium-test',ct),chromiumRef:savePNG('chromium-reference',cb),chromiumDiff:savePNG('chromium-diff',cd.diff)};
  const referenceValid=cd.changed===0&&green(ct)&&green(cb);
  Object.assign(result,{paths,auroraChanged:ad.changed,chromiumChanged:cd.changed,pixels:viewport.width*viewport.height,status:!referenceValid?'blocked':ad.changed===0&&green(at)&&green(ab)?'passed':'failed',referenceIdentity:refIdentity});
 }else if(t.visual){
  await aur.waitForTimeout(100);
  const data=await aur.evaluate(()=>{let e=window.__ENGINE__;e.flushLayout();e.paint();return e.canvas.toDataURL('image/png')});
  const a=PNG.sync.read(Buffer.from(data.split(',')[1],'base64'));
  const b=PNG.sync.read(await ref.screenshot());
  if(a.width!==viewport.width||a.height!==viewport.height||b.width!==a.width||b.height!==a.height)throw Error('unexpected screenshot dimensions');
  const diff=new PNG({width:a.width,height:a.height});
  const changed=pixelmatch(a.data,b.data,diff.data,a.width,a.height,{threshold:0.1,includeAA:true});
  const sample=(p,x,y)=>[...p.data.subarray((y*p.width+x)*4,(y*p.width+x)*4+4)];
  const samples=t.samples.map(([x,y,expected])=>({x,y,expected,actual:sample(a,x,y),reference:sample(b,x,y)}));
  const paths={actual:id+'-aurora.png',reference:id+'-chromium.png',diff:id+'-diff.png'};
  for(const [key,p] of Object.entries({actual:a,reference:b,diff}))writeFileSync(join(out,paths[key]),PNG.sync.write(p));
  const fraction=changed/(a.width*a.height),valid=samples.every(s=>equal(s.reference,s.expected));
  Object.assign(result,{status:!valid?'blocked':fraction<=0.01&&samples.every(s=>equal(s.actual,s.expected))?'passed':'failed',samples,changed,pixels:a.width*a.height,fraction,threshold:0.01,paths});
 }else{
  const reference=await safe(()=>runProbe(code=>ref.evaluate(code)));
  const actual=await safe(()=>runProbe(code=>aur.evaluate(code=>window.__ENGINE__.scriptRuntime.evalScript(code,'conformance-lab.js'),code)));
  const referenceValid=!reference.error&&(t.referenceOnly?Array.isArray(reference.value)&&reference.value.length===3&&reference.value[1]?.[0]===100&&equal(reference.value[0],reference.value[2]):equal(reference.value,t.expected));
  const expected=t.referenceOnly?reference.value:t.control?t.wrongExpected:t.expected;
  Object.assign(result,{reference,actual,expected,status:!referenceValid?'blocked':!actual.error&&equal(actual.value,expected)&&(!t.control?equal(actual.value,reference.value):true)?'passed':'failed'});
 }
 if(t.afterVisual){
  const a=await captureAur(aur);
  await ref.send('Page.bringToFront');
  await ref.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const b=PNG.sync.read(await ref.screenshot());
  const {changed,diff}=exactDiff(a,b);
  const sample=(p,x,y)=>[...p.data.subarray((y*p.width+x)*4,(y*p.width+x)*4+4)];
  const samples=t.afterVisual.samples.map(([x,y,expected])=>({x,y,expected,actual:sample(a,x,y),reference:sample(b,x,y)}));
  const refValid=samples.every(s=>equal(s.reference,s.expected)),actualValid=samples.every(s=>equal(s.actual,s.expected))&&(t.afterVisual.exact===false||changed===0);
  result.probeStatus=result.status;
  result.afterVisual={samples,changed,pixels:a.width*a.height,referenceValid:refValid,actualValid};
  result.paths={actual:savePNG('aurora',a),reference:savePNG('chromium',b),diff:savePNG('diff',diff)};
  if(!refValid){result.status='blocked';result.blockKind='infrastructure';result.reason='dynamic visual reference did not satisfy independent samples';}
  else if(result.status==='passed'&&!actualValid)result.status='failed';
 }
 if(process.env.LAB_MEASURE==='1'&&result.status==='passed'&&['es-map','css-selector','layout-grid'].includes(id)){
  const iterations=id==='es-map'?1000:200;
  const expected=JSON.stringify(t.expected);
  const code='(()=>{let count=0;for(let i=0;i<'+iterations+';i++){if(JSON.stringify(('+t.expression+'))==='+JSON.stringify(expected)+')count++;}return count})()';
  const measure=async(page,aurora)=>page.evaluate(({code,aurora})=>{
   const start=performance.now();
   const count=aurora?window.__ENGINE__.scriptRuntime.evalScript(code,'lab-perf.js'):(0,eval)(code);
   return {ms:performance.now()-start,count};
  },{code,aurora});
  try{
   const warmup={actual:await measure(aur,true),reference:await measure(ref,false)};
   const actual=[],reference=[];
   for(let i=0;i<5;i++){
    if(i%2){reference.push(await measure(ref,false));actual.push(await measure(aur,true))}
    else{actual.push(await measure(aur,true));reference.push(await measure(ref,false))}
   }
   const all=[warmup.actual,warmup.reference,...actual,...reference];
   result.measurement={iterations,warmup,actual,reference,valid:all.every(x=>x.count===iterations&&Number.isFinite(x.ms)&&x.ms>=0),scope:'warm repeated query/eval including guest bridge; no CDP or startup time'};
  }catch(e){result.measurement={valid:false,error:String(e)}}
 }
 }catch(e){
 Object.assign(result,{status:'blocked',phase,error:String(e)});
 if(aur){try{const state=await Promise.race([aur.evaluate(()=>({href:location.href,ready:document.readyState,engine:window.__ENGINE__?{status:window.__ENGINE__.status,ready:window.__ENGINE__.ready,loadError:window.__ENGINE__.loadError}:null,body:document.body?.innerText?.slice(0,500)})),new Promise(resolve=>setTimeout(()=>resolve({timeout:true}),1000))]);result.bootState=state}catch(err){result.diagnosticError=String(err)}}
 }finally{
 result.diagnostics=diagnostics;result.probeDurationMs=Math.round(performance.now()-start);
 const path=join(out,id+'.json');
 writeFileSync(path,JSON.stringify(result,null,2));
 if(browser)try{await browser.close()}catch(e){result.cleanupError=String(e);writeFileSync(path,JSON.stringify(result,null,2));}
 }
