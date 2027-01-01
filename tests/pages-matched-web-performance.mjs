import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {cpus,totalmem,release,arch} from 'node:os';
import {performance} from 'node:perf_hooks';
import {execFileSync} from 'node:child_process';
import {PNG} from 'pngjs';
import pw from './cdp.mjs';
const guest={width:640,height:480},shell={width:1280,height:900},prefix='/webrender-engine/';
const root=resolve('dist'),out='artifacts/matched-web-performance';
await mkdir(out,{recursive:true});
const fixture=(n,kind)=>'<!doctype html><meta charset=utf-8><style>html,body{margin:0;background:#fff;color-scheme:light}#marker{position:absolute;top:0;left:0;width:32px;height:32px;background:#ef1234}main{position:absolute;top:48px;left:16px;width:608px;'+(kind==='grid'?'display:grid;grid-template-columns:repeat(8,1fr);gap:4px':'display:flex;flex-wrap:wrap;gap:4px')+'}.cell{box-sizing:border-box;width:'+(kind==='grid'?'72':'72')+'px;height:26px;background:#2868ac;border:2px solid #17243b}.cell:nth-child(3n){background:#77b255}</style><div id=marker></div><main>'+Array.from({length:n},()=>'<div class=cell></div>').join('')+'</main>';
const cases=[
 {name:'search-form',path:prefix+'target-sites/search-compatibility.html',marker:'search-title'},
 {name:'flex-48',path:prefix+'benchmark/flex-48.html',marker:'marker',markup:fixture(48,'flex')},
 {name:'grid-128',path:prefix+'benchmark/grid-128.html',marker:'marker',markup:fixture(128,'grid')},
];
const byPath=new Map(cases.filter(x=>x.markup).map(x=>[x.path,x.markup]));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
 try{const p=new URL(req.url,'http://localhost').pathname;
 if(byPath.has(p)){res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});return res.end(byPath.get(p))}
 if(!p.startsWith(prefix)){res.writeHead(404);return res.end()}
 const f=resolve(root,p.slice(prefix.length)||'index.html');if(!f.startsWith(root+'/')){res.writeHead(403);return res.end()}
 const data=await readFile(f);res.writeHead(200,{'Content-Type':mime[extname(f)]||'application/octet-stream','Cache-Control':f.endsWith('.html')?'no-store':'public,max-age=300'});res.end(data);
 }catch{res.writeHead(404);res.end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port,rows=[],visual=[];
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const launch=()=>pw.chromium.launch({startupTimeoutMs:45000});
let seq=0;
async function sample(browser,page,test,mode,state,rep,startupMs=null){
 const target=base+test.path+'?rep='+seq++;
 const url=mode==='aurora'?base+prefix+'?doc='+encodeURIComponent(target)+'&vw='+guest.width+'&vh='+guest.height:target;
 const began=performance.now();
 await page.send('Page.navigate',{url});
 let evidence;
 for(let i=0;i<3000;i++){
  evidence=await page.evaluate(({mode,target,marker})=>{
   if(mode==='aurora'){
    const e=window.__ENGINE__;
    return e?.ready&&e.currentUrl===target&&e.document?.getElementById(marker)&&e.rootBox&&e.canvas?{width:e.viewport.width,height:e.viewport.height,canvasWidth:e.canvas.width,canvasHeight:e.canvas.height,boxCount:e.paintEngine?.stats?.boxes??null}:null;
   }
   return location.href===target&&document.readyState==='complete'&&document.getElementById(marker)?{width:innerWidth,height:innerHeight}:null;
  },{mode,target,marker:test.marker}).catch(()=>null);
  if(evidence)break;
  if(performance.now()-began>30000)throw Error('readiness timeout '+mode+' '+test.name+' '+url);
  await pause(5);
 }
 assert.ok(evidence,'readiness evidence');assert.equal(evidence.width,guest.width);assert.equal(evidence.height,guest.height);
 const readyMs=performance.now()-began;
 // Same post-ready frame opportunity, not actual display presentation timing.
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const frameOpportunityMs=performance.now()-began;
 if(state!=='warmup')rows.push({case:test.name,mode,state,rep,startupMs,readyMs,frameOpportunityMs,evidence});
 return {readyMs,frameOpportunityMs};
}
async function capture(page,test,mode){
 const png=mode==='aurora'?Buffer.from(await page.evaluate(()=>window.__ENGINE__.canvas.toDataURL().split(',')[1]),'base64'):await page.screenshot();
 await writeFile(out+'/'+test.name+'-'+mode+'.png',png);return PNG.sync.read(png);
}
try{
 for(const test of cases){
  // Paired order alternates on every repetition. Each cold sample has its own profile.
  for(let i=0;i<6;i++)for(const mode of i%2?['aurora','chromium']:['chromium','aurora']){
   const t=performance.now(),browser=await launch(),startupMs=performance.now()-t;
   try{const page=await browser.newPage({viewport:mode==='aurora'?shell:guest});await sample(browser,page,test,mode,'cold',i,startupMs)}
   finally{await browser.close()}
  }
  const browsers={},pages={};
  try{
   for(const mode of ['chromium','aurora']){browsers[mode]=await launch();pages[mode]=await browsers[mode].newPage({viewport:mode==='aurora'?shell:guest});for(let w=0;w<3;w++)await sample(browsers[mode],pages[mode],test,mode,'warmup',w)}
   for(let i=0;i<20;i++)for(const mode of i%2?['aurora','chromium']:['chromium','aurora'])await sample(browsers[mode],pages[mode],test,mode,'warm',i);
   const native=await capture(pages.chromium,test,'chromium'),aurora=await capture(pages.aurora,test,'aurora');
   assert.equal(native.width,guest.width);assert.equal(native.height,guest.height);assert.equal(aurora.width,guest.width);assert.equal(aurora.height,guest.height);
   let changed=0,exact=0;for(let p=0;p<native.data.length;p+=4){let d=0;for(let c=0;c<4;c++)d=Math.max(d,Math.abs(native.data[p+c]-aurora.data[p+c]));if(d>16)changed++;if(d===0)exact++}
   if(test.markup){const p=4*(8*guest.width+8);for(const img of [native,aurora])assert.deepEqual([...img.data.subarray(p,p+4)],[239,18,52,255])}
   visual.push({case:test.name,pixels:guest.width*guest.height,exact,changedOver16:changed,changedOver16Percent:100*changed/(guest.width*guest.height)});
  }finally{for(const browser of Object.values(browsers))await browser.close()}
 }
 const stats=a=>{const s=[...a].sort((x,y)=>x-y);return {n:s.length,median:s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2,p95:s[Math.ceil(s.length*.95)-1],min:s[0],max:s.at(-1)}};
 const summary=[];
 for(const test of cases)for(const state of ['cold','warm'])for(const mode of ['chromium','aurora']){
 const group=rows.filter(r=>r.case===test.name&&r.state===state&&r.mode===mode);
 summary.push({case:test.name,state,mode,readyMs:stats(group.map(r=>r.readyMs)),frameOpportunityMs:stats(group.map(r=>r.frameOpportunityMs)),startupMs:state==='cold'?stats(group.map(r=>r.startupMs)):null})
 }
 const report={source:process.env.GITHUB_SHA,chromium:execFileSync(process.env.CHROMIUM_PATH,['--version'],{encoding:'utf8'}).trim(),host:{cpu:cpus()[0]?.model,logicalCPUs:cpus().length,ramBytes:totalmem(),kernel:release(),arch:arch()},guest,shell,method:'Headless same Chrome executable, disabled GPU per repository CDP default; loopback HTTP, static no guest scripting; 6 fresh profiles per case/condition (cold p95=max), 3 discarded warmups then 20 reloads per case/condition; alternating condition order. CDP Page.navigate to DOM marker + ready state (Aurora current doc + painted ready), polling <=5ms (+CDP); double RAF post-ready is an opportunity not GPU/display presentation. Aurora includes complete app shell navigation, not native desktop. No cross-browser claims. Screenshot equivalence reported separately. Browser startup separate.',visual,summary,rows};
 await writeFile(out+'/report.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify({source:report.source,host:report.host,chromium:report.chromium,visual,summary},null,2));
}finally{await new Promise(r=>server.close(r))}
