import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir,writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import pw from './cdp.mjs';
const out='artifacts/wiki-css-origin-control';await mkdir(out,{recursive:true});
const requests=[];
const css='figure.mw-halign-right{float:right;clear:right;width:200px;margin:0}figure.mw-halign-right .figure-image{display:block;width:200px;height:100px;background:#2060d0}';
const cssServer=createServer((req,res)=>{
 requests.push({path:req.url,origin:req.headers.origin??null,mode:req.headers['sec-fetch-mode']??null});
 res.setHeader('Content-Type','text/css');res.setHeader('Cache-Control','no-store');if(req.url==='/allowed.css')res.setHeader('Access-Control-Allow-Origin','*');res.end(css);
});await new Promise(r=>cssServer.listen(0,'127.0.0.1',r));const styleBase='http://127.0.0.1:'+cssServer.address().port;
const markup=path=>'<!doctype html><html><head><style>html,body{margin:0;background:white}section{display:flow-root;height:230px}.figure-image{display:block;width:200px;height:100px;background:#2060d0}</style><link rel="stylesheet" href="'+styleBase+'/'+path+'.css"></head><body><section><figure id="one" class="mw-halign-right"><div class="figure-image"></div><figcaption>Original local figure one</figcaption></figure></section><section><figure id="two" class="mw-halign-right"><div class="figure-image"></div><figcaption>Original local figure two</figcaption></figure></section></body></html>';
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.setHeader('Cache-Control','no-store');res.end(req.url==='/blocked'?markup('blocked'):req.url==='/allowed'?markup('allowed'):'<!doctype html><style>html,body{margin:0;padding:0;background:white}canvas{display:block}</style><body></body>');});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const size={width:900,height:560};let browser;
try{
 const bundle=await build({entryPoints:['src/engine/engine.ts'],bundle:true,platform:'browser',format:'iife',globalName:'FloatOriginProbe',target:'es2020',write:false,logLevel:'silent',plugins:[{name:'no-script',setup(b){b.onResolve({filter:/^\.\/js\/runtime$/},a=>({path:a.path,namespace:'no-cors-probe'}));b.onLoad({filter:/.*/,namespace:'no-cors-probe'},()=>({contents:"export class ScriptRuntime { static async create(){throw new Error('Disabled');} }",loader:'js'}));}}]});
 browser=await pw.chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
 const guest=await browser.newPage({viewport:size,deviceScaleFactor:1});await guest.goto(base+'/host');await guest.evaluate(bundle.outputFiles[0].text);
 const native=await browser.newPage({viewport:size,deviceScaleFactor:1});const rows=[];
 for(const phase of ['blocked','allowed']){
  const start=requests.length;
  const guestStyle=await guest.evaluate(async({html,url,size})=>{
   globalThis.previous?.destroy();document.body.replaceChildren();const c=document.createElement('canvas');c.style.cssText='width:900px;height:560px';document.body.append(c);
   const e=new FloatOriginProbe.RenderEngine({canvas:c,viewport:size,dpr:1,pageScripting:{javascript:false,lua:false},showScrollbars:false});globalThis.previous=e;
   await e.loadDocument(html,url);e.flushLayout();e.paint();
   return ['one','two'].map(id=>{const el=e.document.getElementById(id),b=el._primaryBox;return{id,float:el._computedStyle.get('float'),x:b.x,y:b.y,w:b.width};});
  },{html:markup(phase),url:base+'/'+phase,size});
  const guestRequests=requests.slice(start);await guest.screenshot({path:out+'/'+phase+'-aurora.png'});
  const nativeStart=requests.length;await native.goto(base+'/'+phase,{waitUntil:'domcontentloaded'});
  const nativeStyle=await native.evaluate(()=>['one','two'].map(id=>{const el=document.getElementById(id),b=el.getBoundingClientRect();return{id,float:getComputedStyle(el).cssFloat,x:b.x,y:b.y,w:b.width};}));
  const nativeRequests=requests.slice(nativeStart);await native.screenshot({path:out+'/'+phase+'-chromium.png'});
  const row={phase,guestStyle,nativeStyle,guestRequests,nativeRequests};rows.push(row);console.log('WIKI_CSS_ORIGIN_CONTROL',JSON.stringify(row));
  assert.ok(nativeStyle.every(x=>x.float==='right'&&x.x===700),'native external stylesheet applied');
  assert.ok(guestRequests.some(x=>x.origin===base&&x.mode==='cors'),JSON.stringify(guestRequests));
  assert.ok(nativeRequests.some(x=>x.origin===null&&x.mode==='no-cors'),JSON.stringify(nativeRequests));
  if(phase==='blocked')assert.ok(guestStyle.every(x=>x.float==='none'&&x.x<100),JSON.stringify(row));
  else assert.ok(guestStyle.every(x=>x.float==='right'&&x.x===700),JSON.stringify(row));
 }
 await writeFile(out+'/result.json',JSON.stringify({rows,qualification:'Original local controlled mechanism; not actual Wikipedia response or stylesheet'},null,2)+'\n');
}finally{if(browser)await browser.close();for(const s of [server,cssServer]){s.closeAllConnections?.();await new Promise(r=>s.close(r));}}
