/** Controlled one-shot QuickJS experiment on actual project Pages subpath. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import pw from './cdp.mjs';
const base=process.env.BASE_URL,relay=process.env.WISP_FIXTURE_RELAY,eventsFile=process.env.WISP_FIXTURE_EVENTS;
const origin='https://origin-aurora.example.net',secondary='https://secondary-aurora.example.net',dir='artifacts/wisp';
assert.match(base,/\/webrender-engine\/?$/);
await mkdir(dir,{recursive:true});
async function events(){return (await readFile(eventsFile,'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);}
const baseline=(await events()).length;
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1200,height:850},deviceScaleFactor:1});
 await page.send('Network.enable');
 await page.send('Network.setBlockedURLs',{urls:['*://wisp.dolci-vita.link/*']});
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
 await page.evaluate(relay=>{
  document.querySelector('#wisp-settings').click();document.querySelector('#wisp-relay').value=relay;
  document.querySelector('#wisp-hosts').value='origin-aurora.example.net,secondary-aurora.example.net';
  document.querySelector('#wisp-consent').checked=true;document.querySelector('#wisp-enable').click();
 },relay);
 await page.waitForFunction(()=>document.querySelector('#wisp-settings')?.textContent.includes('activa')&&window.__ENGINE__?.ready,true,{timeout:30000});
 assert.equal(await page.evaluate(()=>document.querySelector('#wisp-script-experiment').disabled),true,'local fixture not eligible');
 async function nav(url){
  await page.evaluate(url=>{window.__scriptPrior=window.__ENGINE__.document;document.querySelector('#document-url').value=url;document.querySelector('#load-form').requestSubmit();},url);
  await page.waitForFunction(url=>window.__ENGINE__?.ready&&window.__ENGINE__.currentUrl===url&&window.__ENGINE__.document!==window.__scriptPrior,url,{timeout:30000});
 }
 const text=async id=>page.evaluate(id=>window.__ENGINE__.document.getElementById(id)?.textContent,id);
 async function authorize(){
  await page.evaluate(()=>{
   window.__scriptPrior=window.__ENGINE__.document;document.querySelector('#wisp-script-experiment').click();
   const consent=document.querySelector('#wisp-script-consent');if(consent.checked)throw Error('consent must be clear');
   consent.checked=true;document.querySelector('#wisp-script-run').click();
  });
 }
 async function report(fragment){
  await page.waitForFunction(fragment=>window.__ENGINE__.ready&&window.__ENGINE__.consoleEntries.some(e=>String(e.parts).includes('[WISP JS] '+fragment)),fragment,{timeout:30000});
 }
 await page.evaluate(()=>{const select=document.querySelector('#guest-color-scheme');if(!select)throw Error('theme selector missing');select.value='dark';select.dispatchEvent(new Event('change'));});
 await nav(origin+'/script-page');assert.equal(await text('marker'),'static');
 assert.equal(await page.evaluate(()=>window.__ENGINE__.mediaFeatures.colorScheme),'dark');
 assert.equal(await text('external'),'not loaded');
 assert.ok(!(await events()).slice(baseline).some(x=>x.event==='target'&&x.path.endsWith('.js')),'no scripts before consent');
 await page.evaluate(()=>{window.__WISP_TEST_SECRET='host-only';sessionStorage.setItem('host-test-secret','private-fixture');document.querySelector('#wisp-script-experiment').click();document.querySelector('#wisp-script-run').click();});
 assert.equal(await page.evaluate(()=>document.querySelector('#wisp-script-dialog').open),true);
 assert.equal(await text('marker'),'static');
 await page.screenshot({path:dir+'/wisp-js-consent.png'});
 await page.evaluate(()=>document.querySelector('#wisp-script-dialog').close());
 await authorize();await report('completado');
 assert.equal(await text('marker'),'inline executed');assert.equal(await text('external'),'same origin classic');
 const boundary=JSON.parse(await text('boundary'));
 assert.deepEqual(boundary,[...Array(11).fill('undefined'),true,true]);
 assert.equal(await text('deferred'),'not run');assert.equal(await text('module'),'not run');
 assert.deepEqual(await page.evaluate(()=>({theme:window.__ENGINE__.mediaFeatures.colorScheme,selector:document.querySelector('#guest-color-scheme').value,preference:localStorage.getItem('aurora-guest-color-scheme')})),{theme:'dark',selector:'dark',preference:'dark'});
 assert.deepEqual(await page.evaluate(()=>({host:window.__WISP_TEST_SECRET,stored:sessionStorage.getItem('host-test-secret'),scriptRuntime:window.__ENGINE__.scriptRuntime===null,mode:window.__ENGINE__.pageScripting})),{host:'host-only',stored:'private-fixture',scriptRuntime:true,mode:{javascript:false,lua:false}});
 const targets=(await events()).slice(baseline).filter(x=>x.event==='target');
 assert.equal(targets.filter(x=>x.path==='/classic.js').length,1);
 assert.equal(targets.filter(x=>x.path==='/redirect-script').length,1);
 assert.ok(targets.every(x=>!['/cross-script.js','/deferred.js','/integrity.js'].includes(x.path)));
 assert.ok(targets.every(x=>x.cookie===null&&x.authorization===null));
 await page.screenshot({path:dir+'/wisp-js-executed.png'});
 // Ordinary reload never carries a grant, nor does explicit navigation.
 await page.evaluate(()=>{window.__scriptPrior=window.__ENGINE__.document;document.querySelector('#reload-button').click();});
 await page.waitForFunction(()=>window.__ENGINE__.ready&&window.__ENGINE__.document!==window.__scriptPrior&&window.__ENGINE__.document.getElementById('marker')?.textContent==='static',null,{timeout:30000});
 assert.equal(await text('external'),'not loaded');
 assert.equal(await page.evaluate(()=>window.__ENGINE__.mediaFeatures.colorScheme),'dark');
 await authorize();await report('completado');
 await page.evaluate(()=>{document.querySelector('#wisp-script-experiment').click();document.querySelector('#wisp-script-disable').click();});
 await page.waitForFunction(()=>window.__ENGINE__.ready&&window.__ENGINE__.document.getElementById('marker')?.textContent==='static',null,{timeout:30000});
 for(const path of ['/script-csp','/script-meta']){await nav(origin+path);await authorize();await report('CSP');assert.equal(await text('marker'),'static');}
 const caps=[];
 for(const [path,expected] of [['/script-timeout','before loop'],['/script-memory','static']]){
  await nav(origin+path);const start=Date.now();await authorize();await report('error o límite de script');
  const ms=Date.now()-start;assert.ok(ms<8000,'bounded execution');assert.equal(await text('marker'),expected);caps.push({path,ms});
 }
 await nav(origin+'/script-redirect-switch');await authorize();
 await page.waitForFunction(()=>window.__ENGINE__.ready&&window.__ENGINE__.currentUrl==='https://secondary-aurora.example.net/script-other',null,{timeout:30000});
 assert.equal(await text('marker'),'static other');await report('Cambio de URL');
 await nav(origin+'/script-stale');await authorize();
 const start=Date.now();while(!(await events()).slice(baseline).some(x=>x.event==='target'&&x.path==='/slow-script.js')){
  if(Date.now()-start>12000)throw Error('slow script not requested');await new Promise(r=>setTimeout(r,100));
 }
 await nav(origin+'/script-other');await page.waitForTimeout(4500);assert.equal(await text('marker'),'static other');
 assert.equal(await page.evaluate(()=>window.__ENGINE__.scriptRuntime===null),true);
 const rows=(await events()).slice(baseline);await writeFile(dir+'/wisp-js-measurement.json',JSON.stringify({boundary,caps,targets:rows.filter(x=>x.event==='target'),finalURL:await page.evaluate(()=>window.__ENGINE__.currentUrl)},null,2));
 console.log('WISP_RESTRICTED_CLASSIC_OK',JSON.stringify({boundary,caps,default:'static',optin:'inline + same origin classic',csp:'refused',redirect:'revoked',stale:'blocked'}));
}catch(error){console.error('WISP_JS_DIAGNOSTIC', (await events()).slice(baseline));throw error;}
finally{await browser.close();}
