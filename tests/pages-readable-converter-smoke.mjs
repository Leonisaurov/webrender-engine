import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm,mkdir} from 'node:fs/promises';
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
 // Refusal must preserve original draft and never fall back automatically.
 await load(original.selection);await ready();
 await setFields({lua:example});assert.equal((await state()).lua,example);
 await setFields({lua:'local node = document:getElementById("unknown")'});
 await choose('play-convert-strategy','readable');const before=await state();
 await click('play-convert');
 await wait(()=>!document.getElementById('play-convert').disabled&&document.getElementById('play-state').textContent.includes('Original intacto'));
 const refused=await state();
 assert.equal(refused.selection,before.selection);assert.equal(refused.draftCount,before.draftCount);
 assert.equal(refused.lua,before.lua);assert.equal(refused.html,before.html);assert.equal(refused.css,before.css);
 assert.deepEqual(refused.mode,before.mode);assert.match(refused.status,/Fidelidad/);
 await page.send('Emulation.setDeviceMetricsOverride',{width:414,height:896,deviceScaleFactor:1,mobile:false});
 await wait(()=>innerWidth===414);
 const narrow=await page.evaluate(()=>{
   const host=document.querySelector('.play-converter'),bounds=host.getBoundingClientRect();
   const children=[...host.querySelectorAll('select,button')].map(e=>e.getBoundingClientRect());
   const editor=document.getElementById('play-code-editor').getBoundingClientRect(),section=document.getElementById('play-editor').getBoundingClientRect();
   const scroller=document.querySelector('#play-code-editor .cm-scroller').getBoundingClientRect();
   return {width:host.clientWidth,scrollWidth:host.scrollWidth,editorWidth:editor.width,editorHeight:editor.height,scrollerHeight:scroller.height,
     editorInsideSection:editor.top>=section.top&&editor.bottom<=section.bottom&&editor.left>=section.left&&editor.right<=section.right,
     fit:children.every(r=>r.width>50&&r.left>=bounds.left-1&&r.right<=bounds.right+1),label:document.querySelector('label[for="play-convert-strategy"]').textContent};
 });
 assert.ok(narrow.fit&&narrow.scrollWidth<=narrow.width+1&&narrow.editorHeight>=220&&narrow.scrollerHeight>=200&&narrow.editorWidth>=200&&narrow.editorInsideSection,JSON.stringify(narrow));assert.equal(narrow.label,'Modo');
 await page.evaluate(()=>document.querySelector('.play-converter').scrollIntoView({block:'center'}));
 await page.screenshot({path:'artifacts/readable-converter/readable-narrow.png'});
 console.log('READABLE_UI_REFUSAL_SOURCE_PRESERVATION_NARROW_SELECTOR_OK',JSON.stringify(narrow));
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
