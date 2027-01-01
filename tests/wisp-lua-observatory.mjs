/** Exact Lua-only public demo source: native browser remains inert, actual WISP guest interacts. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import pw from './cdp.mjs';
const base=process.env.BASE_URL,eventsFile=process.env.WISP_FIXTURE_EVENTS;
const prefix='/webrender-engine/target/lua-observatory/';
const remote='https://origin-aurora.example.net'+prefix+'index.html';
const dir='artifacts/wisp-runtime-lab/observatory';
const html=await readFile('public/target/lua-observatory/index.html');
const css=await readFile('public/target/lua-observatory/observatorio.css');
const hash=b=>createHash('sha256').update(b).digest('hex');
await mkdir(dir,{recursive:true});
const events=async()=> (await readFile(eventsFile,'utf8').catch(()=> '')).split('\n').filter(Boolean).map(JSON.parse);
const baseline=(await events()).length;
const server=createServer((req,res)=>{
 if(req.url===prefix+'index.html')res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'}).end(html);
 else if(req.url===prefix+'observatorio.css')res.writeHead(200,{'Content-Type':'text/css','Cache-Control':'no-store'}).end(css);
 else res.writeHead(404).end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await pw.chromium.launch();
try{
 const native=await browser.newPage({viewport:{width:900,height:700},deviceScaleFactor:1});
 await native.goto('http://127.0.0.1:'+server.address().port+prefix+'index.html',{waitUntil:'domcontentloaded'});
 const staticProof=await native.evaluate(()=>{
  const app=document.getElementById('observatory'),expose=document.getElementById('expose');
  expose.click();
  return {runtime:app.dataset.runtime,count:app.dataset.completed,disabled:expose.disabled,scripts:[...document.scripts].map(s=>s.type),status:document.getElementById('runtime').textContent};
 });
 assert.equal(staticProof.runtime,'static');assert.equal(staticProof.count,'0');assert.equal(staticProof.disabled,true);assert.deepEqual(staticProof.scripts,['text/lua']);assert.match(staticProof.status,/Vista estática/);
 await native.screenshot({path:dir+'/ordinary-browser-static.png'});
 const page=await browser.newPage({viewport:{width:1200,height:1100},deviceScaleFactor:1});
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#relay').textContent.startsWith('wss:'),null,{timeout:30000});
 await page.evaluate(url=>{document.querySelector('#hosts').value='origin-aurora.example.net';document.querySelector('#transport-consent').checked=true;document.querySelector('#address').value=url;document.querySelector('#navigation').requestSubmit();},remote);
 await page.waitForFunction(url=>window.__AURORA_LAB_ENGINE__?.ready&&window.__AURORA_LAB_ENGINE__.currentUrl===url&&!document.querySelector('#authorize').disabled,remote,{timeout:45000});
 const attr=async(attr,id='observatory')=>page.evaluate(({attr,id})=>window.__AURORA_LAB_ENGINE__.document.getElementById(id)?.getAttribute(attr),{attr,id});
 const text=async id=>page.evaluate(id=>window.__AURORA_LAB_ENGINE__.document.getElementById(id)?.textContent,id);
 assert.equal(await attr('data-runtime'),'static');assert.equal(await attr('data-completed'),'0');
 await page.evaluate(()=>{document.querySelector('#script-consent').checked=true;document.querySelector('#authorize').click();});
 await page.waitForFunction(()=>window.__AURORA_LAB_ENGINE__?.ready&&document.querySelector('#status').textContent.startsWith('EXPERIMENTAL')&&window.__AURORA_LAB_ENGINE__.document.getElementById('observatory')?.getAttribute('data-runtime')==='lua-only',null,{timeout:45000});
 const runtimes=await page.evaluate(()=>({lua:!!window.__AURORA_LAB_ENGINE__.luaRuntime,js:!!window.__AURORA_LAB_ENGINE__.scriptRuntime,readyLog:window.__AURORA_LAB_ENGINE__.consoleEntries.some(e=>String(e.parts).includes('OBSERVATORIO_LUA_READY'))}));
 assert.deepEqual(runtimes,{lua:true,js:false,readyLog:true});
 await page.evaluate(()=>document.querySelector('#surface').scrollIntoView({block:'center'}));
 async function click(id){
  await page.waitForFunction(id=>!!window.__AURORA_LAB_ENGINE__?.document.getElementById(id)?._primaryBox,id,{timeout:10000});
  const locate=()=>page.evaluate(id=>{const e=window.__AURORA_LAB_ENGINE__,b=e.document.getElementById(id)._primaryBox,c=document.querySelector('#surface').getBoundingClientRect();const localY=b.y+b.height/2-e.rootScroll.y;return{x:c.left+(b.x+b.width/2-e.rootScroll.x)*c.width/e.viewport.width,y:c.top+localY*c.height/e.viewport.height,localY,viewport:e.viewport.height,centerX:c.left+c.width/2,centerY:c.top+c.height/2};},id);
  let where=await locate();
  if(where.localY<10||where.localY>where.viewport-10){
   // Real wheel over Aurora canvas, as the user reveals controls below fold.
   await page.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:where.centerX,y:where.centerY,deltaX:0,deltaY:where.localY-where.viewport/2});
   await page.waitForFunction(id=>{const e=window.__AURORA_LAB_ENGINE__,b=e.document.getElementById(id)?._primaryBox;if(!b)return false;const y=b.y+b.height/2-e.rootScroll.y;return y>=0&&y<e.viewport.height;},id,{timeout:1500});
   where=await locate();
  }
  assert.ok(where.localY>=0&&where.localY<where.viewport,'painted control revealed inside guest viewport '+id);
  const point={x:where.x,y:where.y};
  await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  await page.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
  await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
 }
 const waitAttr=(name,value,id='observatory')=>page.waitForFunction(({name,value,id})=>window.__AURORA_LAB_ENGINE__.document.getElementById(id)?.getAttribute(name)===value,{name,value,id},{timeout:12000});
 await click('target-jupiter');await waitAttr('data-selected','jupiter');assert.equal(await text('selection'),'Júpiter');
 await click('expose');await waitAttr('data-exposure','running');await waitAttr('data-exposure','complete');await waitAttr('data-completed','1');
 assert.equal(await text('progress-count'),'1 / 3');assert.equal(await text('state-jupiter'),'Registrado');
 await page.screenshot({path:dir+'/aurora-lua-observed.png'});
 await click('filter');await waitAttr('aria-pressed','true','filter');assert.equal(await attr('hidden','target-jupiter'),'');
 await click('target-orion');await waitAttr('data-selected','orion');
 await click('expose');await waitAttr('data-exposure','running');await click('reset');await waitAttr('data-exposure','ready');await waitAttr('data-completed','0');
 await new Promise(r=>setTimeout(r,3400));assert.equal(await attr('data-completed'),'0','reset cancels stale exposure');assert.equal(await text('progress-count'),'0 / 3');
 assert.equal(await attr('hidden','target-jupiter'),null);
 const traces=(await events()).slice(baseline).filter(e=>e.event==='target'&&e.path.startsWith(prefix));
 assert.equal(traces.filter(e=>e.path===prefix+'index.html').length,2);assert.equal(traces.filter(e=>e.path===prefix+'observatorio.css').length,2);assert.ok(traces.every(e=>e.authorization===null&&e.cookie===null));
 const evidence={html:hash(html),css:hash(css),ordinaryBrowser:staticProof,runtimes,selection:true,exposure:true,filter:true,resetCancels:true,requests:traces.map(e=>e.path)};
 await writeFile(dir+'/result.json',JSON.stringify(evidence,null,2));console.log('LUA_OBSERVATORY_WISP_OK '+JSON.stringify(evidence));
}finally{await browser.close();await new Promise(r=>server.close(r));}
