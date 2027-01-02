import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {PNG} from 'pngjs';
import pw from './cdp.mjs';

const before=process.env.BASE_BEFORE,after=process.env.BASE_URL,out=process.argv[2];
assert(before&&after&&out);fs.mkdirSync(out,{recursive:true});
const authored=Array.from({length:60},(_,i)=>`[data-name-${i}="x"]{margin-left:${i%5}px}`).join('')+
  Array.from({length:140},(_,i)=>`[data-index="${i%17}"][data-kind="k${i%7}"]{border-left:${i%4}px solid rgb(${i%255},3,33);padding-left:${i%4}px}`).join('');
const html=`<!doctype html><style id="rules">
html,body{margin:0;background:white;color:black;font:16px sans-serif}
.outer{width:240px;height:180px;container-type:size;container-name:outer;--token:yes}
.inner{width:180px;container-type:inline-size;container-name:inner}
.target{position:relative;display:block;width:30px;height:12px;background-color:#a22;border-left:0 solid black;padding-left:0}
@container outer (width > 200px){.target{width:40px;background-color:#484}}
@container outer not (width > 200px){.target{width:18px;background-color:#22a}}
@container outer style(--token: yes){.target{border-left-width:2px}}
@container outer (width > 200px) and style(--token: yes){.target{height:20px}}
@container inner (inline-size > 100px){.target{padding-left:4px}}
@container missing not (width > 0px){.target{border-left-width:99px}}
.cards{position:absolute;top:200px;left:12px;width:560px;display:grid;grid-template-columns:repeat(8,64px);gap:4px}
.card{position:relative;width:60px;height:23px;background:#ccd;box-sizing:border-box}
[data-kind="k1"]::before{content:"";position:absolute;left:1px;top:1px;width:12px;height:10px;background:#b20}
[data-kind="k2"]::after{content:"";position:absolute;right:2px;bottom:2px;width:15px;height:9px;background:#296}
[data-kind="K1" i]{background:#aca}
[data-kind="k1"] + [data-kind="k2"]{background:#aa8}
${authored}
</style><main id="outer" class="outer"><div id="inner" class="inner"><div id="target" class="target"></div></div></main><section class="cards">${Array.from({length:40},(_,i)=>`<div class="card" id="c${i}" data-index="${i%17}" data-kind="k${i%7}"></div>`).join('')}</section><script>void 0</script>`;
const mutations=[
 "document.getElementById('outer').style.setProperty('width','80px');document.getElementById('outer').style.setProperty('--token','no');",
 "document.getElementById('inner').style.setProperty('width','70px');document.getElementById('c1').setAttribute('data-kind','k2');document.getElementById('c2').setAttribute('data-index','15');",
 "document.getElementById('outer').style.setProperty('width','260px');document.getElementById('outer').style.setProperty('--token','yes');document.getElementById('inner').style.setProperty('width','190px');document.getElementById('c3').setAttribute('data-kind','k1');"
];
const collect=`JSON.stringify(['target','c1','c2','c3'].map(id=>{let e=document.getElementById(id),r=e.getBoundingClientRect(),s=getComputedStyle(e);return [id,r.x,r.y,r.width,r.height,s.backgroundColor,s.borderLeftWidth,s.paddingLeft]}))`;
const browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
async function open(base){
 const p=await browser.newPage({viewport:{width:640,height:400},deviceScaleFactor:1});
 const fixture=base+'/owned-shared-perf-fixture.html';
 await p.send('Fetch.enable',{patterns:[{urlPattern:fixture}]});
 const fulfilled=new Promise(resolve=>p.on('Fetch.requestPaused',event=>resolve(p.send('Fetch.fulfillRequest',{requestId:event.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(html).toString('base64')}))));
 await p.goto(base+'/?doc='+encodeURIComponent(fixture)+'&vw=640&vh=400',{waitUntil:'domcontentloaded',timeout:30000});
 await fulfilled;await p.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
 await p.evaluate(async()=>{if(!await window.__ENGINE__.ensureScriptRuntime())throw Error('explicit tooling runtime missing')});
 return p;
}
async function sample(p,mutation){
 return await p.evaluate(({mutation,collect})=>{
  const e=window.__ENGINE__;if(mutation)e.scriptRuntime.evalScript(mutation);
  e.flushLayout();e.paint();
  return {geometry:JSON.parse(e.scriptRuntime.evalScript(collect)),png:e.canvas.toDataURL('image/png').split(',')[1]};
 },{mutation,collect});
}
try{
 const a=await open(before),b=await open(after);let last=null;const report=[];
 for(let step=0;step<=mutations.length;step++){
  const x=await sample(a,mutations[step-1]??''),y=await sample(b,mutations[step-1]??'');
  assert.deepEqual(y.geometry,x.geometry,'computed style and geometry state '+step);
  const xb=Buffer.from(x.png,'base64'),yb=Buffer.from(y.png,'base64'),xp=PNG.sync.read(xb),yp=PNG.sync.read(yb);
  assert.equal(xp.width,640);assert.equal(xp.height,400);assert.equal(yp.width,xp.width);assert.equal(yp.height,xp.height);
  assert(xp.data.equals(yp.data),'actual native-independent Canvas pixels differ at state '+step);
  if(last)assert(!last.equals(xp.data),'fixture mutation did not change visible output at state '+step);last=xp.data;
  fs.writeFileSync(path.join(out,'before-'+step+'.png'),xb);fs.writeFileSync(path.join(out,'after-'+step+'.png'),yb);
  report.push({step,geometry:y.geometry,exactPixels:xp.width*xp.height});
 }
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
 console.log('SHARED_WEB_PERFORMANCE_PIXELS',JSON.stringify({states:report.length,exactPixels:report.reduce((n,x)=>n+x.exactPixels,0),geometry:true,actualCanvas:true}));
}finally{await browser.close();}
