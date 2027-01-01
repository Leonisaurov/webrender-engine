/** Actual consented host utility, controlled WSS/TLS, never guest Fetch. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import pw from './cdp.mjs';
const origin='https://origin-aurora.example.net',dir='artifacts/wisp',base=process.env.BASE_URL,relay=process.env.WISP_FIXTURE_RELAY,file=process.env.WISP_FIXTURE_EVENTS;
await mkdir(dir,{recursive:true});
async function events(){return (await readFile(file,'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);}
const baseline=(await events()).length;
const rows=async()=> (await events()).slice(baseline).filter(x=>x.event==='method-test');
const sockets=async()=> (await events()).slice(baseline).filter(x=>x.event==='wss-open').length;
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1200,height:850},deviceScaleFactor:1});
 await page.send('Network.enable');await page.send('Network.setBlockedURLs',{urls:['*://wisp.dolci-vita.link/*']});
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
 assert.equal(await page.evaluate(()=>!!document.querySelector('#wisp-http-test')),false,'utility absent when WISP disabled');
 await page.evaluate(relay=>{
  document.querySelector('#wisp-settings').click();document.querySelector('#wisp-relay').value=relay;
  document.querySelector('#wisp-hosts').value='origin-aurora.example.net';
  document.querySelector('#wisp-consent').checked=true;document.querySelector('#wisp-enable').click();
 },relay);
 await page.waitForFunction(()=>window.__ENGINE__?.ready&&!!document.querySelector('#wisp-http-test'),null,{timeout:30000});
 await page.evaluate(()=>{
  window.__methodDocument=window.__ENGINE__.document;document.querySelector('#wisp-http-test').click();
  window.__methodStorage={local:Object.keys(localStorage).sort(),session:Object.keys(sessionStorage).sort()};
 });
 const initialURL=await page.evaluate(()=>window.__ENGINE__.currentUrl);
 async function configure(method,path,body=null,type='text/plain; charset=utf-8'){
  return page.evaluate(({method,url,body,type})=>{
   const set=(id,value)=>{const el=document.getElementById(id);if(el.type==='checkbox')el.checked=value;else el.value=value;el.dispatchEvent(new Event('input'));};
   set('wisp-http-method',method);set('wisp-http-url',url);set('wisp-http-send-body',body!==null);
   if(body!==null){set('wisp-http-content-type',type);set('wisp-http-body',body);}
   return {consent:document.querySelector('#wisp-http-consent').checked,bodyDisabled:document.querySelector('#wisp-http-body').disabled};
  },{method,url:origin+path,body,type});
 }
 async function send(){
  await page.evaluate(()=>{document.querySelector('#wisp-http-consent').click();document.querySelector('#wisp-http-send').click();});
  await page.waitForFunction(()=>document.querySelector('#wisp-http-status').textContent.includes('Respuesta recibida'),null,{timeout:30000});
  return page.evaluate(()=>({output:document.querySelector('#wisp-http-output').textContent,consent:document.querySelector('#wisp-http-consent').checked,body:document.querySelector('#wisp-http-body').value,unchanged:window.__ENGINE__.document===window.__methodDocument}));
 }
 assert.deepEqual(await configure('GET','/method-test/get'),{consent:false,bodyDisabled:true});
 await page.evaluate(()=>document.querySelector('#wisp-http-send').click());
 assert.equal(await sockets(),0,'no request until explicit checkbox consent');
 const cases=[
  ['GET','/method-test/get',null,'HTTP 200','GET:'],
  ['HEAD','/method-test/head-large',null,'HTTP 200','Sin cuerpo'],
  ['OPTIONS','/method-test/options',null,'HTTP 204','Allow: GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE'],
  ['POST','/method-test/post','name=aurora','HTTP 200','POST:name=aurora','application/x-www-form-urlencoded'],
  ['PUT','/method-test/put','{"value":1}','HTTP 200','PUT:{"value":1}','application/json'],
  ['PATCH','/method-test/patch','patch body','HTTP 200','PATCH:patch body'],
  ['DELETE','/method-test/delete',null,'HTTP 200','DELETE:'],
 ];
 for(const [method,path,body,status,needle,type] of cases){
  const state=await configure(method,path,body,type);
  assert.equal(state.consent,false);assert.equal(state.bodyDisabled,body===null);
  const response=await send();assert.ok(response.output.includes(status)&&response.output.includes(needle),response.output);
  assert.equal(response.consent,false);assert.equal(response.body,'');assert.equal(response.unchanged,true);
 }
 assert.deepEqual((await rows()).map(x=>[x.method,x.body,x.content_type]),[
  ['GET','',null],['HEAD','',null],['OPTIONS','',null],
  ['POST','name=aurora','application/x-www-form-urlencoded'],['PUT','{"value":1}','application/json'],
  ['PATCH','patch body','text/plain; charset=utf-8'],['DELETE','',null],
 ]);
 await page.screenshot({path:dir+'/wisp-trusted-http.png'});
 await configure('PUT','/method-test/redirect','one mutation');const redirected=await send();
 assert.match(redirected.output,/HTTP 307/);assert.match(redirected.output,/No se siguió/);
 assert.doesNotMatch(redirected.output,/fixture_token|should-not-display|fragment/);
 assert.ok(!(await rows()).some(x=>x.path.startsWith('/method-test/final')));
 await configure('GET','/method-test/large');const large=await send();
 assert.match(large.output,/Vista limitada a 8 KiB/);assert.ok(large.output.length<8500);
 const beforeDenied=await sockets();
 const denied=await page.evaluate(async({origin,relay})=>{
  const backend=window.__ENGINE__.networkBackend;
  const checks=[{method:'CONNECT'},{method:'trace'},{method:'TRACK'},{method:'FOO'},{method:'GET',body:''},{method:'HEAD',body:''},
   {method:'PUT',body:'x'.repeat(65537)},{method:'PATCH',body:'x',contentType:'text/plain\r\nAuthorization: fake'},
   {method:'PUT',url:'https://user:password@origin-aurora.example.net/method-test/put',body:'x'},
   {method:'DELETE',url:'https://127.0.0.1/method-test/delete'},
   {method:'DELETE',url:'https://secondary-aurora.example.net/method-test/delete'}];
  const errs=[];
  for(const check of checks){try{await backend.requestTrustedHttp({url:origin+'/method-test/refused',...check});errs.push('unexpected-success');}catch(e){errs.push(e.message);}}
  try{await backend.request({url:origin+'/method-test/refused',method:'PUT',destination:'document',body:'x'});errs.push('unexpected-success');}catch(e){errs.push(e.message);}
  const bridge=override=>new Promise((resolve,reject)=>{
   const worker=new Worker(new URL('assets/wisp-worker.js',location.href));const timeout=setTimeout(()=>{worker.terminate();reject(new Error('bridge timeout'));},10000);
   worker.onmessage=({data})=>{clearTimeout(timeout);worker.terminate();resolve(data.error??'unexpected-success');};
   worker.postMessage({relay,url:origin+'/method-test/refused',method:'PUT',body:new Uint8Array(),mode:'exact',hosts:['origin-aurora.example.net'],userAgent:'aurora',formOrigin:'',trusted:true,contentType:'',bodyPresent:false,...override});
  });
  const workerErrors=[];
  for(const request of [{method:'CONNECT'},{method:'TRACE'},{method:'TRACK'},{method:'EXTENSION'},{method:'HEAD',bodyPresent:true},{contentType:'application/json',bodyPresent:false},{contentType:'bad',bodyPresent:true},{formOrigin:origin},{trusted:false}])workerErrors.push(await bridge(request));
  return {errs,workerErrors};
 },{origin,relay});
 assert.ok(denied.errs.every(x=>x!=='unexpected-success'),JSON.stringify(denied));
 assert.ok(denied.workerErrors.every(x=>/rejected|unsupported/.test(x)),JSON.stringify(denied));
 assert.equal(await sockets(),beforeDenied,'invalid requests never open WSS');
 await configure('PATCH','/method-test/slow','cancel me');
 await page.evaluate(()=>{document.querySelector('#wisp-http-consent').click();document.querySelector('#wisp-http-send').click();});
 const start=Date.now();while(!(await rows()).some(x=>x.path==='/method-test/slow')){
  if(Date.now()-start>10000)throw Error('slow request missing');await new Promise(r=>setTimeout(r,80));
 }
 await page.evaluate(()=>document.querySelector('#wisp-http-cancel').click());
 await page.waitForFunction(()=>document.querySelector('#wisp-http-status').textContent.includes('cancelada'),null,{timeout:10000});
 assert.equal((await rows()).filter(x=>x.path==='/method-test/slow').length,1);
 const measurements=await rows();
 assert.ok(measurements.every(x=>x.cookie===null&&x.authorization===null&&x.origin===null));
 assert.equal(await page.evaluate(()=>window.__ENGINE__.currentUrl),initialURL);
 await page.evaluate(()=>document.querySelector('#wisp-http-cancel').click());
 await page.waitForFunction(()=>!document.querySelector('#wisp-http-test-dialog').open&&document.querySelector('#wisp-http-url').value==='',null,{timeout:10000});
 const cleared=await page.evaluate(()=>({url:document.querySelector('#wisp-http-url').value,body:document.querySelector('#wisp-http-body').value,output:document.querySelector('#wisp-http-output').textContent,consent:document.querySelector('#wisp-http-consent').checked,local:Object.keys(localStorage).sort(),session:Object.keys(sessionStorage).sort(),prior:window.__methodStorage}));
 assert.equal(cleared.url,'');assert.equal(cleared.body,'');assert.equal(cleared.output,'');assert.equal(cleared.consent,false);
 assert.deepEqual(cleared.local,cleared.prior.local);assert.deepEqual(cleared.session,cleared.prior.session);
 await writeFile(dir+'/wisp-methods-measurement.json',JSON.stringify({measurements,denied,redirectManual:true,navigationUnchanged:true,cleared:true},null,2));
 console.log('WISP_TRUSTED_METHODS_OK',JSON.stringify({methods:cases.map(x=>x[0]),count:measurements.length,manualRedirect:true,denied:denied.errs.length+denied.workerErrors.length,noAuth:true,navigationUnchanged:true,cleared:true}));
}catch(error){console.error('WISP_METHODS_DIAGNOSTIC',await rows());throw error;}
finally{await browser.close();}
