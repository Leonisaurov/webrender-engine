/** Real Aurora guest differential: native QuickJS versus native Lua+translated host bridge. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import pw from './cdp.mjs';
import { parseJs } from '../scripts/converter/vendor/jsParser.ts';
import { traducir } from '../scripts/converter/vendor/jsToLua.ts';

const source = `
async function main() {
  console.log("ASYNC:start");
  let cancelled=setTimeout(()=>console.log("ASYNC:BAD cancelled"),10);
  clearTimeout(cancelled);
  setTimeout(()=>console.log("ASYNC:zero timer"),0);
  queueMicrotask(()=>{console.log("ASYNC:micro");Promise.resolve().then(()=>console.log("ASYNC:nested promise"))});
  Promise.resolve().then(()=>{console.log("ASYNC:promise");queueMicrotask(()=>console.log("ASYNC:nested"))});
  await new Promise(r=>setTimeout(r,20));
  console.log("ASYNC:timer");
  let id; let n=0;
  await new Promise(done=>{id=setInterval(()=>{n++;console.log("ASYNC:tick"+n);if(n===2){clearInterval(id);done()}},10)});
  console.log("ASYNC:interval complete");
  const response=await fetch("async-fixture/json",{method:"POST",body:"payload",headers:{"x-test":"ok"}});
  console.log("ASYNC:http:"+response.status+":"+response.ok+":"+response.bodyUsed);
  const body=await response.json();
  console.log("ASYNC:json:"+body.answer+":"+response.bodyUsed);
  try{await response.text()}catch(e){console.log("ASYNC:consumed")}
  const missing=await fetch("async-fixture/missing");
  console.log("ASYNC:missing:"+missing.status+":"+missing.ok+":"+await missing.text());
  try{await fetch("file:///forbidden")}catch(e){console.log("ASYNC:policy rejection")}
  console.log("ASYNC:done");
}
main();
console.log("ASYNC:sync end");
`;
const expected = [
  'ASYNC:start','ASYNC:sync end','ASYNC:micro','ASYNC:promise','ASYNC:nested promise','ASYNC:nested','ASYNC:zero timer',
  'ASYNC:timer','ASYNC:tick1','ASYNC:tick2','ASYNC:interval complete',
  'ASYNC:http:200:true:false','ASYNC:json:42:true','ASYNC:consumed',
  'ASYNC:missing:404:false:missing','ASYNC:policy rejection','ASYNC:done'
];
const root=resolve('dist');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.lua':'text/plain','.woff2':'font/woff2','.png':'image/png'};
let posts=0, slowStarted=0, slowClosed=0;
const route='/webrender-engine/';
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(pathname===route+'async-fixture/json'){
      let body='';for await(const chunk of req)body+=chunk;
      assert.equal(req.method,'POST');assert.equal(req.headers['x-test'],'ok');assert.equal(body,'payload');posts++;
      res.writeHead(200,{'Content-Type':'application/json'});res.end('{"answer":42}');return;
    }
    if(pathname===route+'async-fixture/missing'){res.writeHead(404,{'Content-Type':'text/plain'});res.end('missing');return;}
    if(pathname===route+'async-fixture/slow'){
      slowStarted++; const timer=setTimeout(()=>{res.writeHead(200,{'Content-Type':'text/plain'});res.end('late');},1500);
      res.on('close',()=>{clearTimeout(timer);if(!res.writableEnded)slowClosed++;});return;
    }
    if(!pathname.startsWith(route)){res.writeHead(404);res.end();return;}
    const target=resolve(root,decodeURIComponent(pathname.slice(route.length))||'index.html');
    if(!target.startsWith(root+'/')){res.writeHead(403);res.end();return;}
    const file=await readFile(target);res.writeHead(200,{'Content-Type':mime[extname(target)]||'application/octet-stream','Cache-Control':'no-store'});res.end(file);
  }catch(error){res.writeHead(404);res.end('not found');}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+route;
const vendor='scripts/converter/vendor/';
const prelude=await Promise.all(['jsrt.lua','jsrt-async.lua','jsrt-aurora-host.lua'].map(x=>readFile(vendor+x,'utf8')));
const translate=js=>{
 const t=traducir(parseJs(js),{hostAsync:true});
 assert.equal(t.requiereHostAsync,true);
 return prelude.join('\n')+'\nJ.installAuroraAsyncHost()\n'+t.lua;
};
const html=(script,lang)=>'<!doctype html><html><head><meta charset="utf-8"></head><body><p id="probe">async probe</p><script'+(lang==='lua'?' type="text/lua"':'')+'>'+script+'\n</script></body></html>';
let browser;
try{
 browser=await pw.chromium.launch();
 const page=await browser.newPage({viewport:{width:1100,height:800}});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>typeof window.__auroraRunPlayground==='function'&&window.__ENGINE__?.ready,null,{timeout:30000});
 async function load(script,language){
  await page.evaluate(({content,language})=>window.__auroraRunPlayground(content,language),{content:html(script,language),language});
 }
 async function logs(){
  return page.evaluate(()=>window.__ENGINE__.consoleEntries.map(e=>({message:e.parts.map(String).join(' '),level:e.level})));
 }
 async function markers(){
  return (await logs()).map(e=>e.message).filter(x=>x.includes('ASYNC:')).map(x=>x.slice(x.indexOf('ASYNC:')));
 }
 for(const language of ['javascript','lua']){
   await load(language==='lua'?translate(source):source,language);
   try{await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ').includes('ASYNC:done')),null,{timeout:30000});}
   catch(error){console.error(language,await logs());throw error;}
   assert.deepEqual(await markers(),expected,language+' guest trace');
   assert.deepEqual((await logs()).filter(x=>x.level==='error'),[],language+' errors');
   console.log('NATIVE_ASYNC_HOST_'+language.toUpperCase()+'_OK',expected.length,'markers');
 }
 assert.equal(posts,2,'both real native guests made actual POST through Aurora policy');
 const slow='fetch("async-fixture/slow").then(()=>console.log("ASYNC:BAD late network"));setTimeout(()=>console.log("ASYNC:BAD late timer"),1500);';
 for(const language of ['javascript','lua']){
   const beforeStarted=slowStarted,beforeClosed=slowClosed;
   await load(language==='lua'?translate(slow):slow,language);
   for(let i=0;i<50&&slowStarted===beforeStarted;i++) await new Promise(r=>setTimeout(r,50));
   assert.equal(slowStarted,beforeStarted+1,language+' real host request started before teardown');
   await page.evaluate(()=>window.__auroraRunPlayground('<p id="new">new document</p>','static'));
   for(let i=0;i<30&&slowClosed===beforeClosed;i++) await new Promise(r=>setTimeout(r,50));
   assert.equal(slowClosed,beforeClosed+1,language+' document replacement aborted pending native fetch');
   await new Promise(r=>setTimeout(r,1600));
   assert.equal((await markers()).some(x=>x.includes('BAD')),false,language+' no late callbacks after replacement');
   assert.deepEqual((await logs()).filter(x=>x.level==='error'),[],language+' no stale guest error');
   console.log('NATIVE_ASYNC_HOST_TEARDOWN_'+language.toUpperCase()+'_OK');
 }
 // The real Playground Worker must now accept and package the same supported
 // async network program, keeping the original as a separate static draft.
 await page.evaluate(()=>{
   const select=document.getElementById('play-script-language');
   select.value='javascript';select.dispatchEvent(new Event('change',{bubbles:true}));
 });
 await page.waitForFunction(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar'),null,{timeout:30000});
 await page.evaluate(src=>{
   for(const [key,value] of Object.entries({html:'<p id="probe">async conversion</p>',css:'',javascript:src})){
     const field=document.getElementById('play-'+key);field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));
   }
 },source);
 const original=await page.evaluate(()=>document.getElementById('play-example').value);
 // Async/host APIs are supported only by the fidelity profile. The readable
 // mode must refuse the identical source without a copy, run, or fallback.
 await page.evaluate(()=>{
   const mode=document.getElementById('play-convert-strategy');
   if(mode.value!=='fidelity')throw Error('Fidelity must be the default strategy');
   mode.value='readable';mode.dispatchEvent(new Event('change',{bubbles:true}));
   document.getElementById('play-convert').click();
 });
 await page.waitForFunction(()=>!document.getElementById('play-convert').disabled&&document.getElementById('play-state').textContent.includes('Original intacto'),null,{timeout:30000});
 const refused=await page.evaluate(()=>({id:document.getElementById('play-example').value,code:document.getElementById('play-javascript').value,language:document.getElementById('play-script-language').value,policy:window.__ENGINE__.pageScripting}));
 assert.equal(refused.id,original);assert.equal(refused.code,source);assert.equal(refused.language,'javascript');
 assert.deepEqual(refused.policy,{lua:false,javascript:false});assert.equal(posts,2,'Readable refusal cannot perform network work');
 console.log('READABLE_ASYNC_REFUSAL_NO_FALLBACK_OR_EXECUTION_OK');
 await page.evaluate(()=>{
   const mode=document.getElementById('play-convert-strategy');mode.value='fidelity';mode.dispatchEvent(new Event('change',{bubbles:true}));
   document.getElementById('play-convert').click();
 });
 try{await page.waitForFunction(()=>!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent!=='Convirtiendo…',null,{timeout:30000});}
 catch(error){console.error('Converter state',await page.evaluate(()=>({state:document.getElementById('play-state').textContent,run:document.getElementById('play-run').disabled,convert:document.getElementById('play-convert').disabled,language:document.getElementById('play-script-language').value})));throw error;}
 const generated=await page.evaluate(()=>({state:document.getElementById('play-state').textContent,code:document.getElementById('play-lua').value,selection:document.getElementById('play-example').value,language:document.getElementById('play-script-language').value,policy:window.__ENGINE__.pageScripting}));
 assert.equal(generated.language,'lua',generated.state);
 assert.notEqual(generated.selection,original);assert.match(generated.code,/J.installAuroraAsyncHost/);
 assert.deepEqual(generated.policy,{lua:false,javascript:false});assert.equal(posts,2);
 // A saved fidelity async copy must remain static when the document is reopened.
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>!document.getElementById('play-run').disabled&&window.__ENGINE__?.ready&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'),null,{timeout:30000});
 const reopened=await page.evaluate(()=>{const work=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2'));return {id:document.getElementById('play-example').value,policy:window.__ENGINE__.pageScripting,code:work.drafts.find(d=>d.id===work.active)?.code};});
 assert.equal(reopened.id,generated.selection);assert.equal(reopened.code.runtime,'jsrt-async');assert.equal(reopened.code.strategy,'fidelity');
 assert.deepEqual(reopened.policy,{lua:false,javascript:false});assert.equal(posts,2,'No native network execution before Run');
 await page.evaluate(()=>document.getElementById('play-run').click());
 try{await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ').includes('ASYNC:done')),null,{timeout:30000});}
 catch(error){console.error('Worker converted guest',await logs());throw error;}
 assert.deepEqual(await markers(),expected);
 assert.equal(posts,3,'Worker-generated native Lua made third authenticated local fixture request');
 console.log('PLAYGROUND_WORKER_ASYNC_TIMERS_FETCH_NATIVE_LUA_OK');
 // Re-run the exact previously qualified JS-1B timer lifecycle corpus on this isolated preview.
 await new Promise((resolve,reject)=>{
   const p=spawn(process.execPath,['tests/js1b-timer-lifecycle.mjs'],{stdio:'inherit',env:{...process.env,BASE_URL:base.replace(/\/$/,'')}});
   p.once('error',reject);p.once('exit',code=>code===0?resolve():reject(Error('JS-1B timer lifecycle exit '+code)));
 });
}finally{
 await browser?.close();
 await new Promise(r=>server.close(r));
}
