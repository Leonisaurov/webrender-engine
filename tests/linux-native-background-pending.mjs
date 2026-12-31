import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';

// Real delayed native image decoding in Chromium, but Aurora makes every
// layout/paint decision. Hold both URL responses until the initial pending
// background has actually been rendered, then check the same boxes again.
const raster = new PNG({width:16,height:16});
for(let i=0;i<raster.data.length;i+=4)raster.data.set([14,135,202,255],i);
const png=PNG.sync.write(raster);
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#522ae8"/></svg>';
let released=false, held=[];
const seen=new Set();
const server=createServer((req,res)=>{
  if(req.url==='/pending.png'||req.url==='/pending.svg'){
    seen.add(req.url);
    const send=()=>{res.writeHead(200,{'Content-Type':req.url.endsWith('.png')?'image/png':'image/svg+xml','Cache-Control':'no-store'});res.end(req.url.endsWith('.png')?png:svg);};
    if(released)send();else held.push(send);return;
  }
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><title>Host</title>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'AuroraPendingImageTest',target:'es2020',write:false,logLevel:'silent',
  plugins:[{name:'test-page-runtime-disabled',setup(builder){
    builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'pending-image-test'}));
    builder.onLoad({filter:/.*/,namespace:'pending-image-test'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('Page scripts disabled in pending-image test'); } }",loader:'js'}));
  }}]});
let browser;
try{
  browser=await pw.chromium.launch();const page=await browser.newPage({viewport:{width:160,height:80}});
  await page.goto(base);await page.evaluate(bundle.outputFiles[0].text);
  const before=await page.evaluate(async(base)=>{
    const canvas=document.createElement('canvas');
    globalThis.bgEngine=new globalThis.AuroraPendingImageTest.RenderEngine({canvas,viewport:{width:160,height:80},pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
    const html='<style>html,body{margin:0;background:#14213d}.bg{position:absolute;top:4px;width:40px;height:40px;background-repeat:no-repeat;background-size:40px 40px}#p{left:4px;background-image:url(/pending.png)}#s{left:60px;background-image:url(/pending.svg)}</style><div class="bg" id="p"></div><div class="bg" id="s"></div>';
    const e=globalThis.bgEngine;await e.loadDocument(html,base);e.flushLayout();e.paint();
    const c=canvas.getContext('2d');return [Array.from(c.getImageData(20,20,1,1).data),Array.from(c.getImageData(76,20,1,1).data)];
  },base);
  assert.deepEqual(before,[[20,33,61,255],[20,33,61,255]],'pending background before release');
  released=true;for(const send of held)send();held=[];
  await page.waitForFunction(base=>['/pending.png','/pending.svg'].every(p=>{const r=globalThis.bgEngine.resources.getCachedImage(base+p);return r?.complete&&r.naturalWidth>0}),base,{timeout:10000});
  const after=await page.evaluate(()=>{
    const e=globalThis.bgEngine,c=e.canvas.getContext('2d');e.flushLayout();e.paint();const once=[Array.from(c.getImageData(20,20,1,1).data),Array.from(c.getImageData(76,20,1,1).data)];
    e.paint();return [once,[Array.from(c.getImageData(20,20,1,1).data),Array.from(c.getImageData(76,20,1,1).data)]];
  });
  const expected=[[14,135,202,255],[82,42,232,255]];assert.deepEqual(after,[expected,expected],'ready resources replace pending background cache and survive repaint');
  assert.deepEqual([...seen].sort(),['/pending.png','/pending.svg']);
  console.log('AURORA_PENDING_BACKGROUND_PNG_SVG_PASS',JSON.stringify({before,after}));
}finally{released=true;for(const send of held)send();if(browser)await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
