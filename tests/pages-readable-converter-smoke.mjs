import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-readable-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18391','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
try{
 const base='http://127.0.0.1:18391/webrender-engine/';
 for(let i=0;i<50;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg)=>page.waitForFunction(fn,arg??null,{timeout:30000});
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id);
 const choose=(id,value)=>page.evaluate(({id,value})=>{const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});
 const setFields=fields=>page.evaluate(fields=>{for(const [key,value] of Object.entries(fields)){const el=document.getElementById('play-'+key);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));}},fields);
 const state=()=>page.evaluate(()=>{
   const el=k=>document.getElementById(k),saved=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')||'{}');
   return {status:el('play-state').textContent,language:el('play-script-language').value,choice:el('play-convert-strategy').value,selection:el('play-example').value,
     lua:el('play-lua').value,javascript:el('play-javascript').value,html:el('play-html').value,css:el('play-css').value,
     draft:saved.drafts?.find(d=>d.id===saved.active)?.code,draftCount:saved.drafts?.length,
     mode:window.__ENGINE__.pageScripting,console:el('console-output').textContent,errors:window.__ENGINE__.consoleEntries.filter(x=>x.level==='error').map(x=>String(x.message)),
     preludes:performance.getEntriesByType('resource').filter(r=>/pages-converter-guest\./.test(r.name)).length};
 });
 const ready=()=>wait(()=>!document.getElementById('play-run').disabled&&window.__ENGINE__?.ready&&document.getElementById('play-state').textContent.startsWith('Listo'));
 const staticReady=()=>wait(()=>!document.getElementById('play-run').disabled&&window.__ENGINE__?.ready&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 const go=async()=>page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 const load=async id=>{await choose('play-example',id);await click('play-load-example');};
 const convert=async()=>{await click('play-convert');await staticReady();return state();};
 const example='-- Buscaminas clásico: primera casilla segura, expansión y banderas.\nlocal rows,cols,mines = 8,8,10';
 const expected='// Buscaminas clásico: primera casilla segura, expansión y banderas.\nlet [rows, cols, mines] = [8, 8, 10];\n';
 const html='<main><h1>Readable conversion</h1></main>',css='h1 { color: green; }';
 await go();
 await wait(()=>window.__ENGINE__?.document?.getElementById('rune')?.getAttribute('data-ready')==='yes');
 assert.equal((await state()).choice,'fidelity');
 await setFields({html,css,lua:example});const original=await state();
 const fidelity=await convert();assert.equal(fidelity.language,'javascript');
 assert.match(fidelity.javascript,/__AuroraConvertedLuaRun/);assert.equal(fidelity.draft.strategy,'fidelity');
 assert.equal(fidelity.draft.runtime,'luahost');assert.notEqual(fidelity.selection,original.selection);
 assert.deepEqual(fidelity.mode,{lua:false,javascript:false});assert.equal(fidelity.html,html);assert.equal(fidelity.css,css);
 await mkdir('artifacts/readable-converter',{recursive:true});
 await page.screenshot({path:'artifacts/readable-converter/fidelity-example.png'});
 // A new Fidelity copy retains its exact plain source and the idle selector
 // remains usable. Conversion uses that source, not the generated adapter.
 assert.equal(await page.evaluate(()=>document.getElementById('play-convert-strategy').disabled),false);
 await setFields({javascript:fidelity.javascript+'\n// preserve edited Fidelity copy'});
 await page.evaluate(()=>document.getElementById('play-convert-strategy').focus());
 await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'End',code:'End',windowsVirtualKeyCode:35});
 await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'End',code:'End',windowsVirtualKeyCode:35});
 await wait(()=>document.getElementById('play-convert-strategy').value==='readable');
 const sibling=await convert();assert.equal(sibling.javascript,expected);
 assert.equal(sibling.draft.runtime,'plain');assert.notEqual(sibling.selection,fidelity.selection);
 assert.equal(await page.evaluate(id=>JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')).drafts.find(d=>d.id===id).code.javascript,fidelity.selection),fidelity.javascript+'\n// preserve edited Fidelity copy');
 // A legacy Fidelity draft without verified source remains intact and clearly
 // explains why the native controls are disabled, including a hover title.
 await load(fidelity.selection);await staticReady();
 await page.evaluate(id=>{const key='aurora-playground-workspace-v2',saved=JSON.parse(localStorage.getItem(key));delete saved.drafts.find(d=>d.id===id).origin;localStorage.setItem(key,JSON.stringify(saved));},fidelity.selection);
 await go();await staticReady();
 const disabled=await page.evaluate(()=>{const mode=document.getElementById('play-convert-strategy'),button=document.getElementById('play-convert'),note=document.getElementById('play-convert-note');return {mode:mode.disabled,button:button.disabled,reason:mode.parentElement.title,aria:mode.getAttribute('aria-describedby'),note:note.textContent,cursor:getComputedStyle(mode).cursor,background:getComputedStyle(mode).backgroundColor};});
 assert.equal(disabled.mode,true);assert.equal(disabled.button,true);assert.equal(disabled.aria,'play-convert-note');
 assert.match(disabled.reason,/fuente original|proyecto original/);assert.match(disabled.note,/proyecto original/);
 assert.equal(disabled.cursor,'not-allowed');assert.equal(disabled.background,'rgb(27, 28, 38)');
 assert.equal((await state()).javascript,fidelity.javascript+'\n// preserve edited Fidelity copy');
 console.log('FIDELITY_SOURCE_SIBLING_AND_LEGACY_DISABLED_EXPLANATION_OK');
 await load(original.selection);await ready();
 assert.equal((await state()).lua,example);
 // Real key input on the native select. Selection alone cannot convert/run.
 await page.evaluate(()=>document.getElementById('play-convert-strategy').focus());
 await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'End',code:'End',windowsVirtualKeyCode:35});
 await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'End',code:'End',windowsVirtualKeyCode:35});
 await wait(()=>document.getElementById('play-convert-strategy').value==='readable');
 const afterChoice=await state();assert.equal(afterChoice.selection,original.selection);assert.equal(afterChoice.lua,example);
 assert.match(await page.evaluate(()=>document.getElementById('play-convert-note').textContent),/sin adaptador/);
 const readable=await convert();assert.equal(readable.javascript,expected);assert.equal(readable.language,'javascript');
 assert.equal(readable.draft.runtime,'plain');assert.equal(readable.draft.strategy,'readable');
 assert.notEqual(readable.selection,original.selection);assert.deepEqual(readable.mode,{lua:false,javascript:false});
 assert.equal(readable.html,html);assert.equal(readable.css,css);
 assert.equal(readable.preludes,0);assert.equal(readable.errors.length,0);
 await page.screenshot({path:'artifacts/readable-converter/readable-example.png'});
 console.log('READABLE_UI_EXACT_USER_EXAMPLE_DEFAULT_FIDELITY_OK');
 // Converted JS requires Run even after a fresh document. The editable plain
 // code can be extended and then reverse-converted without a compatibility prelude.
 await go();await staticReady();let st=await state();
 assert.equal(st.selection,readable.selection);assert.equal(st.javascript,expected);
 assert.equal(st.choice,'fidelity');assert.deepEqual(st.mode,{lua:false,javascript:false});
 await setFields({javascript:expected+'console.log(rows, cols, mines);\n'});
 await click('play-run');await ready();st=await state();
 assert.deepEqual(st.mode,{lua:false,javascript:true});assert.match(st.console,/8\s+8\s+10/);assert.equal(st.errors.length,0);assert.equal(st.preludes,0);
 await choose('play-convert-strategy','readable');
 const reverse=await convert();assert.equal(reverse.language,'lua');
 assert.match(reverse.lua,/-- Buscaminas clásico: primera casilla segura, expansión y banderas\.\nlocal rows, cols, mines = 8, 8, 10\n/);
 assert.doesNotMatch(reverse.lua,/\bJ\.|__AuroraConverted/);
 assert.equal(reverse.draft.runtime,'plain');assert.equal(reverse.draft.strategy,'readable');
 assert.deepEqual(reverse.mode,{lua:false,javascript:false});assert.equal(reverse.preludes,0);
 await page.screenshot({path:'artifacts/readable-converter/readable-reverse.png'});
 // Especially important: generated plain Lua must not auto-run on reload.
 await go();await staticReady();st=await state();assert.equal(st.selection,reverse.selection);assert.equal(st.lua,reverse.lua);
 assert.deepEqual(st.mode,{lua:false,javascript:false});assert.doesNotMatch(st.console,/8\s+8\s+10/);
 await click('play-run');await ready();st=await state();
 assert.deepEqual(st.mode,{lua:true,javascript:false});assert.match(st.console,/8\s+8\s+10/);assert.equal(st.errors.length,0);assert.equal(st.preludes,0);
 console.log('READABLE_UI_BIDIRECTIONAL_NATIVE_RUN_NO_PRELUDE_NO_AUTORUN_OK');
 // Exact-valued index proof may not remove side effects. Run the
 // source-independent converted copies in each real guest and verify order/count.
 await load(original.selection);await ready();
 await setFields({lua:'local function idx() print("index evaluated") return 1 end\nlocal a={9,10}\nprint(a[idx()])'});
 await choose('play-convert-strategy','readable');
 const sideJs=await convert();assert.match(sideJs.javascript,/idx\(\)\s*-\s*1/);
 await click('play-run');await ready();st=await state();
 assert.equal((st.console.match(/index evaluated/g)||[]).length,1);
 assert.match(st.console,/index evaluated[\s\S]*9/);
 const sideLua=await convert();assert.match(sideLua.lua,/idx\(\)/);
 await click('play-run');await ready();st=await state();
 assert.equal((st.console.match(/index evaluated/g)||[]).length,1);
 assert.match(st.console,/index evaluated[\s\S]*9/);assert.equal(st.errors.length,0);
 console.log('READABLE_UI_INDEX_EVALUATION_ONCE_BOTH_GUESTS_OK');

 // Complete original Constelaciones example: real click geometry, all four
 // independent loop captures, explicit Run and round-trip readable conversion.
 const guestClick=async id=>{
   const point=await page.evaluate(id=>{
     const e=window.__ENGINE__;e.flushLayout();e.paint();
     const n=e.document.getElementById(id),b=n._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr;
     for(const fy of [.5,.2,.8])for(const fx of [.5,.2,.8]){
       const docX=b.x+b.width*fx,docY=b.y+b.height*fy,clientX=docX-e.rootScroll.x,clientY=docY-e.rootScroll.y;
       if(clientX<0||clientY<0||clientX>=e.viewport.width||clientY>=e.viewport.height)continue;
       if(e.input.hit({docX,docY,clientX,clientY})?.element===n)return {x:r.left+clientX*r.width*d/e.canvas.width,y:r.top+clientY*r.height*d/e.canvas.height};
     }
     return null;
   },id);
   assert.ok(point,"Expected visible native Aurora hit region for "+id);
   await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
   await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
 };
 const gridCheck=async()=>{
   for(const [id,name] of [['a','Estrella polar'],['b','Luna creciente'],['c','Estrella de cristal'],['d','Sol']]){
     await guestClick(id);await wait(name=>window.__ENGINE__.document.getElementById('message').textContent===name,name);
   }
   assert.equal((await state()).errors.length,0);
 };
 await load('grid');await ready();const gridSource=await state();await gridCheck();
 await choose('play-convert-strategy','readable');const gridJS=await convert();
 assert.match(gridJS.javascript,/Object\.entries\(names\)/);assert.match(gridJS.javascript,/\.addEventListener\("click"/);
 assert.doesNotMatch(gridJS.javascript,/__AuroraConvertedLuaRun|\bH\./);assert.equal(gridJS.preludes,0);
 await click('play-run');await ready();await gridCheck();
 const gridLua=await convert();assert.match(gridLua.lua,/ipairs\(/);assert.match(gridLua.lua,/:addEventListener\("click"/);
 await click('play-run');await ready();await gridCheck();await page.screenshot({path:'artifacts/readable-converter/grid-roundtrip.png'});
 console.log('READABLE_ACTUAL_GRID_ROUNDTRIP_FOUR_CLICKS_OK');
 await load('grid');await ready();assert.equal((await state()).lua,gridSource.lua);
 // Native methods: receiver evaluation once, explicit null/nil and real
 // property/attribute/class/style writes, then Canvas pixel equality.
 await setFields({html:'<main><button id="run">Run</button><p id="result">Ready</p><canvas id="art" width="48" height="32"></canvas></main>',
 css:'body{margin:0;padding:12px;background:#eee}canvas{display:block;width:48px;height:32px}',
 lua:`local function receiver()
  print("RECEIVER_ONCE")
  return document:getElementById("result")
end
receiver():setAttribute("data-ready","yes")
local node=document:getElementById("result")
local missing=document:getElementById("not-present")
if missing==nil and node~=nil then
  node.textContent="Nullable OK"
  node.classList:add("marked")
  node.style:setProperty("color","green")
end
local art=document:getElementById("art")
local ctx=art:getContext("2d")
ctx.fillStyle="#224466"
ctx:fillRect(0,0,48,32)
document:getElementById("run"):addEventListener("click",function()
  node.textContent="CLICK_OK"
  ctx.fillStyle="#ee4422"
  ctx:fillRect(8,8,20,16)
end)`});
 const methodsCheck=async()=>{
   await wait(()=>window.__ENGINE__.document.getElementById('result').textContent==='Nullable OK');
   assert.equal((await state()).errors.length,0);
   const attr=await page.evaluate(()=>{const n=window.__ENGINE__.document.getElementById('result');return {ready:n.getAttribute('data-ready'),marked:n.classList.contains('marked'),color:n.style.getPropertyValue('color')};});
   assert.deepEqual(attr,{ready:'yes',marked:true,color:'green'});
   assert.equal(((await state()).console.match(/RECEIVER_ONCE/g)||[]).length,1);
   const pixel=()=>page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();e.paint();const b=e.document.getElementById('art')._primaryBox;return [...e.canvas.getContext('2d').getImageData(Math.floor((b.contentX+12)*e.dpr),Math.floor((b.contentY+12)*e.dpr),1,1).data];});
   assert.deepEqual(await pixel(),[34,68,102,255]);
   await guestClick('run');await wait(()=>window.__ENGINE__.document.getElementById('result').textContent==='CLICK_OK');
   assert.deepEqual(await pixel(),[238,68,34,255]);assert.equal((await state()).errors.length,0);
 };
 await click('play-run');await ready();await methodsCheck();
 await choose('play-convert-strategy','readable');const methodsJS=await convert();
 assert.match(methodsJS.javascript,/receiver\(\)\.setAttribute/);assert.match(methodsJS.javascript,/ctx\.fillRect/);
 await click('play-run');await ready();await methodsCheck();
 const methodsLua=await convert();assert.match(methodsLua.lua,/receiver\(\):setAttribute/);assert.match(methodsLua.lua,/ctx:fillRect/);
 await click('play-run');await ready();await methodsCheck();
 console.log('READABLE_NATIVE_DOM_METHODS_NULL_BINDING_CLICK_CANVAS_PARITY_OK');

 // Entire original Horizons, not a rewritten approximation. Compare all
 // three frame pixel hashes in source Lua, readable QuickJS, and reverse Lua.
 const sceneCheck=async()=>{
   const names=['Amanecer','Montaña','Medianoche'],hashes=[];
   for(let i=0;i<names.length;i++){
     await wait(name=>window.__ENGINE__.document.getElementById('scene-name').textContent===name,names[i]);
     const digest=await page.evaluate(async()=>{
       const e=window.__ENGINE__;e.flushLayout();e.paint();const b=e.document.getElementById('landscape')._primaryBox;
       const pixels=e.canvas.getContext('2d').getImageData(Math.floor(b.contentX*e.dpr),Math.floor(b.contentY*e.dpr),Math.round(b.contentW*e.dpr),Math.round(b.contentH*e.dpr)).data;
       const raw=await crypto.subtle.digest('SHA-256',pixels);
       return [...new Uint8Array(raw)].map(x=>x.toString(16).padStart(2,'0')).join('');
     });
     hashes.push(digest);await guestClick('landscape');
   }
   await wait(()=>window.__ENGINE__.document.getElementById('scene-name').textContent==='Amanecer');
   assert.equal(new Set(hashes).size,3);assert.equal((await state()).errors.length,0);return hashes;
 };
 await load('canvasLab');await ready();const horizonsSource=await state();const baselineScenes=await sceneCheck();
 await choose('play-convert-strategy','readable');const horizonsJS=await convert();
 assert.match(horizonsJS.javascript,/function\(color, x, y, peak, right\)/);assert.match(horizonsJS.javascript,/Math\.PI/);assert.doesNotMatch(horizonsJS.javascript,/__AuroraConvertedLuaRun|\bH\./);
 await click('play-run');await ready();assert.deepEqual(await sceneCheck(),baselineScenes);
 const horizonsLua=await convert();assert.match(horizonsLua.lua,/math\.pi/);assert.doesNotMatch(horizonsLua.lua,/\bJ\./);
 await click('play-run');await ready();assert.deepEqual(await sceneCheck(),baselineScenes);
 // The older writer produced #((palettes)) and redundant nested parentheses.
 // Existing persisted drafts must be able to convert, not only fresh ones.
 const oldDraft=horizonsLua.lua.replace(/#\(palettes\)/,'#((palettes))');
 assert.notEqual(oldDraft,horizonsLua.lua,'old generated nested parentheses fixture');
 await setFields({lua:oldDraft});
 const horizonsJS2=await convert();assert.equal(horizonsJS2.javascript,horizonsJS.javascript);
 assert.equal(horizonsJS2.selection,horizonsJS.selection,'identical reconversion reuses existing draft');
 assert.equal(horizonsJS2.draftCount,horizonsLua.draftCount,'no duplicate JS draft created');
 await click('play-run');await ready();assert.deepEqual(await sceneCheck(),baselineScenes);
 const horizonsLua2=await convert();assert.equal(horizonsLua2.lua,horizonsLua.lua);
 assert.notEqual(horizonsLua2.selection,horizonsLua.selection,'edited Lua draft is preserved separately');
 assert.equal(await page.evaluate(id=>JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')).drafts.find(d=>d.id===id).code.lua,horizonsLua.selection),oldDraft);
 await click('play-run');await ready();assert.deepEqual(await sceneCheck(),baselineScenes);
 const horizonsJS3=await convert();assert.equal(horizonsJS3.javascript,horizonsJS.javascript);
 assert.equal(horizonsJS3.selection,horizonsJS.selection);
 assert.equal(horizonsJS3.draftCount,horizonsLua2.draftCount,'stable reconversion does not grow draft list');
 await click('play-run');await ready();assert.deepEqual(await sceneCheck(),baselineScenes);
 console.log('READABLE_ACTUAL_HORIZONS_REPEATED_ROUNDTRIP_SAME_SCENES_NO_GROWTH');
 await page.screenshot({path:'artifacts/readable-converter/horizons-roundtrip.png'});
 console.log('READABLE_ACTUAL_HORIZONS_THREE_SCENE_HASH_ROUNDTRIP_OK',JSON.stringify(baselineScenes));
 await load('canvasLab');await ready();assert.equal((await state()).lua,horizonsSource.lua);

 // Complete original Count and Grimorio examples, with real authored UI
 // interactions in native Lua, converted QuickJS, and reconverted native Lua.
 const counterCheck=async()=>{
   for(const [id,value] of [['plus','1'],['plus','2'],['minus','1'],['minus','0'],['minus','-1'],['plus','0']]){
     await guestClick(id);await wait(value=>window.__ENGINE__.document.getElementById('value').textContent===value,value);
   }
   assert.equal((await state()).errors.length,0);
 };
 const runeCheck=async()=>{
   const names=['Luz de la luna','Llama carmesí','Estrella de cristal','Luz de la luna','Llama carmesí'];
   for(let i=0;i<names.length;i++){
     await guestClick('summon');
     await wait(({name,i})=>window.__ENGINE__.document.getElementById('rune').textContent===name&&window.__ENGINE__.document.getElementById('count').textContent==='Invocaciones: '+(i+1),{name:names[i],i});
   }
   assert.equal((await state()).errors.length,0);
 };
 for(const [id,check] of [['counter',counterCheck],['runes',runeCheck]]){
   await load(id);await ready();const source=await state();await check();
   await choose('play-convert-strategy','readable');const jsCopy=await convert();
   assert.match(jsCopy.javascript,/BigInt\.asIntN\(64/);assert.doesNotMatch(jsCopy.javascript,/__AuroraConvertedLuaRun|\bH\./);
   assert.deepEqual(jsCopy.mode,{lua:false,javascript:false});
   await click('play-run');await ready();await check();
   const luaCopy=await convert();assert.doesNotMatch(luaCopy.lua,/\bJ\./);
   await click('play-run');await ready();await check();
   await page.screenshot({path:'artifacts/readable-converter/'+id+'-roundtrip.png'});
   await load(id);await ready();assert.equal((await state()).lua,source.lua);
   console.log('READABLE_ACTUAL_'+id.toUpperCase()+'_ROUNDTRIP_INTERACTION_OK');
 }
 // Native guests must actually agree at signed64 wrap, not merely compile
 // small counts. Check precise displayed string on each physical click.
 await setFields({html:'<button id="step">Step</button><p id="wide">0</p>',css:'body{padding:16px}',
 lua:`local n=9223372036854775807
local wide=document:getElementById("wide")
wide.textContent=tostring(n)
document:getElementById("step"):addEventListener("click",function()
  n=n+1
  wide.textContent=tostring(n)
end)`});
 const boundaryCheck=async()=>{
   await wait(()=>window.__ENGINE__.document.getElementById('wide').textContent==='9223372036854775807');
   for(const value of ['-9223372036854775808','-9223372036854775807']){await guestClick('step');await wait(value=>window.__ENGINE__.document.getElementById('wide').textContent===value,value);}
   assert.equal((await state()).errors.length,0);
 };
 await click('play-run');await ready();await boundaryCheck();
 await choose('play-convert-strategy','readable');await convert();await click('play-run');await ready();await boundaryCheck();
 await convert();await click('play-run');await ready();await boundaryCheck();
 console.log('READABLE_ACTUAL_SIGNED64_WRAP_BOTH_GUESTS_OK');
 // Full actual Playground catalogue via production Worker. Report changes to
 // support as diagnostics, rather than claiming unsuccessful scripts convert.
 const inventory=[];
 for(const id of ['clavopolis','pollito','buscaminas','sunnyCluck','canvasLab','runes','counter','grid']){
   await load(id);await ready();const original=await state();
   const runWorker=(source,from,strategy)=>page.evaluate(({source,from,strategy})=>new Promise((resolve,reject)=>{
     const start=performance.now(),worker=new Worker(new URL('assets/pages-converter-worker.js',location.href),{type:'module'});
     const timer=setTimeout(()=>{worker.terminate();reject(Error('Worker exceeded 5 second compilation budget'));},5000);
     worker.onmessage=e=>{clearTimeout(timer);worker.terminate();resolve({...e.data,elapsedMs:performance.now()-start});};
     worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(Error('Production Worker load failed: '+(e.message||e.filename||'no browser error detail')));};
     worker.postMessage({source,from,strategy});
   }),{source,from,strategy});
   const readableResult=await runWorker(original.lua,'lua','readable'),fidelityResult=await runWorker(original.lua,'lua','fidelity');
   const summarize=r=>({ok:r.ok,elapsedMs:r.elapsedMs,...r.ok?{chars:r.code.length,helpers:r.helpers??[]}:{message:r.message}});
   const row={id,sourceChars:original.lua.length,readable:summarize(readableResult),fidelity:summarize(fidelityResult)};
   if(['clavopolis','pollito','buscaminas','sunnyCluck'].includes(id))assert.ok(readableResult.helpers?.length>0);else assert.equal(readableResult.helpers?.length??0,0);
   if(readableResult.ok){const reverse=await runWorker(readableResult.code,'javascript','readable');row.reverse=summarize(reverse);assert.ok(reverse.ok,JSON.stringify(row));}
   // Both 37K genuine scripts must now reach real analysis, not a size-only refusal.
   if(id==='clavopolis'||id==='sunnyCluck'){assert.ok(row.sourceChars>32000&&row.sourceChars<=48000);assert.doesNotMatch(row.readable.message??'',/48\.000 caracteres/);}
   assert.equal((await state()).selection,id);assert.equal((await state()).lua,original.lua);
   inventory.push(row);
 }
 assert.deepEqual(inventory.filter(x=>x.fidelity.ok).map(x=>x.id),['clavopolis','pollito','buscaminas','sunnyCluck','canvasLab','runes','counter','grid']);
 assert.deepEqual(inventory.filter(x=>x.readable.ok).map(x=>x.id),['clavopolis','pollito','buscaminas','sunnyCluck','canvasLab','runes','counter','grid']);
 await writeFile('artifacts/readable-converter/project-inventory.json',JSON.stringify(inventory,null,2));
 console.log('READABLE_PRODUCTION_WORKER_EIGHT_PROJECT_INVENTORY',JSON.stringify(inventory));
 // Refusal must preserve original draft and never fall back automatically.
 await load(original.selection);await ready();
 await setFields({lua:example});assert.equal((await state()).lua,example);
 await setFields({lua:'local node = document:getElementById("unknown"); node:unsupportedMethod()'});
 await choose('play-convert-strategy','readable');const before=await state();
 await click('play-convert');
 await wait(()=>!document.getElementById('play-convert').disabled&&document.getElementById('play-state').textContent.includes('Original intacto'));
 const refused=await state();
 assert.equal(refused.selection,before.selection);assert.equal(refused.draftCount,before.draftCount);
 assert.equal(refused.lua,before.lua);assert.equal(refused.html,before.html);assert.equal(refused.css,before.css);
 assert.deepEqual(refused.mode,before.mode);assert.match(refused.status,/Fidelidad/);
 // Draft management: explicit confirmation, no original deletion, and only
 // byte-identical converted copies removed. Simulate historical duplicates
 // in the isolated test browser's storage, not production user storage.
 await page.evaluate(({id})=>{const key='aurora-playground-workspace-v2',saved=JSON.parse(localStorage.getItem(key)),src=saved.drafts.find(d=>d.id===id);if(!src)throw new Error('Missing converted draft fixture');const copy=structuredClone(src),edit=structuredClone(src),one=structuredClone(src);copy.id='custom-99991';copy.label='Duplicate fixture';edit.id='custom-99992';edit.label='Edited fixture';edit.code.javascript+=(edit.code.language==='javascript'?'\n// unique edited copy':'');if(edit.code.language==='lua')edit.code.lua+='\n-- unique edited copy';one.id='custom-99993';one.label='Delete individual fixture';saved.drafts.push(copy,edit,one);localStorage.setItem(key,JSON.stringify(saved));},{id:horizonsJS.selection});
 await go();await wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&!/Preparando|Ejecutando|Convirtiendo/.test(document.getElementById('play-state').textContent));
 const savedIds=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')).drafts.map(d=>d.id));
 await choose('play-example','runes');assert.equal(await page.evaluate(()=>document.getElementById('play-delete-draft').disabled),true);
 await choose('play-example','custom-99993');assert.equal(await page.evaluate(()=>document.getElementById('play-delete-draft').disabled),false);
 await click('play-delete-draft');await wait(()=>document.getElementById('play-draft-dialog').open);
 await page.evaluate(()=>document.querySelector('#play-draft-dialog button[value="cancel"]').click());
 await wait(()=>!document.getElementById('play-draft-dialog').open);
 assert.ok((await savedIds()).includes('custom-99993'),'Cancel keeps selected draft');
 // Cancel, reopen and confirm within one task, before the old native close
 // event is delivered. Only the explicitly confirmed request may be applied.
 await click('play-delete-draft');await wait(()=>document.getElementById('play-draft-dialog').open);
 await page.evaluate(()=>{const dialog=document.getElementById('play-draft-dialog');dialog.querySelector('button[value="cancel"]').click();if(dialog.open)throw new Error('Cancel did not close');document.getElementById('play-delete-draft').click();if(!dialog.open)throw new Error('Immediate reopen failed');document.getElementById('play-confirm-draft-delete').click();});
 await wait(()=>document.getElementById('play-draft-status').textContent.includes('eliminó 1'));
 assert.ok(!(await savedIds()).includes('custom-99993'),'explicit confirmation removes only selected draft');
 await click('play-clean-drafts');await wait(()=>document.getElementById('play-draft-dialog').open);
 await click('play-confirm-draft-delete');await wait(()=>!JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')).drafts.some(d=>d.id==='custom-99991'));
 const remaining=await savedIds();assert.ok(!remaining.includes('custom-99991'),'identical generated duplicate removed');assert.ok(remaining.includes('custom-99992'),'different edited draft preserved');assert.ok(remaining.includes(horizonsJS.selection),'original converted result retained');
 assert.ok(await page.evaluate(()=>!!document.querySelector('#play-example option[value="runes"]')),'built-in example retained');
 console.log('DRAFT_MANAGEMENT_CONFIRM_CANCEL_AND_EXACT_DUPLICATE_CLEANUP_OK');
 await page.send('Emulation.setDeviceMetricsOverride',{width:414,height:896,deviceScaleFactor:1,mobile:false});
 await wait(()=>innerWidth===414);
 const narrow=await page.evaluate(()=>{
   const host=document.querySelector('.play-converter'),bounds=host.getBoundingClientRect();
   const children=[...host.querySelectorAll('select,button')].filter(e=>e.getClientRects().length>0).map(e=>e.getBoundingClientRect());
   const hiddenBundle=document.getElementById('play-bundle-wrap').hidden&&document.getElementById('play-bundle-file').getClientRects().length===0;
   const editor=document.getElementById('play-code-editor').getBoundingClientRect(),section=document.getElementById('play-editor').getBoundingClientRect();
   const scroller=document.querySelector('#play-code-editor .cm-scroller').getBoundingClientRect();
   return {width:host.clientWidth,scrollWidth:host.scrollWidth,editorWidth:editor.width,editorHeight:editor.height,scrollerHeight:scroller.height,
     editorInsideSection:editor.top>=section.top&&editor.bottom<=section.bottom&&editor.left>=section.left&&editor.right<=section.right,
     visibleControls:children.length,hiddenBundle,fit:children.every(r=>r.width>50&&r.left>=bounds.left-1&&r.right<=bounds.right+1),label:document.querySelector('label[for="play-convert-strategy"]').textContent};
 });
 assert.ok(narrow.visibleControls===3&&narrow.hiddenBundle&&narrow.fit&&narrow.scrollWidth<=narrow.width+1&&narrow.editorHeight>=220&&narrow.scrollerHeight>=200&&narrow.editorWidth>=200&&narrow.editorInsideSection,JSON.stringify(narrow));assert.equal(narrow.label,'Modo');
 await page.evaluate(()=>document.querySelector('.play-converter').scrollIntoView({block:'center'}));
 await page.screenshot({path:'artifacts/readable-converter/readable-narrow.png'});
 console.log('READABLE_UI_REFUSAL_SOURCE_PRESERVATION_NARROW_SELECTOR_OK',JSON.stringify(narrow));
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
