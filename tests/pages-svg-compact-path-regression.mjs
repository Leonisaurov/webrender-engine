import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import pw from './cdp.mjs';

// Original independent test geometry, unrelated to any website artwork.
// Compare equivalent compact and expanded path syntax through the actual
// RenderEngine inline SVG painter (not browser SVG/Path2D substitution).
const cases=[
  ['adjacent decimals','M12.5.5L52.5 10.5V42.5H12.5Z','M12.5 0.5 L52.5 10.5 V42.5 H12.5 Z'],
  ['scientific notation','M1e1 1E1H5e1V4E1H1e1Z','M10 10 H50 V40 H10 Z'],
  ['compact signs and repeated relative line','M10+10l40-2-4+35-30-3z','M10 10 l40 -2 -4 35 -30 -3 z'],
  ['packed arc flags and repeated arcs','M10 32a12 12 0 0112-12 12 12 0 0112 12l-24 12z','M10 32 a12 12 0 0 1 12 -12 12 12 0 0 1 12 12 l-24 12 z'],
  ['repeated curves and relative move after close','M8 8c14-3 28 2 28 8 0 6-12 10-20 12z m12 7h10v10h-10z','M8 8 c14 -3 28 2 28 8 0 6 -12 10 -20 12 z m12 7 h10 v10 h-10 z'],
  ['smooth curves and compound even-odd fill','M8 30C12 8 28 8 32 24S52 40 56 16L56 48H8Z m8-2h10v9h-10z','M8 30 C12 8 28 8 32 24 S52 40 56 16 L56 48 H8 Z m8 -2 h10 v9 h-10 z']
];
const out='artifacts/ddg-svg-path-regression';
await mkdir(out,{recursive:true});
const svg=(data,id,x,y)=>'<svg style="position:absolute;left:'+x+'px;top:'+y+'px" width="64" height="64" viewBox="0 0 64 64"><defs><clipPath id="'+id+'"><path d="M0 0H64V64H0Z"/></clipPath></defs><g clip-path="url(#'+id+')"><g opacity=".8"><path fill="#245ebf" fill-rule="evenodd" d="'+data+'"/></g></g></svg>';
const html='<!doctype html><style>html,body{margin:0;padding:0;background:#fff}</style>'+cases.map(([name,compact,expanded],idx)=>svg(compact,'compact'+idx,0,idx*64)+svg(expanded,'expanded'+idx,64,idx*64)).join('');
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><style>html,body{margin:0;padding:0}</style><body></body>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'AuroraCompactSvgTest',target:'es2020',write:false,logLevel:'silent',
  plugins:[{name:'test-script-runtime-disabled',setup(builder){
    builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'svg-path-test'}));
    builder.onLoad({filter:/.*/,namespace:'svg-path-test'},()=>({contents:"export class ScriptRuntime { static async create() { throw new Error('Page scripts disabled'); } }",loader:'js'}));
  }}]});
let browser;
try{
  browser=await pw.chromium.launch();const page=await browser.newPage({viewport:{width:256,height:384}});
  await page.goto(base);await page.evaluate(bundle.outputFiles[0].text);
  const results=await page.evaluate(async ({html,base,names})=>{
    const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;left:0;top:0;width:128px;height:384px';document.body.appendChild(canvas);
    const reference=document.createElement('iframe');reference.style.cssText='position:absolute;left:128px;top:0;border:0;width:128px;height:384px';reference.setAttribute('sandbox','allow-same-origin');reference.srcdoc=html;document.body.appendChild(reference);
    const e=new globalThis.AuroraCompactSvgTest.RenderEngine({canvas,viewport:{width:128,height:384},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
    await e.loadDocument(html,base);e.flushLayout();e.paint();
    const c=canvas.getContext('2d');
    return names.map((name,i)=>{
      const a=c.getImageData(0,i*64,64,64).data,b=c.getImageData(64,i*64,64,64).data;
      let mismatch=0,coloredCompact=0,coloredExpanded=0;
      for(let p=0;p<a.length;p+=4){
        if(a[p]!==b[p]||a[p+1]!==b[p+1]||a[p+2]!==b[p+2]||a[p+3]!==b[p+3])mismatch++;
        if(a[p]<200&&a[p+2]>a[p])coloredCompact++;
        if(b[p]<200&&b[p+2]>b[p])coloredExpanded++;
      }
      return {name,mismatch,coloredCompact,coloredExpanded,comparedPixels:a.length/4};
    });
  },{html,base,names:cases.map(x=>x[0])});
  await page.waitForFunction(()=>document.querySelector('iframe').contentDocument?.readyState==='complete',null,{timeout:10000});
  await page.screenshot({path:out+'/compact-vs-expanded-native-reference.png'});
  await writeFile(out+'/result.json',JSON.stringify(results,null,2)+'\n');
  for(const row of results){assert.ok(row.coloredCompact>0&&row.coloredExpanded>0,JSON.stringify(row));assert.equal(row.mismatch,0,JSON.stringify(row));}
  console.log('AURORA_COMPACT_SVG_INLINE_PAINT_EXACT',JSON.stringify(results));
}finally{if(browser)await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
