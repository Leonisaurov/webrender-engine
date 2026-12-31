import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-nebula-converter-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18414','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const evidence='artifacts/nebula-converter';await mkdir(evidence,{recursive:true});
let browser,page;
try{
 const base='http://127.0.0.1:18414/webrender-engine/',doc='target/index.html';
 for(let i=0;i<80;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 const inventory=await (await fetch(base+'assets/pages-comparison-projects.json')).json(),row=inventory.entries.find(x=>x.path===doc);
 assert.equal(row.status,'copy');assert.equal(row.project.externalScript,'app.js');
 assert.ok(row.resources.some(x=>x.tag==='link'&&x.url==='styles.css'));assert.ok(row.resources.some(x=>x.tag==='img'&&x.url==='img/hero-dashboard.svg'));
 const actualSource=await (await fetch(base+'target/app.js')).text();assert.equal(actualSource,row.project.javascript);
 browser=await pw.chromium.launch();page=await browser.newPage({viewport:{width:1300,height:920}});
 const wait=(fn,arg=null,timeout=30000)=>page.waitForFunction(fn,arg,{timeout});
 const go=url=>page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
 const uiClick=id=>page.evaluate(id=>document.getElementById(id).click(),id);
 const choose=(id,value)=>page.evaluate(({id,value})=>{const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});
 const ready=async()=>{await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled);const result=await state();if(!result.status.startsWith('Listo')&&result.language==='lua'){
  // Diagnostic execution only after testing the authentic conversion failed.
  // xpcall exposes the J Error object's guest-readable message rather than
  // Lua host's opaque status 2; the original failure is still asserted.
  await page.evaluate(code=>{const f=document.getElementById('play-lua');f.value='local __ok,__err=xpcall(function()\n'+code+'\nend,function(err) if type(err)=="table" then local n=rawget(err,string.char(1).."nom") or rawget(err,"name");local m=rawget(err,string.char(1).."msg") or rawget(err,"message");local tags={};for k,v in pairs(err) do if type(k)=="string" and type(v)=="string" and #tags<12 then tags[#tags+1]=k.."="..string.sub(v,1,500) end end;return tostring(n)..":"..tostring(m).." RAW "..table.concat(tags,"|") end;return tostring(err) end);if not __ok then print("NEBULA_STRUCTURED_ERROR",__err);error(__err,0) end';f.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('play-run').click();},result.lua);
  await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled);
  console.error('NEBULA_CONVERTER_STRUCTURED_ERROR',JSON.stringify((await state()).errors));
 }assert.ok(result.status.startsWith('Listo'),JSON.stringify({status:result.status,errors:result.errors}));};
 const staticReady=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 const state=()=>page.evaluate(()=>{const e=window.__ENGINE__,el=k=>document.getElementById(k),w=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')||'{}');return {status:el('play-state').textContent,language:el('play-script-language').value,selection:el('play-example').value,html:el('play-html').value,javascript:el('play-javascript').value,lua:el('play-lua').value,drafts:w.drafts,base:e.baseUrl,mode:e.pageScripting,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
 const click=async selector=>{
  const point=await page.evaluate(selector=>{const e=window.__ENGINE__;e.flushLayout();e.paint();const el=e.document.querySelector(selector);let b=el?._primaryBox;if(!b)throw Error('No box '+selector);
   if(b.y+Math.min(b.height/2,18)-e.rootScroll.y<110||b.y+b.height/2-e.rootScroll.y>e.viewport.height-30){e.setRootScroll(0,Math.max(0,b.y-145),{behavior:'instant',userInitiated:true});e.flushLayout();e.paint();b=el._primaryBox;}
   const r=e.canvas.getBoundingClientRect(),d=e.dpr||1;
   for(const fy of [.48,.22,.75])for(const fx of [.52,.25,.8]){const docX=b.x+b.width*fx,docY=b.y+b.height*fy,clientX=docX-e.rootScroll.x,clientY=docY-e.rootScroll.y;if(clientX<0||clientY<0||clientX>=e.viewport.width||clientY>=e.viewport.height)continue;let hit=e.input.hit({docX,docY,clientX,clientY})?.element;while(hit){if(hit===el)return{x:r.left+clientX*r.width*d/e.canvas.width,y:r.top+clientY*r.height*d/e.canvas.height};hit=hit.parentElement;}}
   throw Error('Element not hittable '+selector+' '+JSON.stringify({box:[b.x,b.y,b.width,b.height],scroll:e.rootScroll,viewport:e.viewport}));},selector);
  await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
  await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
 };
 const val=id=>page.evaluate(id=>window.__ENGINE__.document.getElementById(id).textContent,id);
 const classes=(selector,name)=>page.evaluate(({selector,name})=>window.__ENGINE__.document.querySelector(selector).classList.contains(name),{selector,name});
 const noErrors=async()=>assert.deepEqual((await state()).errors,[]);
 const setViewport=async(w,h)=>{await page.evaluate(({w,h})=>window.__auroraSetViewport(w,h),{w,h});await wait(({w,h})=>window.__ENGINE__.viewport.width===w&&window.__ENGINE__.viewport.height===h,{w,h});};
 const runInteractions=async label=>{
  await wait(()=>{const e=window.__ENGINE__,d=e.document;return [...d.querySelectorAll('[data-count]')].map(n=>n.textContent).join('|')==='12.480|960.000+|99.99%'&&/^\d{2}:\d{2}:\d{2}$/.test(d.getElementById('serverClock').textContent);},null,10000);
  assert.equal(await page.evaluate(()=>window.__ENGINE__.styleSheets.some(s=>s.url?.endsWith('/target/styles.css'))),true);
  await wait(()=>window.__ENGINE__.document.querySelector('img[src="img/hero-dashboard.svg"]')._loadedImage!==null,null,15000);
  await setViewport(1024,768);
  await click('#themeToggle');await wait(()=>window.__ENGINE__.document.documentElement.classList.contains('theme-dark'));assert.equal(await val('themeLabel'),'Oscuro');
  await click('#dropdownTrigger');await wait(()=>window.__ENGINE__.document.getElementById('productsDropdown').classList.contains('open'));
  await click('#themeToggle');await wait(()=>!window.__ENGINE__.document.getElementById('productsDropdown').classList.contains('open'));assert.equal(await val('themeLabel'),'Claro');
  await click('#openModal');await wait(()=>window.__ENGINE__.document.getElementById('modalOverlay').classList.contains('visible'));
  await click('#modalClose');await wait(()=>window.__ENGINE__.document.getElementById('modalOverlay').hidden===true);
  await click('.tab-btn[data-tab="tab-tools"]');assert.equal(await classes('#tab-tools','is-active'),true);
  await click('.billing-btn[data-cycle="yearly"]');await wait(()=>[...window.__ENGINE__.document.querySelectorAll('.price-amount')].map(n=>n.textContent).join('|')==='0|39|103');
  await click('.faq-item:nth-child(1) .faq-question');assert.equal(await classes('.faq-item:nth-child(1)','open'),true);
  await click('.faq-item:nth-child(2) .faq-question');assert.equal(await classes('.faq-item:nth-child(1)','open'),false);assert.equal(await classes('.faq-item:nth-child(2)','open'),true);
  await page.evaluate(()=>{const d=window.__ENGINE__.document;d.getElementById('fName').value='Test Demo';d.getElementById('fEmail').value='bad-address';d.getElementById('fMessage').value='Mensaje local de prueba para el formulario.';d.getElementById('fTerms').checked=true;});
  await click('#submitBtn');await wait(()=>window.__ENGINE__.document.querySelector('[data-error-for="fEmail"]').textContent.includes('email válido'));
  await page.evaluate(()=>{window.__ENGINE__.document.getElementById('fEmail').value='test@example.invalid';});
  await click('#submitBtn');await wait(()=>!window.__ENGINE__.document.getElementById('formSuccess').hidden&&window.__ENGINE__.document.getElementById('submitBtn').disabled);
  await wait(()=>window.__ENGINE__.document.getElementById('formSuccess').hidden&&!window.__ENGINE__.document.getElementById('submitBtn').disabled&&window.__ENGINE__.document.getElementById('fName').value==='',null,10000);
  await page.evaluate(()=>{window.__ENGINE__.document.getElementById('newsEmail').value='test@example.invalid';});await click('#newsForm button');assert.match(await val('newsMsg'),/¡Listo!/);
  await wait(()=>!window.__ENGINE__.document.getElementById('backTop').hidden);
  assert.ok(parseFloat(await page.evaluate(()=>window.__ENGINE__.document.getElementById('scrollProgress').style.getPropertyValue('width')))>0);
  await click('#backTop');await wait(()=>window.__ENGINE__.rootScroll.y<=1);
  await setViewport(390,844);
  await click('#navBurger');await wait(()=>window.__ENGINE__.document.getElementById('mainNav').classList.contains('mobile-open'));
  await click('#dropdownTrigger');await wait(()=>window.__ENGINE__.document.getElementById('dropdownPanel')._computedStyle?.get('display')==='block');
  await click('.dropdown-item');await wait(()=>!window.__ENGINE__.document.getElementById('mainNav').classList.contains('mobile-open'));
  await noErrors();await page.screenshot({path:evidence+'/'+label+'-mobile.png'});
  console.log('NEBULA_NATIVE_INTERACTION_MATRIX_OK',label);
 };
 await go(base+'index.html?doc='+encodeURIComponent('/webrender-engine/'+doc));
 await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('comparison-copy-link').hidden);
 const copyUrl=await page.evaluate(()=>document.getElementById('comparison-copy-link').href);
 await go(copyUrl);await staticReady();const original=await state();
 assert.equal(original.javascript,actualSource);assert.equal(original.base,base+doc);assert.deepEqual(original.mode,{lua:false,javascript:false});
 await uiClick('play-run');await ready();await runInteractions('original-quickjs');
 await setViewport(1024,768);await choose('play-convert-strategy','fidelity');await uiClick('play-convert');await staticReady();const converted=await state();
 assert.equal(converted.language,'lua');assert.deepEqual(converted.mode,{lua:false,javascript:false});assert.equal(converted.html,original.html);assert.equal(converted.base,base+doc);assert.equal(converted.drafts.find(x=>x.id===original.selection).code.javascript,actualSource);
 await uiClick('play-run');await ready();await runInteractions('converted-native-lua');
 assert.equal(await (await fetch(base+'target/app.js')).text(),actualSource);
 console.log('NEBULA_ACTUAL_EXTERNAL_SCRIPT_SOURCE_AND_NATIVE_LUA_FIDELITY_OK');
} catch(error) {
 const diagnostic=page?await page.evaluate(()=>({status:document.getElementById('play-state')?.textContent,errors:window.__ENGINE__?.consoleEntries?.slice(-15),scroll:window.__ENGINE__?.rootScroll,viewport:window.__ENGINE__?.viewport})).catch(e=>String(e)):null;
 console.error('NEBULA_CONVERTER_FAILURE',JSON.stringify(diagnostic));await writeFile(evidence+'/failure.json',JSON.stringify(diagnostic,null,2));throw error;
} finally {await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
