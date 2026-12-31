import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-native-nebula-data-'));await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18395','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser,page;
try{
 const base='http://127.0.0.1:18395/webrender-engine/';for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();page=await browser.newPage({viewport:{width:1280,height:900}});await page.send('Emulation.setTimezoneOverride',{timezoneId:'America/Mexico_City'});
 const wait=(fn,arg,t=15000)=>page.waitForFunction(fn,arg??null,{timeout:t});await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});await wait(()=>window.__ENGINE__?.ready&&document.getElementById('play-state').textContent.startsWith('Listo'));
 const email=/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;const group=/\B(?=(\d{3})+(?!\d))/g;
 const texts=['a@b.cc','a@b.😀','a@b..c','a@.cc','a@b.c.','a@b.c','@@b.cc','a@b.cc\n','\ufeffa@b.cc','a@b.cc\ufeff','a\u0085@b.cc','a\u200b@b.cc','a@b.cc\u2029','a@b.cc\u2028','123456','abc123','é123','_123','x123456x','1234.5678','😀123456','١٢٣456','123456_','ab12345\n','\ufeff123456','\u0000123456'];
 for(const ws of ['\t','\n','\v','\f','\r',' ','\u00a0','\u1680','\u2000','\u2001','\u2002','\u2003','\u2004','\u2005','\u2006','\u2007','\u2008','\u2009','\u200a','\u2028','\u2029','\u202f','\u205f','\u3000','\ufeff'])texts.push(ws+'a@b.cc','a@b.cc'+ws,'a@b'+ws+'.cc');
 const lua=s=>'"'+Array.from(Buffer.from(s,'utf8'),b=>'\\'+String(b).padStart(3,'0')).join('')+'"';
 const checks=texts.map(s=>`assert(window:regexTest("nebula-email-v1",${lua(s)})==${email.test(s)})\nassert(window:regexReplace("nebula-group-thousands-v1",${lua(s)},".")==${lua(s.replace(group,'.'))})`).join('\n');
 const script=`${checks}\nassert(window:regexReplace("nebula-group-thousands-v1",string.rep("1",4096),"."):len()==5461)\nassert(not pcall(function()window:regexTest("anything", "a@b.cc")end))\nassert(not pcall(function()window:regexTest("nebula-group-thousands-v1", "123")end))\nassert(not pcall(function()window:regexReplace("nebula-group-thousands-v1", "1234", "$&")end))\nassert(not pcall(function()window:regexReplace("nebula-email-v1", "a@b.cc", ".")end))\nassert(not pcall(function()window:regexTest("nebula-email-v1", 1)end))\nassert(not pcall(function()window:regexTest("nebula-email-v1", string.rep("x",4097))end))\nassert(not pcall(function()window:regexTest("nebula-email-v1", string.char(255))end))\nassert(not pcall(function()window:regexTest("nebula-email-v1", string.rep(utf8.char(0x1F600),2049))end))\nlocal now=window:localTime();local value=now.hours*3600+now.minutes*60+now.seconds\nassert(now.hours>=0 and now.hours<24 and now.minutes>=0 and now.minutes<60 and now.seconds>=0 and now.seconds<60)\nassert(not pcall(function()now.hours=0 end))\nlocal root=document:getElementById("done");root:setAttribute("data-time",tostring(value));root:setAttribute("data-ready","yes");\nsetTimeout(function() assert(value==now.hours*3600+now.minutes*60+now.seconds);local later=window:localTime();root:setAttribute("data-later",tostring(later.hours*3600+later.minutes*60+later.seconds));end,1100)`;
 const localSeconds=()=>{const d=new Date();return d.getHours()*3600+d.getMinutes()*60+d.getSeconds();};
 const before=await page.evaluate(localSeconds);await page.evaluate(script=>window.__auroraRunPlayground('<p id="done">data profile</p><script type="text/lua">'+script+'</script>','lua'),script);
 await wait(()=>window.__ENGINE__?.document?.getElementById('done')?.getAttribute('data-ready')==='yes');const after=await page.evaluate(localSeconds);
 const snap=await page.evaluate(()=>{const e=window.__ENGINE__,n=e.document.getElementById('done');return {value:Number(n.getAttribute('data-time')),lua:!!e.luaRuntime,js:!!e.scriptRuntime,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))};});
 const elapsed=(a,b)=>(b-a+86400)%86400;assert.ok(elapsed(before,snap.value)<=elapsed(before,after)+1,JSON.stringify({before,after,snap}));assert.deepEqual({lua:snap.lua,js:snap.js,errors:snap.errors},{lua:true,js:false,errors:[]});
 await wait(()=>window.__ENGINE__?.document?.getElementById('done')?.hasAttribute('data-later'));const later=await page.evaluate(()=>Number(window.__ENGINE__.document.getElementById('done').getAttribute('data-later')));assert.ok(elapsed(snap.value,later)>=1&&elapsed(snap.value,later)<8);
 // Compare actual QuickJS guest Date under the same browser-local timezone.
 const beforeJS=await page.evaluate(localSeconds);const guest=await page.evaluate(async()=>{const rt=await window.__ENGINE__.ensureScriptRuntime(true);return Number(rt.evalScript('var d=new Date();d.getHours()*3600+d.getMinutes()*60+d.getSeconds()'));});const afterJS=await page.evaluate(localSeconds);
 assert.ok(elapsed(beforeJS,guest)<=elapsed(beforeJS,afterJS)+1,JSON.stringify({beforeJS,afterJS,guest}));
 console.log('NATIVE_LUA_NEBULA_DATA_V8_REGEX_AND_LOCAL_TIME_OK',JSON.stringify({cases:texts.length,timezone:'America/Mexico_City',snap:snap.value,later,guest,strictBounds:true,immutableSnapshot:true,errors:[]}));
}catch(e){if(page)try{console.error('NATIVE_LUA_NEBULA_DATA_FAILURE',JSON.stringify(await page.evaluate(()=>({mode:window.__ENGINE__?.pageScripting,ready:window.__ENGINE__?.document?.getElementById('done')?.getAttribute('data-ready'),console:window.__ENGINE__?.consoleEntries?.slice(-20).map(x=>({level:x.level,parts:x.parts.map(String)}))}))));}catch{}throw e;
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
