/** Real Aurora guest differential: native QuickJS versus native Lua+translated host bridge. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import pw from './cdp.mjs';

const root=resolve('dist');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.lua':'text/plain','.woff2':'font/woff2','.png':'image/png'};
let posts=0, slowStarted=0, slowClosed=0, denied=0;
const route='/webrender-engine/';
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(pathname===route+'raw-fixture/bytes'){
      let body='';for await(const chunk of req)body+=chunk;
      if(req.method==='POST'){assert.equal(req.headers['x-test'],'raw');assert.equal(body,'payload');posts++;}
      res.writeHead(206,{'Content-Type':'application/octet-stream','X-Probe':'raw','Cache-Control':'no-store'});res.end(Buffer.from([0,127,128,255,65,195,169,0]));return;
    }
    if(pathname===route+'raw-fixture/large'){
      res.writeHead(200,{'Content-Type':'application/octet-stream'});
      res.end(Buffer.alloc(1024*1024+1,255));return;
    }
    if(pathname===route+'raw-fixture/redirect'){
      res.writeHead(302,{'Location':route+'raw-fixture/denied'});res.end();return;
    }
    if(pathname===route+'raw-fixture/denied'){denied++;res.writeHead(200);res.end('not authorized');return;}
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

const html=(script,lang)=>'<!doctype html><html><head><meta charset="utf-8"></head><body><p id="probe">raw network probe</p><script'+(lang==='lua'?' type="text/lua"':'')+'>'+script+'\n</script></body></html>';
const js = `async function main(){
 const r=await fetch('raw-fixture/bytes',{method:'POST',body:'payload',headers:{'x-test':'raw'}});
 const clone=r.clone();const c2=r.clone();
 console.log('RAW:status:'+r.status+':'+r.ok+':'+r.headers.get('content-type')+':'+r.headers.get('X-Probe')+':'+r.bodyUsed);
 console.log('RAW:bytes:'+Array.from(new Uint8Array(await r.arrayBuffer())).join(',')+':'+r.bodyUsed+':'+clone.bodyUsed);
 console.log('RAW:clone:'+Array.from(new Uint8Array(await clone.arrayBuffer())).join(',')+':'+clone.bodyUsed);
 console.log('RAW:text:'+Array.from(await c2.text()).map(c=>c.codePointAt(0)).join(','));
 try{await r.text()}catch(e){console.log('RAW:consumed')}
 let x=new XMLHttpRequest();
 x.onreadystatechange=()=>console.log('RAW:state:'+x.readyState);
 x.open('GET','raw-fixture/bytes');x.responseType='arraybuffer';
 x.onload=()=>console.log('RAW:xhr:'+x.status+':'+x.getResponseHeader('x-probe')+':'+Array.from(new Uint8Array(x.response)).join(','));
 x.onloadend=()=>console.log('RAW:xhr done');x.onerror=()=>console.log('RAW:BAD error');x.send();
}
main();`;
const lua = `task.spawn(function()
 local function bytes(s) local a={} for i=1,#s do a[i]=string.byte(s,i) end return table.concat(a,",") end
 local r=task.await(fetch("raw-fixture/bytes",{method="POST",body="payload",headers={{"x-test","raw"}}}))
 local clone=r.clone();local c2=r:clone()
 print("RAW:status:"..r.status..":"..tostring(r.ok)..":"..r.headers.get("content-type")..":"..r.headers:get("X-Probe")..":"..tostring(r.bodyUsed))
 print("RAW:bytes:"..bytes(r.arrayBuffer())..":"..tostring(r.bodyUsed)..":"..tostring(clone.bodyUsed))
 print("RAW:clone:"..bytes(clone:arrayBuffer())..":"..tostring(clone.bodyUsed))
 local cp={} for _,v in utf8.codes(c2.text()) do cp[#cp+1]=v end
 print("RAW:text:"..table.concat(cp,","))
 assert(not pcall(r.text));assert(not pcall(r.clone));print("RAW:consumed")
 local x=XMLHttpRequest.new()
 x.onreadystatechange=function() print("RAW:state:"..x.readyState) end
 x:open("GET","raw-fixture/bytes");x.responseType="arraybuffer"
 x.onload=function() print("RAW:xhr:"..x.status..":"..x:getResponseHeader("x-probe")..":"..bytes(x.response)) end
 x.onloadend=function() print("RAW:xhr done") end
 x.onerror=function() print("RAW:BAD error") end
 x:send()
end)`;
const expected=[
 'RAW:status:206:true:application/octet-stream:raw:false',
 'RAW:bytes:0,127,128,255,65,195,169,0:true:false',
 'RAW:clone:0,127,128,255,65,195,169,0:true',
 'RAW:text:0,127,65533,65533,65,233,0','RAW:consumed',
 'RAW:state:1','RAW:state:2','RAW:state:3','RAW:state:4','RAW:xhr:206:raw:0,127,128,255,65,195,169,0','RAW:xhr done'
];
let browser;
try {
 browser=await pw.chromium.launch();const page=await browser.newPage({viewport:{width:1100,height:800}});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>typeof window.__auroraRunPlayground==='function'&&window.__ENGINE__?.ready,null,{timeout:30000});
 async function load(script,language){
  await page.evaluate(({content,language})=>window.__auroraRunPlayground(content,language),{content:html(script,language),language});
 }
 async function logs(){return page.evaluate(()=>window.__ENGINE__.consoleEntries.map(e=>({message:e.parts.map(String).join(' '),level:e.level})));}
 async function markers(){return (await logs()).map(x=>x.message).filter(x=>x.startsWith('RAW:'));}
 async function until(marker){try{await page.waitForFunction(m=>window.__ENGINE__.consoleEntries.some(e=>e.parts.map(String).join(' ')===m),marker,{timeout:30000});}catch(e){console.error(await logs());throw e;}}
 for(const [lang,script] of [['javascript',js],['lua',lua]]){
  await load(script,lang);await until('RAW:xhr done');
  assert.deepEqual(await markers(),expected,lang+' raw differential');
  assert.deepEqual((await logs()).filter(x=>x.level==='error'),[]);
  console.log('RAW_FETCH_XHR_'+lang.toUpperCase()+'_OK');
 }
 assert.equal(posts,2);
 await load(`task.spawn(function()
  local function rejected(url)
    local ok,e=pcall(function() return task.await(fetch(url)) end)
    assert(not ok,tostring(e))
  end
  rejected("raw-fixture/large");print("RAW:cap")
  rejected("raw-fixture/redirect");print("RAW:redirect")
  rejected("https://example.invalid/denied");print("RAW:virtual origin")
  rejected("file:///forbidden");print("RAW:scheme")
  local x=XMLHttpRequest.new(); x:open("GET","raw-fixture/redirect")
  x.onerror=function() assert(x.status==0 and x.readyState==4 and x.response==nil);print("RAW:xhr error") end
  x.onload=function() error("redirect became XHR success") end
  x.onloadend=function() print("RAW:error end") end
  x:send()
end)`,'lua');
 await until('RAW:error end');
 assert.deepEqual(await markers(),['RAW:cap','RAW:redirect','RAW:virtual origin','RAW:scheme','RAW:xhr error','RAW:error end']);
 assert.equal(denied,0,'redirect never reaches denied endpoint');
 assert.deepEqual((await logs()).filter(x=>x.level==='error'),[]);
 console.log('RAW_FETCH_CAP_AND_POLICY_OK');
 await load(`local n=0
 local x=XMLHttpRequest.new()
 x:addEventListener("readystatechange",function() n=n+1;print("RAW:once:"..x.readyState) end,{once=true})
 x:open("GET","async-fixture/slow")
 x.onabort=function() assert(x.readyState==4 and x.status==0);print("RAW:abort") end
 x.onload=function() error("aborted XHR loaded") end
 x.onloadend=function() print("RAW:abort end") end
 x:send()
 setTimeout(function() x:abort();assert(x.readyState==0 and n==1) end,300)
 local fast=XMLHttpRequest.new();fast:open("GET","raw-fixture/bytes")
 fast.onload=function() print("RAW:fast") end;fast:send()
 local timed=XMLHttpRequest.new();timed:open("GET","async-fixture/slow");timed.timeout=300
 timed.ontimeout=function() assert(timed.readyState==4 and timed.status==0);print("RAW:timeout") end
 timed.onload=function() error("timed out XHR loaded") end
 timed.onloadend=function() print("RAW:timeout end") end;timed:send()
`,'lua');
 await until('RAW:abort end');await until('RAW:timeout end');
 assert.deepEqual((await markers()).sort(),['RAW:once:1','RAW:fast','RAW:abort','RAW:abort end','RAW:timeout','RAW:timeout end'].sort());
 assert.ok((await markers()).indexOf('RAW:fast')<(await markers()).indexOf('RAW:abort'),'fast response beats aborted slow');
 await new Promise(r=>setTimeout(r,100));assert.equal(slowStarted,2);assert.equal(slowClosed,2,'both actual host HTTP sockets aborted');
 console.log('RAW_XHR_ONCE_TIMEOUT_ABORT_CONCURRENT_OK');
 await load(`local x=XMLHttpRequest.new();x:open("GET","async-fixture/slow");x.onload=function() print("RAW:BAD stale") end;x:send()
 print("RAW:replacement started")`,'lua');
 await until('RAW:replacement started');
 for(let i=0;i<100&&slowStarted<3;i++)await new Promise(r=>setTimeout(r,20));
 assert.equal(slowStarted,3);
 await page.evaluate(()=>window.__auroraRunPlayground('<p>replacement</p>','static'));
 for(let i=0;i<100&&slowClosed<3;i++)await new Promise(r=>setTimeout(r,20));
 assert.equal(slowClosed,3);assert.ok(!(await markers()).includes('RAW:BAD stale'));
 console.log('RAW_XHR_REPLACEMENT_ABORT_OK');
} finally {await browser?.close();await new Promise(r=>server.close(r));}
