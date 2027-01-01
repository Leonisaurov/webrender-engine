import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {build} from 'esbuild';import {PNG} from 'pngjs';import pw from './cdp.mjs';
const out=path.resolve(process.argv[2]);fs.mkdirSync(out,{recursive:true});
const style='<style>html,body{margin:0;background:#f2f4f8;height:100%;overflow:hidden}.section{position:absolute;left:0;bottom:0;width:100%;height:100px;display:block;color:#167a88}.fill{background:currentColor}</style>';
const documents={
 'svg-currentcolor':style+'<svg xmlns="http://www.w3.org/2000/svg" class="section" viewBox="0 0 200 100" preserveAspectRatio="none"><path fill="currentColor" d="M0 45H74C88 45 83 0 100 0S112 45 126 45H200V100H0Z"/></svg>',
 'clip-polygon':style+'<div class="section fill" style="clip-path:polygon(0 45%,42% 45%,47% 5%,53% 5%,58% 45%,100% 45%,100% 100%,0 100%)"></div>',
 'layered-gradient-mask':style+'<div class="section fill" style="mask-image:radial-gradient(ellipse 70px 45px at 50% 45px,#000 99%,transparent 100%),linear-gradient(#000,#000);mask-size:100% 100%,100% 55px;mask-position:0 0,0 100%;mask-repeat:no-repeat;mask-composite:add"></div>'
};
const built=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'AuroraSectionProbe',target:'es2020',write:false,logLevel:'silent',plugins:[{name:'no-runtime',setup(builder){builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'section-no-runtime'}));builder.onLoad({filter:/.*/,namespace:'section-no-runtime'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('Page scripts disabled in section probe'); } }",loader:'js'}));}}]});
const browser=await pw.chromium.launch();let result=[];
try{
 for(const [width,height] of [[1224,710],[1920,960]])for(const [name,body] of Object.entries(documents)){
  const html='<!doctype html><meta charset=utf-8>'+body,page=await browser.newPage({viewport:{width,height}});
  const label=name+'-'+width+'x'+height;
  await page.goto('data:text/html,'+encodeURIComponent(html));
  const reference=await page.evaluate(()=>{let e=document.querySelector('.section'),r=e.getBoundingClientRect(),cs=getComputedStyle(e);return {rect:[r.x,r.y,r.width,r.height],fill:cs.fill,color:cs.color,maskImage:cs.maskImage,clipPath:cs.clipPath}});
  const refFile=path.join(out,label+'-chromium.png');await page.screenshot({path:refFile});
  await page.goto('about:blank');await page.evaluate(built.outputFiles[0].text);
  const aurora=await page.evaluate(async({html,width,height})=>{const canvas=document.createElement('canvas'),e=new globalThis.AuroraSectionProbe.RenderEngine({canvas,viewport:{width,height},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});await e.loadDocument(html,'https://fixture.invalid/');e.flushLayout();e.paint();const element=e.document.querySelector('.section');let box=element._primaryBox;return {png:canvas.toDataURL('image/png'),rect:box?[box.x,box.y,box.width,box.height]:null,maskImage:element._computedStyle?.get('mask-image'),clipPath:element._computedStyle?.get('clip-path')}},{html,width,height});
  const actualFile=path.join(out,label+'-aurora.png');fs.writeFileSync(actualFile,Buffer.from(aurora.png.split(',')[1],'base64'));delete aurora.png;
  const a=PNG.sync.read(fs.readFileSync(actualFile)),r=PNG.sync.read(fs.readFileSync(refFile));assert.deepEqual([a.width,a.height,r.width,r.height],[width,height,width,height]);
  const d=new PNG({width,height});let exact=0,gt16=0;
  for(let i=0;i<a.data.length;i+=4){const v=Math.max(...[0,1,2].map(j=>Math.abs(a.data[i+j]-r.data[i+j])));if(v)exact++;if(v>16)gt16++;d.data.set(v>16?[255,0,0,255]:[255,255,255,255],i);}
  fs.writeFileSync(path.join(out,label+'-diff.png'),PNG.sync.write(d));const color=(p,x,y)=>Array.from(p.data.subarray((y*width+x)*4,(y*width+x)*4+3));
  const probes=[[5,height-10],[Math.floor(width/2),height-10],[width-6,height-10],[5,height-30],[Math.floor(width/2),height-80],[5,height-80],[width-6,height-80],[Math.floor(width/2),height-110]].map(([x,y])=>({x,y,aurora:color(a,x,y),chromium:color(r,x,y)}));
  const report={name,width,height,aurora,reference,pixels:{total:width*height,exact,gt16},probes,interiorMatches:probes.every(p=>JSON.stringify(p.aurora)===JSON.stringify(p.chromium))};result.push(report);console.log('ORIGINAL_SECTION_PROBE',JSON.stringify(report));await page.close();
 }
}finally{await browser.close();fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(result,null,2)+'\n')}
if(result.length!==6||!result.every(r=>r.interiorMatches))throw Error('Synthetic section probe detected a renderer-specific discrepancy; inspect report before claiming parity');
