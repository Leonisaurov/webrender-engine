import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';

// Test the actual generated Pages entries and native comparison iframe, not
// a mock control. The comparison is local and needs no external site traffic.
const root=await mkdtemp(join(tmpdir(),'aurora-scheme-pages-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const base='http://127.0.0.1:18475/webrender-engine/';
const server=spawn('python3',['-m','http.server','18475','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
const out='artifacts/guest-color-scheme-pages';
await mkdir(out,{recursive:true});
try{
 for(let i=0;i<100;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();
 const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:1});
 await page.goto(base+'?doc='+encodeURIComponent('/webrender-engine/target-sites/search-compatibility.html'),{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true,null,{timeout:30000});
 const choose=async value=>page.evaluate(value=>{const select=document.getElementById('guest-color-scheme');select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));},value);
 const state=()=>page.evaluate(()=>{const frame=document.getElementById('reference-frame'),selector=document.getElementById('guest-color-scheme');let refDark=null;try{refDark=frame?.contentWindow?.matchMedia('(prefers-color-scheme:dark)').matches??null}catch{}return{choice:selector.value,host:matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light',guest:window.__ENGINE__.mediaFeatures.colorScheme,frame:frame?.style.colorScheme??null,refDark}});
 const initial=await state();assert.equal(initial.choice,'auto');assert.equal(initial.guest,initial.host);assert.equal(initial.frame,initial.host);
 await page.evaluate(()=>document.querySelector('[data-compare-mode="side"]').click());
 await page.waitForFunction(()=>{const frame=document.getElementById('reference-frame');return !frame.hidden&&frame.contentDocument?.readyState==='complete'&&!!frame.contentDocument?.getElementById('search-title')},null,{timeout:30000});
 await choose('dark');await page.waitForFunction(()=>document.getElementById('reference-frame').contentWindow.matchMedia('(prefers-color-scheme:dark)').matches,null,{timeout:10000});
 const dark=await state();assert.equal(dark.choice,'dark');assert.equal(dark.guest,'dark');assert.equal(dark.frame,'dark');assert.equal(dark.refDark,true);
 await page.screenshot({path:out+'/comparison-dark.png'});
 await choose('light');await page.waitForFunction(()=>!document.getElementById('reference-frame').contentWindow.matchMedia('(prefers-color-scheme:dark)').matches,null,{timeout:10000});
 const light=await state();assert.equal(light.guest,'light');assert.equal(light.frame,'light');assert.equal(light.refDark,false);
 await page.screenshot({path:out+'/comparison-light.png'});
 await choose('dark');
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>window.__ENGINE__?.ready===true&&document.getElementById('guest-color-scheme')?.value==='dark',null,{timeout:30000});
 const playground=await state();assert.equal(playground.guest,'dark');assert.equal(playground.frame,null);
 await choose('auto');const reset=await state();assert.equal(reset.guest,reset.host);assert.equal(await page.evaluate(()=>localStorage.getItem('aurora-guest-color-scheme')),null);
 await page.screenshot({path:out+'/playground-auto.png'});
 const evidence={initial,dark,light,playground,reset};await writeFile(out+'/report.json',JSON.stringify(evidence,null,2)+'\n');console.log('GUEST_SCHEME_PAGES_UI',JSON.stringify(evidence));
}finally{if(browser)await browser.close();server.kill();await rm(root,{recursive:true,force:true});}
