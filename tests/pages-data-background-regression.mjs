import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';

// Original synthetic colors and geometry, no harvested website assets or CSS.
// Reproduce a missed pending CSS url() raster using real browser image decode,
// including data URI semicolons/commas, fallback declarations and layered gradients.
const out='artifacts/ddg-background-regression';
await mkdir(out,{recursive:true});
const solidPng=(r,g,b,w,h)=>{
  const png=new PNG({width:w,height:h});
  for(let i=0;i<png.data.length;i+=4)png.data.set([r,g,b,255],i);
  return 'data:image/png;base64,'+PNG.sync.write(png).toString('base64');
};
const fallback=solidPng(255,60,80,24,12);
const icon=solidPng(14,135,202,16,16);
const svg='data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="12" viewBox="0 0 24 12"><rect width="24" height="12" fill="#522ae8"/></svg>').toString('base64');
const html='<!doctype html><style>html,body{margin:0;padding:0;background:#14213d} .logo{position:absolute;left:8px;top:8px;width:64px;height:32px;background:no-repeat center url("'+fallback+'");background:no-repeat center/100% url("'+svg+'"),linear-gradient(transparent,transparent)}.icon{position:absolute;left:92px;top:8px;width:32px;height:32px;background-repeat:no-repeat;background-position:center;background-size:32px 32px;background-image:url("'+icon+'")}</style><div class="logo" id="logo"></div><div class="icon" id="icon"></div>';
const source=await readFile('src/engine/paint/painter.ts','utf8');
const start='        // URL background layers can be painted before their image finishes loading.';
const end="          (ready ? `|ready:${resource!.naturalWidth}x${resource!.naturalHeight}` : '|pending');";
const begin=source.indexOf(start),finish=source.indexOf(end,begin)+end.length;
assert.ok(begin>=0&&finish>begin);
const baseline=source.slice(0,begin)+"        fp += '|url:' + ((img && img.url) || '');"+source.slice(finish);
const server=createServer((req,res)=>{
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  res.end('<!doctype html><style>html,body{margin:0;padding:0;background:#fff}</style><body></body>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
let browser;
const evidence={before:null,after:null};
try {
  browser=await pw.chromium.launch();
  for(const variant of ['before','after']){
    const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'AuroraDataBackgroundTest',target:'es2020',write:false,logLevel:'silent',
      plugins:[{name:'test-runtime-disabled-and-baseline-hunk',setup(builder){
        builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'data-background-test'}));
        builder.onLoad({filter:/.*/,namespace:'data-background-test'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('Page scripts disabled'); } }",loader:'js'}));
        if(variant==='before')builder.onLoad({filter:/[\\/]paint[\\/]painter\.ts$/},()=>({contents:baseline,loader:'ts',resolveDir:process.cwd()+'/src/engine/paint'}));
      }}]});
    const page=await browser.newPage({viewport:{width:320,height:100}});
    await page.goto(base);await page.evaluate(bundle.outputFiles[0].text);
    const pending=await page.evaluate(async ({base,html,svg,icon})=>{
      const NativeImage=globalThis.Image;
      const desc=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
      const held=[];
      // Keep the actual decoded HTMLImageElement and native decoder. Deferring
      // assignment exposes the pending->ready transition deterministically.
      globalThis.Image=function(...args){
        const image=new NativeImage(...args);
        Object.defineProperty(image,'src',{get(){return desc.get.call(image)},set(v){held.push(()=>desc.set.call(image,v));}});
        return image;
      };
      const canvas=document.createElement('canvas');
      canvas.style.cssText='position:absolute;left:0;top:0;width:160px;height:100px';
      document.body.appendChild(canvas);
      const reference=document.createElement('iframe');
      reference.style.cssText='position:absolute;left:160px;top:0;border:0;width:160px;height:100px';
      reference.setAttribute('sandbox','allow-same-origin');reference.srcdoc=html;document.body.appendChild(reference);
      const e=new globalThis.AuroraDataBackgroundTest.RenderEngine({canvas,viewport:{width:160,height:100},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
      globalThis.bgEngine=e;globalThis.bgRelease=()=>{globalThis.Image=NativeImage;for(const send of held.splice(0))send();};
      await e.loadDocument(html,'file:///offline-snapshot.html');e.flushLayout();e.paint();
      const ctx=canvas.getContext('2d');
      return {pixels:[[40,24],[108,24]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data)),held:held.length,
      layers:e.document.getElementById('logo')._computedStyle.backgroundImages.map(v=>v.type),
      dataSvg:e.document.getElementById('logo')._computedStyle.backgroundImages[0]?.url===svg,
      dataPng:e.document.getElementById('icon')._computedStyle.backgroundImages[0]?.url===icon,
      scripting:e.mediaFeatures.scripting};
    },{base,html,svg,icon});
    const dark=[20,33,61,255],expected=[[82,42,232,255],[14,135,202,255]];
    assert.deepEqual(pending.pixels,[dark,dark]);assert.equal(pending.held,2);
    assert.deepEqual(pending.layers,['url','linear']);assert.equal(pending.dataSvg,true);assert.equal(pending.dataPng,true);assert.equal(pending.scripting,'none');
    await page.evaluate(()=>globalThis.bgRelease());
    await page.waitForFunction(({svg,icon})=>[svg,icon].every(u=>{const r=globalThis.bgEngine.resources.getCachedImage(u);return r?.complete&&r.naturalWidth>0&&r.naturalHeight>0}),{svg,icon},{timeout:15000});
    const settled=await page.evaluate(()=>{
      const e=globalThis.bgEngine,ctx=e.canvas.getContext('2d');
      const read=()=>[[40,24],[108,24]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data));
      e.flushLayout();e.paint();const once=read();e.paint();return {once,again:read()};
    });
    // Baseline is a falsification control: both images are ready but at least
    // one stale pending raster is still wrong. Corrected painter must match
    // both controls after the automatic transition and repeated repaint.
    if(variant==='before')assert.notDeepEqual(settled.once,expected,'baseline unexpectedly correct: test must reproduce the defect');
    else {assert.deepEqual(settled.once,expected);assert.deepEqual(settled.again,expected);}
    // Capture actual guest canvas beside native CSS reference. Compare every
    // pixel inside each rectangular solid image, not merely selected samples.
    await page.waitForFunction(()=>document.querySelector('iframe').contentDocument?.readyState==='complete',null,{timeout:10000});
    await new Promise(r=>setTimeout(r,200));
    const screenshot=await page.screenshot({path:out+'/'+variant+'.png'});
    const pixels=PNG.sync.read(screenshot);let referenceMismatches=0,guestMismatches=0,compareCount=0;
    for(const [x0,y0,w,h,color] of [[8,8,64,32,expected[0]],[92,8,32,32,expected[1]]]){
      for(let x=x0+1;x<x0+w-1;x++)for(let y=y0+1;y<y0+h-1;y++){
        const get=(px,py)=>Array.from(pixels.data.subarray((py*pixels.width+px)*4,(py*pixels.width+px)*4+4));
        if(JSON.stringify(get(x+160,y))!==JSON.stringify(color))referenceMismatches++;
        if(JSON.stringify(get(x,y))!==JSON.stringify(get(x+160,y)))guestMismatches++;
        compareCount++;
      }
    }
    assert.equal(referenceMismatches,0);
    if(variant==='after')assert.equal(guestMismatches,0);else assert.ok(guestMismatches>0);
    evidence[variant]={pending,settled,referenceMismatches,guestMismatches,compareCount};
    await page.close();
  }
  await writeFile(out+'/result.json',JSON.stringify(evidence,null,2)+'\n');
  console.log('AURORA_DATA_BACKGROUND_PENDING_BASELINE_REPRO_FIXED_EXACT_PIXELS',JSON.stringify(evidence));
} finally {if(browser)await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
