import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';

// Original synthetic assets: CSS switches across media-query breakpoints;
// test both data and network images without third-party site content.
const out='artifacts/adaptive-background';
await mkdir(out,{recursive:true});
const mode=process.env.AURORA_ADAPTIVE_EXPECT_BASELINE==='1'?'baseline':'candidate';
const colorPng=c=>{const p=new PNG({width:16,height:16});for(let i=0;i<p.data.length;i+=4)p.data.set(c,i);return PNG.sync.write(p);};
const dark=[20,33,61,255],red=[210,25,60,255],blue=[18,100,215,255],green=[25,175,85,255],yellow=[230,180,30,255],pink=[215,65,180,255];
const uri=c=>'data:image/png;base64,'+colorPng(c).toString('base64');
const narrowData=uri(red),wideData=uri(yellow);
const requests={};let held={};const released=new Set();
const assets={'/narrow.png':blue,'/wide.png':green,'/late.png':pink,'/shared.png':[100,75,205,255]};
const server=createServer((req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  if(path in assets){
    requests[path]=(requests[path]||0)+1;
    const send=()=>{if(res.destroyed)return;res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'});res.end(colorPng(assets[path]));};
    if(path==='/narrow.png'||released.has(path))send();else (held[path]??=[]).push(send);
    return;
  }
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><body style="margin:0"></body>');
});
const release=path=>{released.add(path);for(const fn of held[path]??[])fn();held[path]=[];};
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'AdaptiveBackgroundTest',target:'es2020',write:false,logLevel:'silent',
  plugins:[{name:'scripts-disabled',setup(builder){
    builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'adaptive-bg-test'}));
    builder.onLoad({filter:/.*/,namespace:'adaptive-bg-test'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('Page scripts disabled'); } }",loader:'js'}));
  }}]});
const html='<!doctype html><style>html,body{margin:0;background:#14213d}.box{position:absolute;top:4px;width:40px;height:40px;background-size:40px 40px;background-repeat:no-repeat}#a{left:4px;background-image:url("'+narrowData+'")}#b{left:60px;background-image:url(/narrow.png)}@media (min-width:220px){#a{background-image:url(/wide.png)}#b{background-image:url("'+wideData+'")}}@media (min-width:340px){#a{background-image:url(/late.png)}}</style><div id="a" class="box"></div><div id="b" class="box"></div>';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let browser;
const evidence={mode,states:{}};
try{
  browser=await pw.chromium.launch();const page=await browser.newPage({viewport:{width:400,height:120}});
  await page.goto(base);await page.evaluate(bundle.outputFiles[0].text);
  await page.evaluate(async({html,base})=>{
    const canvas=document.createElement('canvas');document.body.appendChild(canvas);
    const e=new globalThis.AdaptiveBackgroundTest.RenderEngine({canvas,viewport:{width:160,height:100},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
    globalThis.bgEngine=e;globalThis.events=0;globalThis.invalidations=0;
    e.on('resources-loaded',()=>globalThis.events++);
    const original=e.invalidate.bind(e); e.invalidate=(...args)=>{globalThis.invalidations++;return original(...args);};
    await e.loadDocument(html,base+'/fixture.html');
  },{html,base});
  const waitReady=urls=>page.waitForFunction(urls=>urls.every(u=>{const e=globalThis.bgEngine,r=e.resources.getCachedImage(e.resources.resolveUrl(u,e.baseUrl));return r?.complete&&r.naturalWidth>0}),urls,{timeout:10000});
  const state=()=>page.evaluate(()=>{
    const e=globalThis.bgEngine;e.flushLayout();e.paint();
    const ctx=e.canvas.getContext('2d'),a=e.document.getElementById('a'),b=e.document.getElementById('b');
    const actual=(el)=>el?el._computedStyle.backgroundImages.find(v=>v.type==='url')?.url:null;
    return {pixels:[[20,20],[76,20]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data)),
      urls:[actual(a),actual(b)],viewport:e.viewport.width,events:globalThis.events,invalidations:globalThis.invalidations,currentUrl:e.currentUrl,readyState:e.document.readyState};
  });
  const resize=width=>page.evaluate(w=>{const e=globalThis.bgEngine;e.setViewport(w,100);e.flushLayout();e.paint();},width);
  await waitReady([narrowData,'/narrow.png']);
  await page.waitForFunction(()=>globalThis.events===1,null,{timeout:10000});
  const first=await state();assert.deepEqual(first.pixels,[red,blue]);assert.equal(requests['/narrow.png'],1);evidence.states.initial=first;
  await resize(300);
  if(mode==='baseline'){
    await sleep(250);
    const missed=await state();assert.deepEqual(missed.pixels,[dark,dark]);assert.equal(requests['/wide.png']??0,0);
    assert.ok(missed.urls[0].endsWith('/wide.png'));assert.equal(missed.urls[1],wideData);
    evidence.states.wideMissing=missed;
    await resize(160);const back=await state();assert.deepEqual(back.pixels,[red,blue]);assert.equal(requests['/narrow.png'],1);evidence.states.back=back;
    await page.screenshot({path:out+'/baseline-restored-cache.png'});
  }else{
    // Wider data image should settle normally; held HTTP image still blank.
    await waitReady([wideData]);
    for(let i=0;i<100&&!requests['/wide.png'];i++)await sleep(25);
    assert.equal(requests['/wide.png'],1);
    const pending=await state();assert.deepEqual(pending.pixels,[dark,yellow]);evidence.states.widePending=pending;
    // Supersede the held resource with the original media query and release it.
    await resize(160);await sleep(50);const back=await state();assert.deepEqual(back.pixels,[red,blue]);
    evidence.states.back=back;release('/wide.png');await waitReady(['/wide.png']);await sleep(100);
    const stale=await state();assert.deepEqual(stale.pixels,[red,blue]);assert.equal(stale.events,1);
    assert.equal(stale.invalidations,back.invalidations,'superseded adaptive image must not invalidate inactive style');
    evidence.states.supersededSettled=stale;
    await resize(300);const cached=await state();assert.deepEqual(cached.pixels,[green,yellow]);assert.equal(requests['/wide.png'],1);assert.equal(requests['/narrow.png'],1);
    evidence.states.wideCached=cached;
    await resize(160);assert.deepEqual((await state()).pixels,[red,blue]);
    await resize(360);for(let i=0;i<100&&!requests['/late.png'];i++)await sleep(25);assert.equal(requests['/late.png'],1);
    // Replace the document while an adaptive-only HTTP request is held.
    await page.evaluate(async base=>{const e=globalThis.bgEngine;await e.loadDocument('<style>html,body{margin:0;background:#bada55}</style><p>Replacement</p>',base+'/replacement.html');},base);
    await page.waitForFunction(()=>globalThis.events===2,null,{timeout:10000});await sleep(50);
    const replacement=await state();release('/late.png');await waitReady(['/late.png']);await sleep(100);
    const after=await state();assert.deepEqual(after.pixels,replacement.pixels);assert.equal(after.currentUrl,base+'/replacement.html');assert.equal(after.events,2);
    assert.equal(after.invalidations,replacement.invalidations,'old adaptive request must not invalidate replacement document');
    assert.equal(after.readyState,'complete');evidence.states.replacementBefore=replacement;evidence.states.replacementAfter=after;
    // A normal caller joining a pending adaptive-only URL still receives the
    // original shared global settlement, with exactly one network request.
    const joined=await page.evaluate(base=>{const e=globalThis.bgEngine;const a=e.resources.loadImage(base+'/shared.png',false),b=e.resources.loadImage(base+'/shared.png');globalThis.shared=Promise.all([a,b]);return {same:a===b,invalidations:globalThis.invalidations};},base);
    assert.equal(joined.same,true);for(let i=0;i<100&&!requests['/shared.png'];i++)await sleep(25);
    assert.equal(requests['/shared.png'],1);release('/shared.png');
    const settled=await page.evaluate(async()=>{const [a,b]=await globalThis.shared;return {same:a===b,ready:a?.complete,invalidations:globalThis.invalidations};});
    assert.equal(settled.same,true);assert.equal(settled.ready,true);assert.equal(settled.invalidations,joined.invalidations+1);
    evidence.states.sharedSettlement={joined,settled};
    await page.screenshot({path:out+'/replacement-after-old-settlement.png'});
  }
  evidence.requests=requests;
  await writeFile(out+'/result.json',JSON.stringify(evidence,null,2)+'\n');
  console.log('ADAPTIVE_BACKGROUND_'+mode.toUpperCase(),JSON.stringify(evidence));
}finally{for(const path of Object.keys(assets))release(path);if(browser)await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
