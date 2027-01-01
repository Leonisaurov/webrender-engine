import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import pw from './cdp.mjs';
const base=process.env.BASE_URL,eventsFile=process.env.WISP_FIXTURE_EVENTS;
const origin='https://origin-aurora.example.net',dir='artifacts/wisp-runtime-lab';
const events=async()=> (await readFile(eventsFile,'utf8').catch(()=> '')).split('\n').filter(Boolean).map(JSON.parse);
const baseline=(await events()).length;
await mkdir(dir,{recursive:true});
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1200,height:1000},deviceScaleFactor:1});
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#relay').textContent.startsWith('wss:'),null,{timeout:30000});
 assert.equal((await events()).length,baseline,'no transport on startup');
 const navigate=async path=>{
  await page.evaluate(url=>{document.querySelector('#hosts').value='origin-aurora.example.net,secondary-aurora.example.net';document.querySelector('#transport-consent').checked=true;document.querySelector('#address').value=url;document.querySelector('#navigation').requestSubmit();},origin+path);
  await page.waitForFunction(url=>window.__AURORA_LAB_ENGINE__?.ready&&window.__AURORA_LAB_ENGINE__.currentUrl===url&&!document.querySelector('#authorize').disabled,origin+path,{timeout:45000});
 };
 const text=async id=>page.evaluate(id=>window.__AURORA_LAB_ENGINE__.document.getElementById(id)?.textContent,id);
 const authorize=async()=>{await page.evaluate(()=>{document.querySelector('#script-consent').checked=true;document.querySelector('#authorize').click();});};
 await navigate('/lab-run');
 assert.equal(await text('marker'),'static');
 assert.equal(await text('external'),'pending');
 assert.ok(!(await events()).slice(baseline).some(e=>e.path==='/lab-code.js'));
 await authorize();
 await page.waitForFunction(()=>window.__AURORA_LAB_ENGINE__?.ready&&document.querySelector('#status').textContent.startsWith('EXPERIMENTAL'),null,{timeout:45000});
 await page.waitForFunction(()=>window.__AURORA_LAB_ENGINE__.document.getElementById('timer')?.textContent==='timer fired'&&window.__AURORA_LAB_ENGINE__.document.getElementById('blocked')?.textContent==='guest network denied',null,{timeout:15000});
 assert.equal(await text('marker'),'QuickJS real');
 assert.equal(await text('external'),'same origin script');
 const runtime=await page.evaluate(()=>({js:!!window.__AURORA_LAB_ENGINE__.scriptRuntime,lua:!!window.__AURORA_LAB_ENGINE__.luaRuntime,luaLog:window.__AURORA_LAB_ENGINE__.consoleEntries.some(e=>String(e.parts).includes('LUA_LAB_REAL'))}));
 assert.deepEqual(runtime,{js:true,lua:true,luaLog:true});
 async function click(id){
  const point=await page.evaluate(id=>{const e=window.__AURORA_LAB_ENGINE__,b=e.document.getElementById(id)?._primaryBox,c=document.querySelector('#surface').getBoundingClientRect();if(!b)throw Error('no box');return{x:c.left+(b.x+b.width/2)*c.width/900,y:c.top+(b.y+b.height/2)*c.height/600};},id);
  await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  await page.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
  await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
 }
 await page.evaluate(()=>document.querySelector('#surface').scrollIntoView({block:'center'}));await click('go');
 await page.waitForFunction(()=>window.__AURORA_LAB_ENGINE__.document.getElementById('event')?.textContent==='event fired',null,{timeout:10000});
 await page.screenshot({path:dir+'/guest-runtime.png'});
 await click('next');
 await page.waitForFunction(()=>window.__AURORA_LAB_ENGINE__?.ready&&window.__AURORA_LAB_ENGINE__.currentUrl.endsWith('/lab-next')&&!document.querySelector('#authorize').disabled,null,{timeout:45000});
 assert.equal(await text('marker'),'next static');
 assert.deepEqual(await page.evaluate(()=>window.__AURORA_LAB_ENGINE__.pageScripting),{javascript:false,lua:false});
 assert.equal(await page.evaluate(()=>!!window.__AURORA_LAB_ENGINE__.scriptRuntime||!!window.__AURORA_LAB_ENGINE__.luaRuntime),false);
 await navigate('/lab-csp');await authorize();
 await page.waitForFunction(()=>window.__AURORA_LAB_ENGINE__?.ready&&document.querySelector('#status').textContent.startsWith('Autorización revocada'),null,{timeout:45000});
 assert.equal(await text('marker'),'CSP static');
 const target=(await events()).slice(baseline).filter(e=>e.event==='target');
 assert.equal(target.filter(e=>e.path==='/lab-code.js').length,1);
 assert.ok(!target.some(e=>e.path==='/lab-cross.js'));
 assert.ok(target.every(e=>e.cookie===null&&e.authorization===null));
 const result={runtime,eventsAndTimers:true,staticNavigation:true,cspRefused:true,guestNetworkDenied:true,targets:target.map(e=>e.path)};
 await writeFile(dir+'/result.json',JSON.stringify(result,null,2));
 console.log('WISP_RUNTIME_LAB_OK '+JSON.stringify(result));
}finally{await browser.close();}
