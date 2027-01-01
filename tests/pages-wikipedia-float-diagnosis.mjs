import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { resolve,extname } from 'node:path';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import pw from './cdp.mjs';
const out='artifacts/wiki-float-diagnosis';await mkdir(out,{recursive:true});
const root=resolve('public/target-sites');
const adapted=await readFile(root+'/wiki.html','utf8'),raw=await readFile(root+'/wiki-raw.html','utf8');
const fixedRule='<style>figure.mw-halign-right{float:right;clear:right;display:block;width:250px;margin:0 0 .5em 1em}figure.mw-halign-right img{display:block}</style>';
const tableRule='<style>figure.mw-halign-right{float:right;clear:right;display:table;width:auto;margin:0 0 .5em 1em}figure.mw-halign-right img{display:block}figure.mw-halign-right figcaption{display:table-caption;caption-side:bottom}</style>';
const insert=(html,css)=>html.replace('</head>',css+'</head>');
const fixtures={
 'wiki.html':{kind:'exact local adapted source',html:adapted},
 'wiki-raw.html':{kind:'exact raw source; external requests deliberately blocked',html:raw},
 'wiki-float-fixed-probe.html':{kind:'controlled added float:right fixed-width rule; not Wikipedia CSS',html:insert(adapted,fixedRule)},
 'wiki-float-table-probe.html':{kind:'controlled added float:right auto-width table caption rule; not Wikipedia CSS',html:insert(adapted,tableRule)},
};
const requested=[];
const server=createServer(async(req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1');
 requested.push(u.pathname);
 try{
  if(u.pathname==='/host'){res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><style>html,body{margin:0;padding:0;background:white}canvas,iframe{position:absolute;left:0;top:0;border:0;display:block}</style><body></body>');return;}
  const leaf=u.pathname.replace(/^\/target-sites\//,'');
  if(fixtures[leaf]){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(fixtures[leaf].html);return;}
  if(!leaf.startsWith('assets/'))throw Error('not an asset');
  const p=resolve(root,leaf);if(!p.startsWith(root+'/assets/'))throw Error('bad path');
  const mime={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webp':'image/webp','.gif':'image/gif'}[extname(p)]??'application/octet-stream';
  const bytes=await readFile(p);res.writeHead(200,{'content-type':mime});res.end(bytes);
 }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const report={externalNetwork:'Blocked before transmission via browser interception and host resolver; no live Wikipedia fetch',fixtures:[],requests:[]};
let browser;
try{
 const bundled=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'WikiDiagnosis',target:'es2020',write:false,logLevel:'silent',
 plugins:[{name:'script-disabled',setup(b){b.onResolve({filter:/^\.\/js\/runtime$/},a=>({path:a.path,namespace:'wiki-no-runtime'}));b.onLoad({filter:/.*/,namespace:'wiki-no-runtime'},()=>({contents:"export class ScriptRuntime { static async create(){throw new Error('disabled for offline characterization');} }",loader:'js'}));}}]});
 browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
 for(const size of [{width:900,height:700},{width:1280,height:800}]){
  const guest=await browser.newPage({viewport:size,deviceScaleFactor:1});const ref=await browser.newPage({viewport:size,deviceScaleFactor:1});
  for(const [label,page] of [['aurora',guest],['chromium',ref]]){
   page.on('Fetch.requestPaused',event=>{let local=false;try{const url=new URL(event.request.url);local=url.origin===base||url.protocol==='data:'||url.protocol==='blob:'||url.protocol==='about:';}catch{};if(!local)report.requests.push({renderer:label,blocked:true,url:event.request.url});page.send(local?'Fetch.continueRequest':'Fetch.failRequest',local?{requestId:event.requestId}:{requestId:event.requestId,errorReason:'BlockedByClient'}).catch(()=>{});});
   await page.send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
   await page.goto(base+'/host');
  }
  await guest.evaluate(bundled.outputFiles[0].text);
  for(const [name,fixture] of Object.entries(fixtures)){
   const url=base+'/target-sites/'+name;
   const record={name,kind:fixture.kind,viewport:size};
   await guest.evaluate(async({html,url,size})=>{
    globalThis.wikiEngine?.destroy();document.body.replaceChildren();
    const c=document.createElement('canvas');c.style.cssText='width:'+size.width+'px;height:'+size.height+'px';document.body.appendChild(c);
    globalThis.wikiEngine=new WikiDiagnosis.RenderEngine({canvas:c,viewport:size,dpr:1,pageScripting:{javascript:false,lua:false},showScrollbars:false});
    await wikiEngine.loadDocument(html,url);wikiEngine.flushLayout();wikiEngine.paint();
   },{html:fixture.html,url,size});
   await ref.evaluate(({url,size})=>{document.body.replaceChildren();const f=document.createElement('iframe');f.setAttribute('sandbox','allow-same-origin');f.style.cssText='width:'+size.width+'px;height:'+size.height+'px';f.src=url;document.body.appendChild(f);},{url,size});
   await ref.waitForFunction(url=>{const f=document.querySelector('iframe');return f.contentDocument?.URL===url&&f.contentDocument?.readyState==='complete';},url,{timeout:15000});
   // Wait for bounded local images, then measure exact stored markup in both.
   await guest.waitForTimeout(150);
   record.aurora=await guest.evaluate(()=>{
    const e=wikiEngine;e.flushLayout();e.paint();
    const info=id=>{const el=e.document.getElementById(id),b=el?._primaryBox,cs=el?._computedStyle;if(!el||!cs)return null;return {tag:el.tagName,display:cs.display,float:cs.get('float'),clear:cs.get('clear'),width:cs.get('width'),box:b?{x:b.x,y:b.y,w:b.width,h:b.height,contentX:b.contentX,contentW:b.contentW}:null};};
    return {body:info(e.document.body.id)||{box:{x:e.document.body._primaryBox?.x,w:e.document.body._primaryBox?.width}},figures:['mwCw','mwAS8'].map(info),images:['mwDQ','mwATE'].map(info),sheets:e.getStylesheetDiagnostics?.()??null,documentHeight:e.documentHeight};
   });
   record.chromium=await ref.evaluate(()=>{
    const f=document.querySelector('iframe'),d=f.contentDocument,w=f.contentWindow;
    const info=el=>{if(!el)return null;const cs=w.getComputedStyle(el),r=el.getBoundingClientRect();return {tag:el.tagName,display:cs.display,float:cs.cssFloat,clear:cs.clear,width:cs.width,box:{x:r.x+w.scrollX,y:r.y+w.scrollY,w:r.width,h:r.height},naturalWidth:el.naturalWidth??null};};
    return {body:info(d.body),figures:['mwCw','mwAS8'].map(id=>info(d.getElementById(id))),images:['mwDQ','mwATE'].map(id=>info(d.getElementById(id))),sheets:[...d.styleSheets].map(s=>({href:s.href,rules:(()=>{try{return s.cssRules.length;}catch{return null;}})()})),documentHeight:d.documentElement.scrollHeight};
   });
   if(name==='wiki.html'||name==='wiki-float-table-probe.html'||name==='wiki-float-fixed-probe.html'){
    for(let idx=0;idx<2;idx++){
     // Each figure's own document coordinates are recorded before independent
     // screenshots; this is geometry evidence, not a falsely aligned pixel diff.
     const ay=Math.max(0,(record.aurora.figures[idx]?.box?.y??0)-16);
     const ry=Math.max(0,(record.chromium.figures[idx]?.box?.y??0)-16);
     await guest.evaluate(y=>{wikiEngine.setRootScroll(0,y,{behavior:'instant'});wikiEngine.paint();},ay);
     await ref.evaluate(y=>document.querySelector('iframe').contentWindow.scrollTo(0,y),ry);
     const prefix=out+'/'+size.width+'-'+name.replace('.html','')+'-'+idx;
     await guest.screenshot({path:prefix+'-aurora.png'});await ref.screenshot({path:prefix+'-chromium.png'});
    }
   }
   report.fixtures.push(record);console.log('WIKI_FLOAT_DIAGNOSIS',JSON.stringify(record));
  }
  await guest.close();await ref.close();
 }
 // Characterization is intentionally not a CSS conformance claim. Exact local
 // fixture must actually include the two original figures in both renderers.
 for(const row of report.fixtures){assert.equal(row.aurora.figures.length,2);assert.ok(row.aurora.figures.every(x=>x?.box)&&row.chromium.figures.every(x=>x?.box),JSON.stringify(row));}
 report.requests=report.requests.map(({renderer,blocked,url})=>({renderer,blocked,url:new URL(url).origin+new URL(url).pathname}));report.localRequests=requested;
 await writeFile(out+'/result.json',JSON.stringify(report,null,2)+'\n');
}finally{if(browser)await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
