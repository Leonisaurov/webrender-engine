import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pw from './cdp.mjs';
import { smokeSunnyCluck } from './pages-sunny-cluck-smoke.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-sunny-polish-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const port=18397;
const server=spawn('python3',['-m','http.server',String(port),'--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
try {
  const address='http://127.0.0.1:'+port+'/webrender-engine/playground.html';
  for(let i=0;i<60;i++){try{if((await fetch(address)).ok)break;}catch{} await new Promise(r=>setTimeout(r,100));}
  browser=await pw.chromium.launch();
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  await page.goto(address,{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
  await smokeSunnyCluck(page);
  await page.waitForFunction(()=>window.__ENGINE__.document.getElementById('status-line')?.textContent.includes('Jump, then tap again'),null,{timeout:3000});
  const checkpoint=await page.evaluate(()=>{
    const e=window.__ENGINE__;e.flushLayout();
    const n=e.document.getElementById('checkpoint');
    return {active:n.getAttribute('data-active'),width:n._primaryBox?.width,height:n._primaryBox?.height,style:n.getAttribute('style')};
  });
  assert.equal(checkpoint.active,'false');
  assert.ok(checkpoint.width>0&&checkpoint.height>0&&checkpoint.style.includes('left:215px'));
  console.log('SUNNY_CLUCK_POLISH_PAGES_OK real Aurora preview renders checkpoint and live controls');
}finally{
  await browser?.close();server.kill();await rm(root,{recursive:true,force:true});
}
