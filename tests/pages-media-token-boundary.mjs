import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import pw from './cdp.mjs';

// Original local geometry fixture for CSS media-condition token boundaries.
// No real page content or assets. Match a native browser at the same viewports.
const mode=process.env.AURORA_MEDIA_BOUNDARY_EXPECT_BASELINE==='1'?'baseline':'candidate';
const out='artifacts/media-token-boundary';
await mkdir(out,{recursive:true});
const tests=[
 ['compact-and','(min-width: 600px)and (max-height: 500px)',true],
 ['compact-only-screen','only screen and (max-height: 500px)and (min-width: 600px)',true],
 ['compact-false-and','(min-width: 700px)and (max-height: 500px)',false],
 ['spaced-and','(min-width: 600px) and (max-height: 500px)',true],
 ['compact-or','(min-width: 700px)or (max-height: 500px)',true],
 ['spaced-or','(min-width: 700px) or (max-height: 500px)',true],
 ['nested','((min-width: 600px)and (max-height: 500px)) and (orientation: landscape)',true],
 ['unknown-nested-string','(unknown: fn(" and ")) or (min-width: 600px)',true],
 ['unknown-nested-false','(unknown: fn(" or "))and (min-width: 600px)',false],
 ['comment-before','(min-width: 600px)/**/and (max-height: 500px)',true],
 ['comment-after','(min-width: 600px)and/**/(max-height: 500px)',true],
 ['invalid-function-and','(min-width: 600px)and(max-height: 500px)',false],
 ['invalid-function-or','(min-width: 700px)or(max-height: 500px)',false],
 ['invalid-merged-type','screenand (min-width: 600px)',false],
 ['invalid-merged-keyword','(min-width: 600px)andnot (max-height: 500px)',false],
 ['invalid-adjacent-ident','(min-width: 600px)xand (max-height: 500px)',false],
 ['invalid-mixed','(min-width: 600px)and (max-height: 500px) or (min-width: 600px)',false],
 ['invalid-mixed-spaced','(min-width: 600px) and (max-height: 500px) or (min-width: 600px)',false],
 ['valid-grouped-mixed','((min-width: 600px)and (max-height: 500px)) or (min-width: 700px)',true],
 ['comma-list','(min-width: 700px),(max-height: 500px)',true]
];
const css='html{font-size:90%;margin:0;background:#fff}body{margin:0}.panel{position:absolute;top:24%;left:0;width:100%}.brand{height:60px;width:220px;background:#315a91;margin:0 auto}.search{width:70%;height:40px;background:#c9d4df;margin:12px auto 0}.probe{position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;color:rgb(11,22,33)}@media (max-height:590px){.panel{top:20%}}@media only screen and (max-height: 595px)and (min-width: 590px){.panel{top:7em}}'+tests.map(([name,q])=>'@media '+q+'{#'+name+'{color:rgb(77,88,99)}}').join('');
const html='<!doctype html><style>'+css+'</style><div id="panel" class="panel"><div id="brand" class="brand"></div><div id="search" class="search"></div></div>'+tests.map(([name])=>'<div id="'+name+'" class="probe"></div>').join('');
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><body style="margin:0"></body>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'MediaBoundaryTest',target:'es2020',write:false,logLevel:'silent',
  plugins:[{name:'scripts-disabled',setup(builder){
    builder.onResolve({filter:/^\.\/js\/runtime$/},args=>({path:args.path,namespace:'media-boundary-test'}));
    builder.onLoad({filter:/.*/,namespace:'media-boundary-test'},()=>({contents:"export class ScriptRuntime { static async create(){throw new Error('Page scripts disabled');} }",loader:'js'}));
  }}]});
let browser;
try{
  browser=await pw.chromium.launch();const page=await browser.newPage({viewport:{width:1280,height:700}});
  await page.goto(base);await page.evaluate(bundle.outputFiles[0].text);
  await page.evaluate(async({html,base})=>{
    const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;left:0;top:0;width:640px;height:400px';document.body.appendChild(canvas);
    const e=new globalThis.MediaBoundaryTest.RenderEngine({canvas,viewport:{width:640,height:400},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{scripting:'none'}});
    globalThis.mediaEngine=e;await e.loadDocument(html,base+'/fixture.html');e.flushLayout();e.paint();
    const reference=document.createElement('iframe');reference.style.cssText='position:absolute;left:640px;top:0;border:0;width:640px;height:400px';reference.setAttribute('sandbox','allow-same-origin');reference.srcdoc=html;document.body.appendChild(reference);
  },{html,base});
  await page.waitForFunction(()=>document.querySelector('iframe').contentDocument?.readyState==='complete',null,{timeout:10000});
  const matrix=await page.evaluate(tests=>{
    const e=globalThis.mediaEngine,ref=document.querySelector('iframe'),w=ref.contentWindow,d=ref.contentDocument;
    return tests.map(([name,q,expected])=>({name,q,expected,
      guest:e.document.getElementById(name)._computedStyle.color.r===77,
      reference:w.getComputedStyle(d.getElementById(name)).color==='rgb(77, 88, 99)'}));
  },tests);
  for(const row of matrix)assert.equal(row.reference,row.expected,'native oracle '+JSON.stringify(row));
  if(mode==='baseline'){
    assert.equal(matrix.find(x=>x.name==='compact-and').guest,false);
    assert.equal(matrix.find(x=>x.name==='compact-only-screen').guest,false);
    assert.equal(matrix.find(x=>x.name==='spaced-and').guest,true);
  }else for(const row of matrix)assert.equal(row.guest,row.reference,JSON.stringify(row));
  const measure=()=>page.evaluate(()=>{
    const e=globalThis.mediaEngine,ref=document.querySelector('iframe'),w=ref.contentWindow,d=ref.contentDocument;
    e.flushLayout();e.paint();
    const values=['panel','brand','search'].map(id=>{
      const el=e.document.getElementById(id),box=el._primaryBox,rb=d.getElementById(id).getBoundingClientRect(),cs=el._computedStyle,rs=w.getComputedStyle(d.getElementById(id));
      return {id,guestY:box.y,refY:rb.y,guestTop:cs.get('top'),refTop:rs.top,guestFont:cs.fontSizePx,refFont:rs.fontSize,delta:rb.y-box.y};
    });
    return {viewport:[e.viewport.width,e.viewport.height],values};
  });
  const states=[];
  for(const [width,height] of [[640,400],[580,400],[640,650],[640,400]]){
    await page.evaluate(({width,height})=>{
      const e=globalThis.mediaEngine,ref=document.querySelector('iframe');ref.style.width=width+'px';ref.style.height=height+'px';e.setViewport(width,height);e.flushLayout();e.paint();
    },{width,height});
    await new Promise(r=>setTimeout(r,80));
    const state=await measure();states.push(state);
    if(width===640&&height===400&&mode==='baseline'){
      for(const row of state.values)assert.ok(row.delta>20&&row.delta<22,JSON.stringify(row));
      assert.equal(state.values[0].guestTop,'20%');
    }else for(const row of state.values)assert.ok(Math.abs(row.delta)<.1,JSON.stringify(row));
  }
  await page.screenshot({path:out+'/'+mode+'-guest-and-reference.png'});
  const evidence={mode,matrix,states};
  await writeFile(out+'/result.json',JSON.stringify(evidence,null,2)+'\n');
  console.log('MEDIA_TOKEN_BOUNDARY_'+mode.toUpperCase(),JSON.stringify(evidence));
}finally{if(browser)await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
