import pw from '../tests/cdp.mjs';
import {cases} from './cases.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import pixelmatch from 'pixelmatch';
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
 browser=await pw.chromium.launch({args:['--disable-background-networking','--disable-component-update','--no-first-run']});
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
  const evalSuite=async evalFn=>{
   for(const h of t.harness){if(await evalFn(h+'\n;'+JSON.stringify(marker))!==marker)return {harness:false};}
   const code=(t.strict?'"use strict";\n':'')+t.code+'\n;'+JSON.stringify(marker);
   const run=await safe(()=>evalFn(code));
   return {harness:true,completed:run.value===marker,error:run.error};
  };
  const reference=await safe(()=>evalSuite(code=>ref.evaluate(code)));
  const actual=await safe(()=>evalSuite(code=>aurEval(aur,code)));
  Object.assign(result,{strict:t.strict,reference,actual,status:!reference.value?.completed||!actual.value?.harness?'blocked':actual.value.completed?'passed':'failed'});
 }else if(t.kind==='reftest'){
  const refUrl=base+'/lab-fixtures/'+t.referenceFixture;
  const nr=await browser.newPage({viewport,deviceScaleFactor:1});
  const ar=await browser.newPage({viewport:{width:Math.max(1000,viewport.width+500),height:Math.max(700,viewport.height+180)},deviceScaleFactor:1});
  await configure(nr);await configure(ar);
  await navigate(nr,refUrl);await navigate(ar,aurUrl(refUrl));
  await ar.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000});
  const refIdentity=await ar.evaluate(()=>({url:window.__ENGINE__.currentUrl,viewport:window.__ENGINE__.viewport,dpr:window.__ENGINE__.dpr}));
  if(refIdentity.url!==refUrl||refIdentity.viewport.width!==viewport.width||refIdentity.viewport.height!==viewport.height||refIdentity.dpr!==1)throw Error('reference engine identity mismatch');
  const at=await captureAur(aur),ab=await captureAur(ar),ct=PNG.sync.read(await ref.screenshot()),cb=PNG.sync.read(await nr.screenshot());
  const ad=exactDiff(at,ab),cd=exactDiff(ct,cb);
  const green=p=>{const i=((p.height-5)*p.width+p.width-5)*4;return [0,128,0,255].every((v,j)=>p.data[i+j]===v)};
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
 }catch(e){
 Object.assign(result,{status:'blocked',phase,error:String(e)});
 if(aur){try{const state=await Promise.race([aur.evaluate(()=>({href:location.href,ready:document.readyState,engine:window.__ENGINE__?{status:window.__ENGINE__.status,ready:window.__ENGINE__.ready,loadError:window.__ENGINE__.loadError}:null,body:document.body?.innerText?.slice(0,500)})),new Promise(resolve=>setTimeout(()=>resolve({timeout:true}),1000))]);result.bootState=state}catch(err){result.diagnosticError=String(err)}}
 }finally{
 result.diagnostics=diagnostics;result.probeDurationMs=Math.round(performance.now()-start);
 const path=join(out,id+'.json');
 writeFileSync(path,JSON.stringify(result,null,2));
 if(browser)try{await browser.close()}catch(e){result.cleanupError=String(e);writeFileSync(path,JSON.stringify(result,null,2));}
 }
