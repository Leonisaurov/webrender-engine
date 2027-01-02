import fs from 'node:fs';
import path from 'node:path';
import {PNG} from 'pngjs';
import pixelmatch from 'pixelmatch';
import pw from './cdp.mjs';
const out=process.argv[2];fs.mkdirSync(out,{recursive:true});
const base=process.env.BASE_URL||'http://127.0.0.1:3000';
const common='*{box-sizing:border-box}html,body{margin:0;background:white} #target{background:#b00000} #cue{background:#008866}';
const cases=[
 ['horizontal-margin','main{width:100%;max-width:360px;margin:auto}#target{width:120px;height:44px;margin-inline:auto}','<main><div id="target"></div></main>'],
 ['flex-column-center','main{display:flex;flex-direction:column;align-items:center;min-height:100vh}#target{display:flex;width:fit-content;height:50px}#target i{width:51px;height:50px}#target b{width:93px;height:50px}','<main><div id="target"><i></i><b></b></div></main>'],
 ['flex-percent-width','main{display:flex;flex-direction:column;align-items:center;width:100%}#target{display:flex;flex-direction:row;justify-content:center;width: min(80%, 250px);height:44px}#target b{width:96px;height:44px;background:#008866}','<main><div id="target"><b id="cue"></b></div></main>'],
 ['flex-auto-column','main{display:flex;flex-direction:column;align-items:center;max-width:100%;min-width:0}#target{display:flex;height:44px}#target b{width:144px;height:44px;background:#008866}','<main><div id="target"><b id="cue"></b></div></main>'],
 ['grid-centered','main{display:grid;justify-items:center;align-items:center;min-height:100vh}#target{width:144px;height:44px}','<main><div id="target"></div></main>'],
 ['inline-center','main{width:100%;text-align:center}#target{display:inline-flex;width:144px;height:44px}','<main><div id="target"></div></main>'],
 ['abs-translate','main{height:120px;position:relative}#target{position:absolute;left:50%;top:30px;width:144px;height:44px;transform:translateX(-50%)}','<main><div id="target"></div></main>'],
 ['flex-auto-margin','main{display:flex;min-height:100vh;flex-direction:column}#target{width:144px;height:44px;margin:0 auto}#cue{width:70px;height:20px;margin:auto auto 0}','<main><div id="target"></div><div id="cue"></div></main>'],
 ['vh-bottom','main{position:relative;min-height:100vh}#target{position:absolute;left:50%;transform:translateX(-50%);width:144px;height:44px;bottom:0}','<main><div id="target"></div></main>'],
 ['dvh-bottom','main{position:relative;min-height:100dvh}#target{position:absolute;left:50%;transform:translateX(-50%);width:144px;height:44px;bottom:0}','<main><div id="target"></div></main>'],
 ['percent-viewport','html,body,main{height:100%}main{position:relative}#target{position:absolute;left:0;right:0;width:144px;height:44px;bottom:0;margin:auto}','<main><div id="target"></div></main>'],
 ['flex-bottom-cue','main{min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:space-between}#target{width:144px;height:44px}#cue{width:60px;height:36px;border-radius:50% 50% 0 0}','<main><div id="target"></div><div id="cue"></div></main>'],
 ['pill-radius','main{display:flex;width:100%;justify-content:center}#target{width:112px;height:38px;border-radius:9999px}','<main><div id="target"></div></main>'],
 ['pseudo-pill','main{display:flex;justify-content:center}#target{position:relative;width:112px;height:38px;background:transparent}#target::before{content:"";position:absolute;inset:0;background:#b00000;border-radius:9999px}','<main><div id="target"></div></main>'],
 ['pseudo-percent-pill','main{display:flex;justify-content:center}#target{position:relative;width:112px;height:38px;background:transparent}#target::before{content:"";position:absolute;left:0;top:0;width:100%;height:100%;background:#b00000;border-radius:9999px}','<main><div id="target"></div></main>'],
 ['pseudo-after-pill','main{display:flex;justify-content:center}#target{position:relative;width:112px;height:38px;background:transparent}#target::after{content:"";position:absolute;inset:0;background:#b00000;border-radius:9999px}','<main><div id="target"></div></main>'],
 ['pseudo-fixed-pill','#target{width:112px;height:38px;background:transparent}#target::before{content:"";position:fixed;left:24px;bottom:10px;width:112px;height:38px;background:#b00000;border-radius:9999px}','<div id="target"></div>'],
 ['pseudo-none-control','#target{position:relative;width:112px;height:38px;background:transparent}#target::before{content:none;position:absolute;inset:0;background:#b00000}','<div id="target"></div>'],
 ['pseudo-hidden-control','#target{position:relative;width:112px;height:38px;background:transparent}#target::before{content:"";display:none;position:absolute;inset:0;background:#b00000}','<div id="target"></div>'],
 ['pseudo-default-control','#target{position:relative;width:112px;height:38px;background:transparent}#target::before{position:absolute;inset:0;background:#b00000}','<div id="target"></div>'],
 ['clip-bottom-curve','main{height:100vh;position:relative}#target{position:absolute;bottom:0;left:50%;transform:translateX(-50%);width:80px;height:42px;background:#b00000;clip-path:ellipse(40px 42px at 50% 100%)}','<main><div id="target"></div></main>'],
 ['mask-bottom-curve','main{height:100vh;position:relative}#target{position:absolute;bottom:0;left:50%;transform:translateX(-50%);width:80px;height:42px;background:#b00000;mask-image:radial-gradient(ellipse at bottom,black 65%,transparent 68%)}','<main><div id="target"></div></main>']
];
function mask(img){let n=0,minX=99999,minY=99999,maxX=-1,maxY=-1;for(let y=0;y<img.height;y++)for(let x=0;x<img.width;x++){const i=(y*img.width+x)*4,[r,g,b]=img.data.subarray(i,i+3);if(r>100&&r>g+45&&r>b+45){n++;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}}return {n,bounds:n?[minX,minY,maxX,maxY]:null};}
const geometry=()=>Object.fromEntries(['target','cue'].filter(id=>document.getElementById(id)).map(id=>{let r=document.getElementById(id).getBoundingClientRect();return [id,[r.x,r.y,r.width,r.height]];}));
const browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const report=[];
try{
 for(const viewport of [{width:320,height:568},{width:360,height:640},{width:412,height:820}]){
  for(const [name,css,body] of cases){
   const html='<!doctype html><meta name="viewport" content="width=device-width"><style>'+common+css+'</style>'+body;
   const reference=await browser.newPage({viewport,deviceScaleFactor:1});await reference.goto('about:blank');await reference.evaluate(html=>{document.open();document.write(html);document.close();},html);
   const expected=await reference.evaluate(geometry),expectedBytes=await reference.screenshot();
   const page=await browser.newPage({viewport,deviceScaleFactor:1});
   const doc='data:text/html;charset=utf-8,'+encodeURIComponent(html);
   await page.goto(base+'/?doc='+encodeURIComponent(doc)+'&vw='+viewport.width+'&vh='+viewport.height);
   await page.waitForFunction(()=>window.__ENGINE__?.ready===true&&!!window.__ENGINE__.document?.getElementById('target')?._primaryBox,null,{timeout:60000});
   const result=await page.evaluate(async(source)=>{const e=window.__ENGINE__;
    if(!await e.ensureScriptRuntime())throw Error('Fixture guest runtime unavailable');
    const rects=JSON.parse(e.scriptRuntime.evalScript('JSON.stringify(('+source+')())'));
    e.showScrollbars=false;e.paint();return{rects,image:e.canvas.toDataURL().split(',')[1]};
   },geometry.toString());
   const actualBytes=Buffer.from(result.image,'base64'),a=PNG.sync.read(actualBytes),b=PNG.sync.read(expectedBytes);
   if(a.width!==b.width||a.height!==b.height)throw Error('Different canvas size '+name+' '+a.width+'x'+a.height);
   const geom=Math.max(...Object.keys(expected).flatMap(k=>expected[k].map((v,i)=>Math.abs(v-(result.rects[k]?.[i]??1e6)))));
   const diff=pixelmatch(a.data,b.data,null,a.width,a.height,{threshold:.1});
   const actualMask=mask(a),referenceMask=mask(b),maskRatio=referenceMask.n?actualMask.n/referenceMask.n:0;
   const maskOk=referenceMask.n===0?actualMask.n===0:maskRatio>=.9&&maskRatio<=1.1;
   const passed=geom<=.5&&diff<=Math.max(60,referenceMask.n*.08)&&maskOk;
   const row={name,viewport,expected,actual:result.rects,geom,diff,actualMask,referenceMask,passed};report.push(row);console.log('HOMEPAGE_CASE',JSON.stringify(row));
   const prefix=path.join(out,viewport.width+'-'+name);
   fs.writeFileSync(prefix+'-aurora.png',actualBytes);fs.writeFileSync(prefix+'-chromium.png',expectedBytes);
   await page.close();await reference.close();
  }
 }
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
 console.log('HOMEPAGE_MATRIX',JSON.stringify({total:report.length,passed:report.filter(r=>r.passed).length,failed:report.filter(r=>!r.passed).map(r=>({name:r.name,viewport:r.viewport,geom:r.geom,diff:r.diff,actualMask:r.actualMask,referenceMask:r.referenceMask}))}));
 const outstanding=new Set(['grid-centered','flex-auto-margin','percent-viewport','flex-bottom-cue','mask-bottom-curve']);
 const gated=report.filter(r=>!outstanding.has(r.name));
 console.log('POSITIONED_PSEUDO_GATE',JSON.stringify({gated:gated.length,passed:gated.filter(r=>r.passed).length,pseudo:gated.filter(r=>r.name.startsWith('pseudo-')).map(r=>({name:r.name,viewport:r.viewport,passed:r.passed,diff:r.diff,actualMask:r.actualMask,referenceMask:r.referenceMask})),remaining:report.filter(r=>outstanding.has(r.name)&&!r.passed).map(r=>r.name)}));
 // Other previously measured defects remain recorded, not claimed fixed.
 if(gated.some(r=>!r.passed))process.exitCode=1;
}finally{await browser.close();}
