import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';

// Two local origins, same asset path and different original solid colors.
// Covers same-element used-style clones in absolute, flex, grid and table
// plus a normal control. No third-party site or actual branded assets.
const mode=process.env.AURORA_CSS_ORIGIN_EXPECT_BASELINE==='1'?'baseline':'candidate';
const out='artifacts/css-background-origin';
await mkdir(out,{recursive:true});
const good=[0,170,221,255],wrong=[255,0,51,255];
const png=color=>{const p=new PNG({width:21,height:21});for(let i=0;i<p.data.length;i+=4)p.data.set(color,i);return PNG.sync.write(p);};
const hits={correct:0,decoy:0,stylesheet:0};
const css='body{margin:0;background:white}h1{font-size:16px;margin:0;height:24px}.icon{background-image:url("/origin.png");background-repeat:no-repeat;background-position:50% 50%;background-size:auto}.search{position:absolute;left:10px;top:26px;width:272px;height:40px;box-sizing:border-box;border:1px solid #aaa;border-radius:4px}.query{position:absolute;left:12px;top:0;width:140px;height:38px;box-sizing:border-box;appearance:none;border:none}.submit{appearance:none;display:block;position:absolute;top:0;bottom:0;right:2px;width:1em;min-width:26px;height:auto;min-height:1.8em;box-sizing:content-box;border:none;font-size:20px;padding:0 .64em;margin:auto;margin-top:-1px;margin-bottom:-1px;margin-right:-3px;border-radius:0 4px 4px 0;background-color:transparent}.normal{margin:58px 0 0 10px;width:32px;height:32px;background-image:url("../origin.png")}.flex,.grid,.table{position:absolute;top:84px;width:40px;height:40px}.flex{left:65px;display:flex}.flex span{flex:1}.grid{left:120px;display:grid;grid-template-columns:1fr;grid-template-rows:1fr}.table{left:175px;border-collapse:collapse;border:1px solid #ddd}td{padding:3px}';
const styleServer=createServer((req,res)=>{
  res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Cache-Control','no-store');
  if(req.url==='/styles/theme.css'){hits.stylesheet++;res.writeHead(200,{'Content-Type':'text/css'});res.end(css);}
  else if(req.url==='/origin.png'){hits.correct++;res.writeHead(200,{'Content-Type':'image/png'});res.end(png(good));}
  else{res.writeHead(404);res.end();}
});
await new Promise(resolve=>styleServer.listen(0,'127.0.0.1',resolve));
const styleBase='http://127.0.0.1:'+styleServer.address().port,styleUrl=styleBase+'/styles/theme.css';
const html='<!doctype html><html><head><link rel="stylesheet" href="'+styleUrl+'"></head><body><h1>Local origin control</h1><form class="search"><input class="query" name="q"><input id="submit" class="submit icon" type="submit" value=""></form><div id="normal" class="normal icon"></div><div class="flex"><span id="flex" class="icon"></span></div><div class="grid"><span id="grid" class="icon"></span></div><table class="table"><tr><td id="table" class="icon"></td></tr></table></body></html>';
const server=createServer((req,res)=>{res.setHeader('Cache-Control','no-store');
  if(req.url==='/origin.png'){hits.decoy++;res.writeHead(200,{'Content-Type':'image/png'});res.end(png(wrong));}
  else{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><style>html,body{margin:0;padding:0;background:white}</style><body></body>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
let browser;
try{
  const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'CssOriginTest',target:'es2020',write:false,logLevel:'silent',
    plugins:[{name:'scripts-disabled',setup(builder){
      builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'css-origin-test'}));
      builder.onLoad({filter:/.*/,namespace:'css-origin-test'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('Page scripts disabled'); } }",loader:'js'}));
    }}]});
  browser=await pw.chromium.launch();const page=await browser.newPage({viewport:{width:640,height:160}});
  await page.goto(base);await page.evaluate(bundle.outputFiles[0].text);
  await page.evaluate(async({html,base})=>{
    const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;left:0;top:0;width:320px;height:160px';document.body.appendChild(canvas);
    const e=new globalThis.CssOriginTest.RenderEngine({canvas,viewport:{width:320,height:160},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
    globalThis.originEngine=e;await e.loadDocument(html,base+'/page.html');
  },{html,base});
  await page.waitForFunction(()=>globalThis.originEngine.document.readyState==='complete',null,{timeout:10000});
  const state=await page.evaluate(()=>{
    const e=globalThis.originEngine;e.flushLayout();e.paint();
    const ids=['submit','normal','flex','grid','table'];
    return ids.map(id=>{const el=e.document.getElementById(id),box=el._primaryBox,cs=el._computedStyle,used=box?.style;
      return {id,computedBase:cs._resourceBases.get('background-image'),usedBase:used?._resourceBases.get('background-image')??null,
        computedUrl:cs.backgroundImages[0]?.url,usedUrl:used?.backgroundImages[0]?.url,derived:used!==cs,
        box:box?{x:box.x,y:box.y,w:box.width,h:box.height}:null};});
  });
  for(const row of state)assert.equal(row.computedBase,styleUrl);
  assert.ok(state.find(row=>row.id==='submit').derived,'absolute used style must be exercised');
  const guestHits={...hits};
  if(mode==='baseline')assert.ok(guestHits.decoy>0&&guestHits.correct===0,JSON.stringify(guestHits));
  else{
    assert.equal(guestHits.decoy,0);assert.ok(guestHits.correct>0);
    for(const row of state){assert.equal(row.usedBase,styleUrl,JSON.stringify(row));assert.equal(row.computedUrl,styleBase+'/origin.png');assert.equal(row.usedUrl,styleBase+'/origin.png');}
  }
  // Native reference starts only after guest request-count evidence was saved.
  await page.evaluate(html=>{const f=document.createElement('iframe');f.style.cssText='position:absolute;left:320px;top:0;border:0;width:320px;height:160px';f.setAttribute('sandbox','allow-same-origin');f.srcdoc=html;document.body.appendChild(f);},html);
  await page.waitForFunction(()=>document.querySelector('iframe').contentDocument?.readyState==='complete',null,{timeout:10000});
  await new Promise(r=>setTimeout(r,200));
  const shot=await page.screenshot({path:out+'/'+mode+'-guest-and-reference.png'});
  const image=PNG.sync.read(shot);
  const regions=[[160,24,125,44],[10,80,32,40],[65,84,40,40],[120,84,40,40],[175,84,40,40]];
  const counts=regions.map(([x,y,w,h],i)=>{
    const result={id:state[i].id,guestGood:0,guestWrong:0,referenceGood:0,referenceWrong:0};
    for(let px=x;px<x+w;px++)for(let py=y;py<y+h;py++){
      const pixel=x=>Array.from(image.data.subarray((py*image.width+x)*4,(py*image.width+x)*4+4)).join(',');
      if(pixel(px)===good.join(','))result.guestGood++;
      if(pixel(px)===wrong.join(','))result.guestWrong++;
      if(pixel(px+320)===good.join(','))result.referenceGood++;
      if(pixel(px+320)===wrong.join(','))result.referenceWrong++;
    }
    return result;
  });
  for(const row of counts){
    assert.ok(row.referenceGood>100&&row.referenceWrong===0,JSON.stringify(row));
    if(mode==='baseline')assert.ok(row.guestWrong>100&&row.guestGood===0,JSON.stringify(row));
    else assert.ok(row.guestGood>100&&row.guestWrong===0,JSON.stringify(row));
  }
  const evidence={mode,guestHits,allHits:hits,state,counts};
  await writeFile(out+'/result.json',JSON.stringify(evidence,null,2)+'\n');
  console.log('CSS_BACKGROUND_ORIGIN_'+mode.toUpperCase(),JSON.stringify(evidence));
}finally{if(browser)await browser.close();for(const s of [server,styleServer]){s.closeAllConnections?.();await new Promise(resolve=>s.close(resolve));}}
