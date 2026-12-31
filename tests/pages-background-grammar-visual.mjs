import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';

// Original solid gradient controls. Invalid shorthand must preserve the prior
// declaration; a valid explicit auto/length pair must paint the full-width strip.
const mode=process.env.AURORA_BACKGROUND_SLICE_EXPECT_BASELINE==='1'?'baseline':'candidate';
const out='artifacts/css-background-slice';
await mkdir(out,{recursive:true});
const html='<!doctype html><style>html,body{margin:0;background:#fff}.box{position:absolute;top:4px;width:48px;height:40px}#invalid{left:4px;background-color:rgb(9,8,7);background:linear-gradient(red,red) nonsense}#valid{left:60px;background:linear-gradient(rgb(20,80,200),rgb(20,80,200)) no-repeat left top/auto 12px}</style><div id="invalid" class="box"></div><div id="valid" class="box"></div>';
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><body style="margin:0"></body>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'BackgroundSliceTest',target:'es2020',write:false,logLevel:'silent',plugins:[{name:'scripts-disabled',setup(builder){
  builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'background-slice-test'}));
  builder.onLoad({filter:/.*/,namespace:'background-slice-test'},()=>({contents:"export class ScriptRuntime { static async create(){throw new Error('Page scripts disabled');} }",loader:'js'}));
}}]});
let browser;
try{
  browser=await pw.chromium.launch();const page=await browser.newPage({viewport:{width:240,height:64}});
  await page.goto(base);await page.evaluate(bundle.outputFiles[0].text);
  const styles=await page.evaluate(async({html,base})=>{
    const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;left:0;top:0;width:120px;height:64px';document.body.appendChild(canvas);
    const e=new globalThis.BackgroundSliceTest.RenderEngine({canvas,viewport:{width:120,height:64},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
    await e.loadDocument(html,base+'/fixture.html');e.flushLayout();e.paint();
    const r=document.createElement('iframe');r.style.cssText='position:absolute;left:120px;top:0;border:0;width:120px;height:64px';r.setAttribute('sandbox','allow-same-origin');r.srcdoc=html;document.body.appendChild(r);
    return ['invalid','valid'].map(id=>{const cs=e.document.getElementById(id)._computedStyle;return {id,color:cs.get('background-color'),image:cs.get('background-image'),size:cs.get('background-size')};});
  },{html,base});
  await page.waitForFunction(()=>document.querySelector('iframe').contentDocument?.readyState==='complete',null,{timeout:10000});
  const screen=PNG.sync.read(await page.screenshot({path:out+'/visual-'+mode+'.png'}));
  const expected=[[9,8,7,255],[20,80,200,255],[255,255,255,255]];
  let mismatch=0,refMismatch=0,count=0;const regions=[[5,5,46,38,expected[0]],[61,5,46,10,expected[1]],[61,17,46,26,expected[2]]];
  for(const [x,y,w,h,color] of regions)for(let px=x;px<x+w;px++)for(let py=y;py<y+h;py++){
    const read=x=>Array.from(screen.data.subarray((py*screen.width+x)*4,(py*screen.width+x)*4+4)).join(',');
    if(read(px+120)!==color.join(','))refMismatch++;
    if(read(px)!==read(px+120))mismatch++;
    count++;
  }
  assert.equal(refMismatch,0);
  if(mode==='baseline')assert.ok(mismatch>100,'old grammar unexpectedly correct');
  else assert.equal(mismatch,0);
  const evidence={mode,styles,mismatch,refMismatch,count};
  await writeFile(out+'/visual-result.json',JSON.stringify(evidence,null,2)+'\n');
  console.log('CSS_BACKGROUND_VISUAL_'+mode.toUpperCase(),JSON.stringify(evidence));
}finally{if(browser)await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
