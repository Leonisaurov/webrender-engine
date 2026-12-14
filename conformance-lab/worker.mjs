import pw from '../tests/cdp.mjs';
import {cases} from './cases.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import pixelmatch from 'pixelmatch';
const [id,out,base]=process.argv.slice(2);
const t=cases.find(c=>c.id===id);
const viewport={width:320,height:200};
let browser, result={id,status:'blocked'}, phase='browser startup';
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
 browser=await pw.chromium.launch({args:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']});
 const chrome=await browser.connection.send('Browser.getVersion');
 const ref=await browser.newPage({viewport,deviceScaleFactor:1});
 const aur=await browser.newPage({viewport:{width:1000,height:700},deviceScaleFactor:1});
 // Authored, static fixtures only. Block all page requests except the local origin.
 for(const page of [ref,aur]){
  page.on('Fetch.requestPaused',p=>{const u=new URL(p.request.url);const allowed=u.origin===base||u.protocol==='data:';page.send(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId:p.requestId}:{requestId:p.requestId,errorReason:'BlockedByClient'}).catch(()=>{});});
  await page.send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
 }
 const url=base+'/lab-fixtures/'+id+'.html';
 phase='reference navigation';
 await ref.goto(url); if(await ref.evaluate(()=>document.readyState)!=='complete')throw Error('reference not ready');
 phase='Aurora navigation';
 await aur.goto(base+'/?vw=320&vh=200&doc='+encodeURIComponent(url));
 await aur.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:12000});
 const identity=await aur.evaluate(()=>({url:window.__ENGINE__.currentUrl,viewport:window.__ENGINE__.viewport,dpr:window.__ENGINE__.dpr,quickjs:!!window.__ENGINE__.scriptRuntime}));
 if(identity.url!==url||identity.viewport.width!==320||identity.viewport.height!==200||identity.dpr!==1||!identity.quickjs)throw Error('unexpected engine identity: '+JSON.stringify(identity));
 result={id,chrome:chrome.product,identity,status:'blocked'};
 phase='probe';
 if(t.visual){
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
  const referenceValid=!reference.error&&equal(reference.value,t.expected);
  const expected=t.control?t.wrongExpected:t.expected;
  Object.assign(result,{reference,actual,expected,status:!referenceValid?'blocked':!actual.error&&equal(actual.value,expected)&&(!t.control?equal(actual.value,reference.value):true)?'passed':'failed'});
 }
}catch(e){Object.assign(result,{status:'blocked',phase,error:String(e)})}
finally{
 writeFileSync(join(out,id+'.json'),JSON.stringify(result,null,2));
 if(browser)await browser.close();
}
