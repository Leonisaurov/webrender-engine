import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-native-lua-texttracks-'));await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18416','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const evidence='artifacts/native-texttracks';await mkdir(evidence,{recursive:true});let browser,page;
try{
 const base='http://127.0.0.1:18416/webrender-engine/';for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg=null,timeout=20000)=>page.waitForFunction(fn,arg,{timeout});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded'});await wait(()=>window.__ENGINE__?.ready&&document.getElementById('play-state')?.textContent.startsWith('Listo'));
 const html='<video id="v" controls muted preload="auto" src="/webrender-engine/target/media-test/clip.webm"><track id="captions" kind="captions" label="English" srclang="en" src="/webrender-engine/target/media-test/captions.vtt" default></video><p id="result"></p>';
 const lua=`local v=document:getElementById('v')
 list=v.textTracks;assert(list==v.textTracks and list.length==1 and list:item(1)==nil)
 t=list:item(0);assert(t==list:item(0) and t.kind=='captions' and t.id=='captions' and t.label=='English' and t.language=='en' and t.mode=='showing')
 local result=document:getElementById('result');local recorded={};local once=0
 local function onCue(event) assert(event.target==t and event.type=='cuechange');local active=t.activeCues;local cue=active and active:item(0);if cue then assert(cue==t.activeCues:item(0));table.insert(recorded,cue.id) else table.insert(recorded,'') end;result:setAttribute('data-seen',table.concat(recorded,',')) end
 t:addEventListener('cuechange',onCue);t:addEventListener('cuechange',onCue)
 t:addEventListener('cuechange',function() once=once+1;result:setAttribute('data-once',tostring(once)) end,{once=true})
 assert(not pcall(function() t:addEventListener('click',function() end) end))
 function removeCueListener() t:removeEventListener('cuechange',onCue) end
 result:setAttribute('data-ready','yes')`;
 await page.evaluate(({html,lua})=>{for(const [k,value]of Object.entries({html,css:'body{margin:24px}video{display:block;width:320px;height:180px}',lua})){const field=document.getElementById('play-'+k);field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));}document.getElementById('play-run').click()},{html,lua});
 await wait(()=>window.__ENGINE__?.document.getElementById('result')?.getAttribute('data-ready')==='yes');await wait(()=>window.__ENGINE__.document.getElementById('result').getAttribute('data-seen')==='red');
 const query=()=>page.evaluate(()=>{const e=window.__ENGINE__,r=e.document.getElementById('result');return {seen:r.getAttribute('data-seen'),once:r.getAttribute('data-once'),errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' ')),size:e.media.tracks.size,lua:!!e.luaRuntime,js:!!e.scriptRuntime}});
 assert.deepEqual(await query(),{seen:'red',once:'1',errors:[],size:1,lua:true,js:false});
 const data=()=>page.evaluate(async()=>{const e=window.__ENGINE__,rt=await e.ensureScriptRuntime(true);return rt.evalScript('var v=document.getElementById("v"),track=v.textTracks[0],jsSeen=[];track.addEventListener("cuechange",()=>jsSeen.push(track.activeCues[0]?.id||""));JSON.stringify({id:track.activeCues[0].id,length:track.cues.length})')});
 assert.deepEqual(JSON.parse(await data()),{id:'red',length:3});
 const js=code=>page.evaluate(code=>window.__ENGINE__.scriptRuntime.evalScript(code),code);
 const seek=async(time,id)=>{await js('v.currentTime='+time);await wait(id=>window.__ENGINE__.scriptRuntime.evalScript('track.activeCues[0]?.id||""')===id,id)};
 await seek(1.25,'second');await wait(()=>window.__ENGINE__.document.getElementById('result').getAttribute('data-seen')==='red,second');
 await seek(2.25,'blue');await wait(()=>window.__ENGINE__.document.getElementById('result').getAttribute('data-seen')==='red,second,blue');
 assert.equal(await js('JSON.stringify(jsSeen)'),JSON.stringify(['second','blue']));assert.equal((await query()).once,'1');
 await page.evaluate(()=>window.__ENGINE__.luaRuntime.execute('assert(t.activeCues:item(0).id=="blue" and t.cues.length==3 and t.cues:item(0).startTime==0 and t.cues:item(2).text=="BLUE caption");removeCueListener()','track-contract.lua'));
 await seek(0.25,'red');await new Promise(r=>setTimeout(r,200));assert.equal((await query()).seen,'red,second,blue');assert.equal(await js('JSON.stringify(jsSeen)'),JSON.stringify(['second','blue','red']));
 await page.screenshot({path:evidence+'/native-shared-captions.png'});
 const replacement=await page.evaluate(async()=>{const e=window.__ENGINE__,lua=e.luaRuntime;await e.loadDocument('<p>next document</p>',location.href);return{disposed:lua.disposed,size:e.media.tracks.size}});assert.deepEqual(replacement,{disposed:true,size:0});
 console.log('NATIVE_LUA_TEXTTRACKS_SHARED_REAL_CUECHANGE_REMOVAL_IDENTITY_TEARDOWN_OK');
}catch(e){console.error('TEXTTRACK_FAILURE',page?await page.evaluate(()=>({status:document.getElementById('play-state')?.textContent,errors:window.__ENGINE__?.consoleEntries.slice(-20),result:window.__ENGINE__?.document.getElementById('result')?.attributes})).catch(()=>null):null);throw e}
finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true})}
