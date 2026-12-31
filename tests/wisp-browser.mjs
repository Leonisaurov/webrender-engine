/** Real Canary/CDP: explicit UI consent, WSS relay, authenticated inner TLS,
 * original Aurora layout/image pixels, failures and bounded HTTP semantics. */
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import pw from './cdp.mjs';
const base=process.env.BASE_URL;
const relay=process.env.WISP_FIXTURE_RELAY;
const eventsFile=process.env.WISP_FIXTURE_EVENTS;
if(!base||!relay||!eventsFile)throw Error('WISP fixture configuration required');
const dir='artifacts/wisp';
await mkdir(dir,{recursive:true});
async function events(){
 try{return (await readFile(eventsFile,'utf8')).trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));}
 catch(e){if(e.code==='ENOENT')return [];throw e;}
}
async function waitFor(test,ms=12000){
 const start=Date.now();while(Date.now()-start<ms){if(await test())return;await new Promise(r=>setTimeout(r,100));}
 throw Error('fixture event timeout');
}
const browser=await pw.chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1100,height:800},deviceScaleFactor:1});
 const liveRelay='wss://wisp.dolci-vita.link/wisp-general/';
 const createdSockets=[];
 await page.send('Network.enable');
 // Defense in depth: no contact with the owner's live server even if a
 // regression accidentally tries to use the suggested URL.
 await page.send('Network.setBlockedURLs',{urls:['*://wisp.dolci-vita.link/*']});
 page.on('Network.webSocketCreated',e=>createdSockets.push(e.url));
 await page.goto(base,{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
 assert.equal((await events()).filter(x=>x.event==='wss-open').length,0,'default must be offline');
 const contrast=await page.evaluate(()=>{
  document.querySelector('#wisp-settings').click();
  const dialog=document.querySelector('#wisp-settings-dialog');
  const luminance=color=>{
   const values=color.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number);
   return values.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
    .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  };
  const ratio=(a,b)=>{const vals=[luminance(a),luminance(b)].sort((a,b)=>b-a);return (vals[0]+.05)/(vals[1]+.05);};
  const surrounding=getComputedStyle(dialog).backgroundColor;
  const fields=['wisp-relay','wisp-hosts'].map(id=>{
   const el=document.getElementById(id);el.focus();
   const cs=getComputedStyle(el),placeholder=getComputedStyle(el,'::placeholder');
   return {id,text:cs.color,background:cs.backgroundColor,placeholder:placeholder.color,
    placeholderOpacity:placeholder.opacity,textRatio:ratio(cs.color,cs.backgroundColor),
    placeholderRatio:ratio(placeholder.color,cs.backgroundColor),
    outline:cs.outlineColor,outlineWidth:cs.outlineWidth,outlineOffset:cs.outlineOffset,
    outlineStyle:cs.outlineStyle,focus:document.activeElement===el,
    focusFieldRatio:ratio(cs.outlineColor,cs.backgroundColor),
    focusSurroundingRatio:ratio(cs.outlineColor,surrounding)};
  });
  document.querySelector('#wisp-relay').focus();
  const rect=dialog.getBoundingClientRect();
  return {fields,surrounding,clip:{x:rect.x,y:rect.y,width:rect.width,height:rect.height}};
 });
 for(const field of contrast.fields){
  assert.ok(field.textRatio>=4.5,field.id+' text contrast');
  assert.equal(field.placeholderOpacity,'1');
  assert.ok(field.placeholderRatio>=4.5,field.id+' placeholder contrast');
  assert.equal(field.focus,true);assert.equal(field.outlineStyle,'solid');
  assert.ok(parseFloat(field.outlineWidth)>=2&&parseFloat(field.outlineOffset)>=2);
  assert.ok(field.focusFieldRatio>=3&&field.focusSurroundingRatio>=3,field.id+' focus contrast');
 }
 await page.screenshot({path:dir+'/wisp-dark-settings.png',clip:contrast.clip});
 console.log('WISP_DARK_FIELD_CONTRAST_OK',JSON.stringify(contrast));
 await page.evaluate(()=>document.querySelector('#wisp-settings-dialog').close());
 assert.equal(createdSockets.length,0,'opening/focusing settings must not connect');
 const suggestion=await page.evaluate(()=>{
  const settings=document.querySelector('#wisp-settings');
  settings.click();
  const form=document.querySelector('#wisp-enable').form;
  const prefill={button:settings.textContent,
   relay:document.querySelector('#wisp-relay').value,
   hosts:document.querySelector('#wisp-hosts').value,
   consent:document.querySelector('#wisp-consent').checked,
   valid:form.checkValidity(),
   session:sessionStorage.getItem('aurora/experimental-wisp-session-v1')};
  document.querySelector('#wisp-enable').click();
  prefill.stillOpen=form.closest('dialog').open;
  [...form.querySelectorAll('button')].find(b=>b.textContent==='Cancelar').click();
  return prefill;
 });
 assert.deepEqual(suggestion,{button:'Red WISP…',relay:liveRelay,hosts:'',consent:false,
  valid:false,session:null,stillOpen:true},'suggestion is not an activation');
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('aurora/experimental-wisp-session-v1')),null);
 assert.equal(createdSockets.length,0,'opening/cancelling settings cannot start a relay');
 await page.evaluate((relay)=>{
  document.querySelector('#wisp-settings').click();
  document.querySelector('#wisp-relay').value=relay;
  document.querySelector('#wisp-hosts').value='origin-aurora.example,wrong-aurora.example';
  document.querySelector('#wisp-consent').checked=true;
  document.querySelector('#wisp-enable').click();
 },relay);
 await page.waitForFunction(()=>document.querySelector('#wisp-settings')?.textContent.includes('activa')&&window.__ENGINE__?.ready===true,null,{timeout:30000});
 assert.equal((await events()).filter(x=>x.event==='wss-open').length,0,'consent alone must not open a socket');
 assert.deepEqual(await page.evaluate(()=>{
  document.querySelector('#wisp-settings').click();
  const actual={relay:document.querySelector('#wisp-relay').value,consent:document.querySelector('#wisp-consent').checked};
  document.querySelector('#wisp-enable').form.closest('dialog').close();
  return actual;
 }),{relay,consent:false},'custom relay wins over suggested default');
 await page.evaluate(()=>{
  document.querySelector('#document-url').value='https://origin-aurora.example/start';
  document.querySelector('#load-form').requestSubmit();
 });
 await page.waitForFunction(()=>window.__ENGINE__?.ready&&window.__ENGINE__.currentUrl==='https://origin-aurora.example/actual/index.html'&&window.__ENGINE__.resources.getCachedImage('https://origin-aurora.example/actual/patch.png'),null,{timeout:120000});
 // Cache settlement invalidates layout and schedules an actual render frame.
 // Do not sample between cache insert and the next painted canvas. No forced
 // paint or source mutation: wait on the exact expected production pixels.
 const initialGreen=await page.evaluate(()=>{
  const c=document.querySelector('#document-canvas'),a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
  let green=0;for(let i=0;i<a.length;i+=4)if(a[i]===6&&a[i+1]===194&&a[i+2]===80&&a[i+3]===255)green++;
  return green;
 });
 const paintWaitStarted=Date.now();
 await page.waitForFunction(()=>{
  const e=window.__ENGINE__,c=document.querySelector('#document-canvas');
  if(!e.ready||e.currentUrl!=='https://origin-aurora.example/actual/index.html')return false;
  const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
  let green=0;
  for(let i=0;i<a.length;i+=4)if(a[i]===6&&a[i+1]===194&&a[i+2]===80&&a[i+3]===255)green++;
  return green===1600;
 },null,{timeout:30000});
 const paintWaitMs=Date.now()-paintWaitStarted;
 console.log('WISP_IMAGE_PAINT_SETTLED',JSON.stringify({initialGreen,paintWaitMs,expected:1600}));
 const render=await page.evaluate(()=>{
  const e=window.__ENGINE__,c=document.querySelector('#document-canvas'),ctx=c.getContext('2d');
  const colors=ctx.getImageData(0,0,c.width,c.height).data;
  let green=0;
  for(let i=0;i<colors.length;i+=4){if(colors[i]===6&&colors[i+1]===194&&colors[i+2]===80&&colors[i+3]===255)green++;}
  return {body:e.document.body.textContent,color:e.document.getElementById('verified')._computedStyle.get('color'),
   green,scripting:e.pageScripting,image:e.resources.getCachedImage('https://origin-aurora.example/actual/patch.png')?.naturalWidth,url:e.currentUrl};
 });
 assert.ok(render.body.includes('WISP TLS target'));
 assert.equal(render.scripting.javascript,false);assert.equal(render.scripting.lua,false);
 assert.match(render.color,/23.*40.*81|#172851/i);
 assert.equal(render.image,40);assert.equal(render.green,1600,'actual canvas image pixels');
 await page.screenshot({path:dir+'/aurora-real-wisp.png'});
 let logs=await events();
 assert.deepEqual(logs.filter(x=>x.event==='target').map(x=>x.path).sort(),['/actual/index.html','/actual/patch.png','/actual/styles.css','/start']);
 assert.ok(logs.filter(x=>x.event==='target').every(x=>x.authorization===null&&x.cookie===null));
 assert.ok(logs.filter(x=>x.event==='connect').every(x=>x.port===443&&x.host==='origin-aurora.example'));
 const httpResult=await page.evaluate(async()=>{
  const backend=window.__ENGINE__.networkBackend;
  const req=(path,extra={})=>backend.request({url:'https://origin-aurora.example'+path,destination:'document',...extra});
  const deny=async(fn)=>{try{await fn();return 'unexpected-success';}catch(e){return String(e.message??e);}};
  const post=await req('/post',{method:'POST',body:'name=aurora'});
  const status=await req('/status');
  const manual=await req('/start',{redirect:'manual'});
  const cross=await deny(()=>req('/denied-redirect'));
  const blocked=await deny(()=>backend.request({url:'https://not-authorized.example/path',destination:'document'}));
  const local=await deny(()=>backend.request({url:'https://127.0.0.1/private',destination:'document'}));
  const unsupported=await deny(()=>backend.request({url:'https://origin-aurora.example/status',destination:'other'}));
  const font=await deny(()=>backend.request({url:'https://origin-aurora.example/status',destination:'font'}));
  const unsupportedMode=await deny(()=>backend.request({url:'https://origin-aurora.example/status',destination:'document',mode:'cors'}));
  const wrong=await deny(()=>backend.request({url:'https://wrong-aurora.example/status',destination:'document'}));
  const oversized=await deny(()=>req('/large'));
  const headers=await deny(()=>req('/status',{headers:{authorization:'test-not-a-secret'}}));
  const bodyLimit=await deny(()=>req('/post',{method:'POST',body:'x'.repeat(65537)}));
  // A guest request retains the existing browser adapter, not WISP. Stub the
  // host Fetch here only to ensure the test never contacts an external domain.
  const saved=globalThis.fetch;let directCalls=0;globalThis.fetch=async()=>{directCalls++;throw new Error('direct fixture refusal');};
  let guest;
  try{guest=await deny(()=>backend.request({url:'https://origin-aurora.example/status',destination:'fetch',mode:'cors'}));}
  finally{globalThis.fetch=saved;}
  return {post:[post.status,new TextDecoder().decode(post.body),post.headers['x-fixture']],
   status:[status.status,status.headers['retry-after']],manual:[manual.status,manual.redirected],
   cross,blocked,local,wrong,oversized,headers,bodyLimit,unsupported,font,unsupportedMode,guest,directCalls};
 });
 assert.deepEqual(httpResult.post,[201,'name=aurora','post']);
 assert.deepEqual(httpResult.status,[429,'30']);assert.deepEqual(httpResult.manual,[302,false]);
 for(const key of ['cross','blocked','local','wrong','oversized','headers','bodyLimit','unsupported','font','unsupportedMode'])assert.notEqual(httpResult[key],'unexpected-success',key);
 assert.match(httpResult.wrong,/certificate|handshake/i);
 assert.equal(httpResult.directCalls,1);assert.match(httpResult.guest,/direct fixture refusal/);
 logs=await events();
 assert.equal(logs.filter(x=>x.event==='target'&&x.path==='/status').length,1,'429 not retried');
 assert.equal(logs.filter(x=>x.event==='target'&&x.method==='POST').length,1);
 assert.equal(logs.filter(x=>x.event==='connect'&&x.host==='wrong-aurora.example').length,1);
 assert.ok(logs.every(x=>x.event!=='connect'||['origin-aurora.example','wrong-aurora.example'].includes(x.host)));
 const beforeClosed=logs.filter(x=>x.event==='wss-close').length;
 await page.evaluate(()=>{
  const controller=new AbortController();window.__wispAbort=controller;
  window.__wispDone=window.__ENGINE__.networkBackend.request({url:'https://origin-aurora.example/slow',destination:'document',signal:controller.signal})
   .then(()=>({result:'unexpected-success'}),e=>({result:e.name,error:e.message}));
 });
 await waitFor(async()=>(await events()).some(x=>x.event==='target'&&x.path==='/slow'));
 const now=Date.now();
 const aborted=await page.evaluate(async()=>{window.__wispAbort.abort();return await window.__wispDone;});
 assert.equal(aborted.result,'AbortError');assert.ok(Date.now()-now<2500,'actual abort latency');
 await waitFor(async()=>(await events()).filter(x=>x.event==='wss-close').length>beforeClosed);
 await page.evaluate(()=>{document.querySelector('#wisp-settings').click();document.querySelector('#wisp-disable').click();});
 await page.waitForFunction(()=>document.querySelector('#wisp-settings')?.textContent==='Red WISP…'&&window.__ENGINE__?.ready===true,null,{timeout:30000});
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('aurora/experimental-wisp-session-v1')),null,'disable clears session');
 assert.deepEqual(await page.evaluate(()=>{
  document.querySelector('#wisp-settings').click();
  const result={relay:document.querySelector('#wisp-relay').value,hosts:document.querySelector('#wisp-hosts').value,consent:document.querySelector('#wisp-consent').checked};
  document.querySelector('#wisp-enable').form.closest('dialog').close();
  return result;
 }),{relay:liveRelay,hosts:'',consent:false},'disable restores unapproved suggestion');
 assert.ok(createdSockets.every(url=>url===relay),'only the controlled fixture relay may be contacted');
 await writeFile(dir+'/measurement.json',JSON.stringify({contrast,suggestion,createdSockets,initialGreen,paintWaitMs,render,httpResult,aborted,events:await events()},null,2));
 console.log('WISP_TLS_ACTUAL_UI_OK',JSON.stringify({render,httpResult,aborted}));
}catch(e){console.error(await events());throw e;}
finally{await browser.close();}
