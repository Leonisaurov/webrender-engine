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
  await page.goto(base+'?doc=/webrender-engine/target/lua-grimorio.html',{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.document?.getElementById('rune')?.getAttribute('data-ready')==='yes',null,{timeout:30000});
  const state=await page.evaluate(()=>{
    const e=window.__ENGINE__, button=e.document.getElementById('summon'), box=button._primaryBox, rect=e.canvas.getBoundingClientRect(), dpr=window.devicePixelRatio||1;
    const clientX=rect.left+(box.x+box.width/2)*rect.width*dpr/e.canvas.width,clientY=rect.top+(box.y+box.height/2)*rect.height*dpr/e.canvas.height;
    for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{clientX,clientY,button:0,buttons,bubbles:true}));
    return {text:e.document.getElementById('rune').textContent,count:e.document.getElementById('count').textContent,lua:!!e.luaRuntime,js:!!e.scriptRuntime,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts)};
  });
  console.log(JSON.stringify(state));
  assert.equal(state.text,'Luz de la luna');assert.equal(state.count,'Invocaciones: 1');assert.equal(state.lua,true);assert.equal(state.js,false);assert.deepEqual(state.errors,[]);
  console.log('PAGES_PREVIEW_SMOKE_OK');
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
