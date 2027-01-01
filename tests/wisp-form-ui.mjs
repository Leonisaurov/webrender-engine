/** Actual host CDP pointer/key gestures through the production WISP UI. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import pw from './cdp.mjs';
const base=process.env.BASE_URL,relay=process.env.WISP_FIXTURE_RELAY,eventsFile=process.env.WISP_FIXTURE_EVENTS;
const origin='https://origin-aurora.example.net',dir='artifacts/wisp';
await mkdir(dir,{recursive:true});
async function events(){return (await readFile(eventsFile,'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);}
const baseline=(await events()).length;
const posts=async()=> (await events()).slice(baseline).filter(x=>x.event==='target'&&x.method==='POST');
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1200,height:850},deviceScaleFactor:1});
 await page.send('Network.enable');
 await page.send('Network.setBlockedURLs',{urls:['*://wisp.dolci-vita.link/*']});
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
 await page.evaluate(relay=>{
  document.querySelector('#wisp-settings').click();
  document.querySelector('#wisp-relay').value=relay;
  document.querySelector('#wisp-hosts').value='origin-aurora.example.net,secondary-aurora.example.net';
  document.querySelector('#wisp-consent').checked=true;
  document.querySelector('#wisp-enable').click();
 },relay);
 await page.waitForFunction(()=>document.querySelector('#wisp-settings')?.textContent.includes('activa')&&window.__ENGINE__?.ready===true,null,{timeout:30000});
 async function nav(path){
  await page.evaluate(url=>{window.__wispPriorDoc=window.__ENGINE__.document;document.querySelector('#document-url').value=url;document.querySelector('#load-form').requestSubmit();},origin+path);
  await page.waitForFunction(url=>window.__ENGINE__?.ready&&window.__ENGINE__.currentUrl===url&&window.__ENGINE__.document!==window.__wispPriorDoc&&!window.__ENGINE__.documentRequiresRepost&&!!window.__ENGINE__.document.getElementById('q'),origin+path,{timeout:30000});
 }
 async function click(id){
  const point=await page.evaluate(id=>{
   const e=window.__ENGINE__,node=e.document.getElementById(id),b=node?._primaryBox,c=document.querySelector('#document-canvas').getBoundingClientRect();
   if(!b)throw Error('Missing painted control '+id);
   return {x:c.x+(b.x+b.width/2-e.rootScroll.x)*c.width/e.viewport.width,y:c.y+(b.y+b.height/2-e.rootScroll.y)*c.height/e.viewport.height};
  },id);
  await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  await page.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
  await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
 }
 async function key(value){
  await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:value,...(value.length===1?{text:value}:{windowsVirtualKeyCode:13,nativeVirtualKeyCode:13})});
  await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:value});
 }
 async function fill(text){
  await click('q');
  // Canvas keyboard focus is deliberately scheduled after pointer default.
  // Wait for the real host and virtual input focus before typing, not fixed sleeps.
  await page.waitForFunction(()=>document.activeElement===document.querySelector('#document-canvas')&&window.__ENGINE__.focusedElement?.id==='q',null,{timeout:10000});
  for(const c of text)await key(c);
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('q').value),text);
 }
 async function result(id,path,post=true){
  await page.waitForFunction(({id,url,post})=>window.__ENGINE__?.ready&&window.__ENGINE__.currentUrl===url&&window.__ENGINE__.documentRequiresRepost===post&&!!window.__ENGINE__.document.getElementById(id),{id,url:origin+path,post},{timeout:30000});
 }
 async function waitPosts(n){
  const started=Date.now();while(Date.now()-started<12000){const rows=await posts();if(rows.length>=n)return rows;await new Promise(r=>setTimeout(r,100));}throw Error('POST not received');
 }
 await nav('/form-search');const historyLength=await page.evaluate(()=>history.length);
 // No synthetic guest submit or programmatic click may call the privileged sink.
 await page.evaluate(()=>{
  const e=window.__ENGINE__,form=e.document.getElementById('search'),button=e.document.getElementById('send');e.document.getElementById('q').value='ignored';
  e.input.synthesizeClick(button);e.input.requestSubmit(form,button);e.input.submit(form);
  e.document.getElementById('q').value='';
 });
 assert.equal((await posts()).length,0);
 await fill('alpha');await key('Enter');await result('result','/form-result');
 let rows=await waitPosts(1);assert.equal(rows.length,1);assert.equal(rows[0].body,'q=alpha&s=0&flag=yes&submit=go');
 await page.screenshot({path:dir+'/wisp-form-enter.png'});
 // Reload is refused, and the host history never contains a form body.
 await page.evaluate(()=>document.querySelector('#reload-button').click());
 await page.waitForTimeout(300);assert.equal((await posts()).length,1);
 assert.equal(await page.evaluate(()=>history.length),historyLength);
 assert.equal(await page.evaluate(()=>window.__ENGINE__.currentUrl),origin+'/form-result');
 await click('next');await result('next-result','/form-result');
 rows=await waitPosts(2);assert.equal(rows[1].body,'q=alpha&s=2&submit=next');
 await page.screenshot({path:dir+'/wisp-form-next.png'});
 await nav('/form-search');await fill('beta');await click('send');await result('result','/form-result');
 rows=await waitPosts(3);assert.equal(rows[2].body,'q=beta&s=0&flag=yes&submit=go');
 await nav('/form-search');await fill('gamma');
 await click('cross');await page.waitForFunction(()=>window.__ENGINE__.loadError?.includes('POST solo al origen'),null,{timeout:10000});
 assert.equal((await posts()).length,3,'cross-origin POST blocked before WSS');
 await click('private');await page.waitForFunction(()=>window.__ENGINE__.loadError?.includes('destino HTTPS no autorizado'),null,{timeout:10000});
 assert.equal((await posts()).length,3,'private POST blocked before WSS');
 await page.evaluate(()=>{window.__ENGINE__.document.getElementById('q').value='x'.repeat(65537);});
 await click('send');await page.waitForFunction(()=>window.__ENGINE__.consoleEntries.some(e=>String(e.parts).includes('64 KiB')),null,{timeout:10000});
 assert.equal((await posts()).length,3,'oversized form refused');
 await nav('/form-search');await fill('delta');await click('redirect302');await result('get-result','/form-get-result',false);
 rows=await waitPosts(4);assert.equal(rows[3].path,'/form-redirect302');
 const get=(await events()).slice(baseline).find(x=>x.event==='target'&&x.path==='/form-get-result');
 assert.equal(get.method,'GET');assert.equal(get.origin,null);
 await page.evaluate(()=>document.querySelector('#reload-button').click());
 await page.waitForFunction(()=>window.__ENGINE__?.ready&&!!window.__ENGINE__.document.getElementById('get-result'),null,{timeout:30000});
 assert.equal((await posts()).length,4);
 await nav('/form-search');await fill('epsilon');await click('redirect307');await result('final-result','/form-final');
 rows=await waitPosts(6);assert.equal(rows[4].path,'/form-redirect307');assert.equal(rows[5].path,'/form-final');assert.equal(rows[4].body,rows[5].body);
 await nav('/form-search');await fill('zeta');await click('cross307');await page.waitForFunction(()=>window.__ENGINE__.loadError?.includes('otro origen'),null,{timeout:10000});
 rows=await waitPosts(7);assert.equal(rows.length,7);assert.equal(rows[6].path,'/form-cross307');
 await nav('/form-search');await fill('slow');await click('slowform');await waitPosts(8);
 await nav('/form-search');await page.waitForTimeout(300);
 assert.equal((await posts()).length,8,'cancelled POST not replayed');
 assert.equal(await page.evaluate(()=>!!window.__ENGINE__.document.getElementById('stale')),false);
 rows=await posts();assert.ok(rows.every(x=>x.origin===origin&&x.host==='origin-aurora.example.net'&&x.content_type==='application/x-www-form-urlencoded'&&x.cookie===null&&x.authorization===null));
 const scoped=(await events()).slice(baseline).filter(x=>x.event==='connect');
 assert.ok(scoped.every(x=>x.host==='origin-aurora.example.net'&&x.port===443),'no private/cross target dial');
 await writeFile(dir+'/form-measurement.json',JSON.stringify({rows,historyLength,syntheticPosts:0,finalURL:await page.evaluate(()=>window.__ENGINE__.currentUrl)},null,2));
 console.log('WISP_REAL_FORM_UI_OK',JSON.stringify({postCount:rows.length,paths:rows.map(x=>x.path),bodies:rows.map(x=>x.body),historyLength,origin}));
}catch(error){console.error('FORM_UI_DIAGNOSTIC',await events());throw error;}finally{await browser.close();}
