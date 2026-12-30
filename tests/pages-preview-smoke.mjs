import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import pw from './cdp.mjs';
import { mkdtemp, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-pages-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18387','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
try{
  for(let i=0;i<50;i++){try{if((await fetch('http://127.0.0.1:18387/webrender-engine/')).ok)break;}catch{} await new Promise(r=>setTimeout(r,100));}
  browser=await pw.chromium.launch();
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const base='http://127.0.0.1:18387/webrender-engine/';
  await page.goto(base,{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
  assert.equal(await page.evaluate(()=>window.__ENGINE__.currentUrl),base+'target/index.html');
  const pickerState=await page.evaluate(()=>{
    const picker=document.getElementById('demo-picker');
    return {value:picker.value, options:Array.from(picker.options, option => option.value)};
  });
  assert.equal(pickerState.value,'/webrender-engine/target/index.html');
  assert.ok(pickerState.options.includes('/webrender-engine/target/lua-grimorio.html'));
  assert.ok(pickerState.options.includes('/webrender-engine/target/lua-polyglot.html'));
  assert.ok(pickerState.options.includes('/webrender-engine/target/graphics-webgl.html'));
  assert.ok(pickerState.options.includes('/webrender-engine/target/media-test/index.html'));
  assert.ok(pickerState.options.includes('/webrender-engine/target-sites/cern.html'));
  for(const path of pickerState.options.filter(Boolean)){
    assert.equal((await fetch('http://127.0.0.1:18387'+path)).status,200,path);
  }
  const beforeViewport=await page.evaluate(()=>JSON.stringify(window.__ENGINE__.viewport));
  const selectDemo=async value=>page.evaluate(value=>{
    const picker=document.getElementById('demo-picker');
    picker.value=value;
    picker.dispatchEvent(new Event('change',{bubbles:true}));
  },value);
  await selectDemo('/webrender-engine/target/lua-grimorio.html');
  await page.waitForFunction(()=>window.__ENGINE__?.document?.getElementById('rune')?.getAttribute('data-ready')==='yes',null,{timeout:30000});
  assert.equal(await page.evaluate(()=>JSON.stringify(window.__ENGINE__.viewport)),beforeViewport);
  assert.equal(await page.evaluate(()=>new URL(location.href).searchParams.get('doc')),'/webrender-engine/target/lua-grimorio.html');
  assert.equal(await page.evaluate(()=>document.getElementById('document-url').value),'/webrender-engine/target/lua-grimorio.html');
  const state=await page.evaluate(()=>{
    const e=window.__ENGINE__, button=e.document.getElementById('summon'), box=button._primaryBox, rect=e.canvas.getBoundingClientRect(), dpr=window.devicePixelRatio||1;
    const clientX=rect.left+(box.x+box.width/2)*rect.width*dpr/e.canvas.width,clientY=rect.top+(box.y+box.height/2)*rect.height*dpr/e.canvas.height;
    for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX,clientY,button:0,buttons,bubbles:true}));
    return {text:e.document.getElementById('rune').textContent,count:e.document.getElementById('count').textContent,lua:!!e.luaRuntime,js:!!e.scriptRuntime,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts)};
  });
  console.log(JSON.stringify(state));
  assert.equal(state.text,'Luz de la luna');assert.equal(state.count,'Invocaciones: 1');assert.equal(state.lua,true);assert.equal(state.js,false);assert.deepEqual(state.errors,[]);
  await selectDemo('/webrender-engine/target/index.html');
  await page.waitForFunction(()=>window.__ENGINE__?.ready && window.__ENGINE__?.currentUrl?.endsWith('/target/index.html') && !!window.__ENGINE__.document?.getElementById('navBurger'),null,{timeout:30000});
  assert.equal(await page.evaluate(()=>JSON.stringify(window.__ENGINE__.viewport)),beforeViewport);
  console.log('DEMO_PICKER_SMOKE_OK', pickerState.options.length-1, 'documents');

  // Actual canvas events: CSS cursor is projected onto the host cursor,
  // including recomputation after :hover, inheritance and reset on leave.
  await page.evaluate(async () => {
    await window.__ENGINE__.loadDocument('<body style="margin:0"><a id="link" href="#fixture" style="display:block;width:150px;height:36px">Link</a><button id="button" style="display:block;width:150px;height:36px">Button</button><div id="custom" style="width:150px;height:40px;cursor:grab"><span id="nested">Inherited</span></div><div id="hover" style="width:150px;height:40px">Hover</div><style>#hover:hover {cursor:crosshair}</style><div id="plain" style="width:150px;height:40px">Plain</div><input id="text" type="text"></body>', window.__ENGINE__.currentUrl);
  });
  const move = async id => page.evaluate(id => {
    const e=window.__ENGINE__, el=e.document.getElementById(id), b=el._primaryBox, rect=e.canvas.getBoundingClientRect(), dpr=e.dpr||1;
    const x=b.x+b.width/2-e.rootScroll.x,y=b.y+b.height/2-e.rootScroll.y;
    e.canvas.dispatchEvent(new MouseEvent('mousemove',{clientX:rect.left+x*rect.width*dpr/e.canvas.width,clientY:rect.top+y*rect.height*dpr/e.canvas.height,bubbles:true}));
    return getComputedStyle(e.canvas).cursor;
  },id);
  assert.equal(await move('link'),'pointer');
  assert.equal(await move('button'),'pointer');
  assert.equal(await move('custom'),'grab');
  await move('hover');
  await page.waitForFunction(()=>getComputedStyle(window.__ENGINE__.canvas).cursor==='crosshair',null,{timeout:10000});
  assert.equal(await move('text'),'text');
  assert.equal(await move('plain'),'auto');
  await page.evaluate(()=>window.__ENGINE__.canvas.dispatchEvent(new MouseEvent('mouseleave')));
  assert.equal(await page.evaluate(()=>getComputedStyle(window.__ENGINE__.canvas).cursor),'auto');
  console.log('CURSOR_SMOKE_OK');

  // Reproduce Martín's exact mobile viewport failure through real canvas events.
  await page.goto(base+'?doc=/webrender-engine/target/index.html%3Fstatic%3D1&vw=390&vh=844',{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
  const click = async selector => page.evaluate(selector=>{
    const e=window.__ENGINE__, el=e.document.querySelector(selector), b=el._primaryBox, rect=e.canvas.getBoundingClientRect(), dpr=e.dpr||1;
    if(!b)throw Error('Missing layout box: '+selector);
    const x=b.x+b.width/2-e.rootScroll.x,y=b.y+Math.min(b.height/2,20)-e.rootScroll.y;
    for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX:rect.left+x*rect.width*dpr/e.canvas.width,clientY:rect.top+y*rect.height*dpr/e.canvas.height,button:0,buttons,bubbles:true}));
  },selector);
  await click('#navBurger');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('mainNav')._computedStyle?.get('display')==='block' && !!window.__ENGINE__.document.getElementById('dropdownTrigger')._primaryBox,null,{timeout:10000});
  await click('#dropdownTrigger');
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('dropdownPanel')._computedStyle?.get('display')==='block',null,{timeout:10000});
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mainNav').classList.contains('mobile-open')),true);
  await click('.dropdown-item');
  assert.equal(await page.evaluate(()=>window.__ENGINE__.document.getElementById('mainNav').classList.contains('mobile-open')),false);
  console.log('MOBILE_SOLUTIONS_SMOKE_OK');
  console.log('PAGES_PREVIEW_SMOKE_OK');
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
