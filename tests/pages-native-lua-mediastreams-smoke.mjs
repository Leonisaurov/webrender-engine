import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-native-media-streams-'));await symlink(resolve('dist'),join(root,'webrender-engine'));const server=spawn('python3',['-m','http.server','18420','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const evidence='artifacts/native-mediastreams';await mkdir(evidence,{recursive:true});let browser,page;
try{
 const base='http://127.0.0.1:18420/webrender-engine/';for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 const fixtureSource=await readFile('dist/target/media-test/mse-fixture.js','utf8'),fixture=JSON.parse(fixtureSource.match(/^var streamFixture=(.*);\s*$/s)[1]);const segments=fixture.segments.map(s=>Buffer.from(s,'base64'));assert.ok(segments.length>=4&&segments[0].subarray(4,8).toString()==='ftyp'&&segments[1].subarray(4,8).toString()==='moof');assert.ok(segments.some(b=>b.includes(0)&&b.some(x=>x>=128)));
 const bytes=buf=>'"'+Array.from(buf,b=>'\\x'+b.toString(16).padStart(2,'0')).join('')+'"';
 browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg=null,timeout=20000)=>page.waitForFunction(fn,arg,{timeout});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded'});await wait(()=>window.__ENGINE__?.ready&&typeof window.__auroraRunPlayground==='function');
 const code=`local v = document:getElementById('v');local result=document:getElementById('result');local codec=${JSON.stringify(fixture.codec)};
 assert(window:isMediaSourceTypeSupported(codec));assert(not window:isMediaSourceTypeSupported('invalid/codec'));source=window:createMediaSource();local segments={${segments.map(bytes).join(',')}};local updates,index,events,opened=0,0,{},0
 local function mark(event) table.insert(events,event);result:setAttribute('data-events',table.concat(events,','));end
 function appendNext() if not sb or sb.updating or index>=#segments then return false end;index=index+1;sb:appendBufferBytes(segments[index]);result:setAttribute('data-index',tostring(index));return true end
 local function onopen(ev) assert(ev.type=='sourceopen' and ev.target==source);opened=opened+1;result:setAttribute('data-opened',tostring(opened));mark('sourceopen');sb=source:addSourceBuffer(codec);assert(source.sourceBuffers==source.sourceBuffers and source.sourceBuffers.length==1 and source.sourceBuffers:item(0)==sb and source.sourceBuffers:item(1)==nil)
 assert(not pcall(function() sb:appendBufferBytes({1,2,3}) end));assert(not pcall(function() sb:addEventListener('click',function()end) end));
 for _,event in ipairs({'updatestart','update','updateend','error','abort'}) do local name=event;sb:addEventListener(name,function(e) assert(e.target==sb and e.type==name);mark(name);if name=='updateend' then updates=updates+1;result:setAttribute('data-updates',tostring(updates));if index==1 then appendNext() end end end)end
 appendNext()
 end
 source:addEventListener('sourceopen',onopen,{once=true});source:addEventListener('sourceopen',onopen,{once=true});source:addEventListener('sourceended',function(e) assert(e.target==source);mark('sourceended') end);source:addEventListener('sourceclose',function()mark('sourceclose')end);token=source:createObjectURL();assert(token:match('^blob:aurora%-media/'));v:setAttribute('src',token);result:setAttribute('data-ready','yes')`;
 const html='<!doctype html><style>body{margin:24px}video{display:block;width:320px;height:180px}</style><video id="v" controls muted></video><p id="result">Native Lua MediaSource</p><script type="text/lua">'+code+'</script>';
 await page.evaluate(html=>window.__auroraRunPlayground(html,'lua'),html);await wait(()=>window.__ENGINE__.document.getElementById('result')?.getAttribute('data-ready')==='yes');
 await wait(()=>{const e=window.__ENGINE__,r=e.document.getElementById('result'),v=e.document.getElementById('v');return r.getAttribute('data-updates')==='2'&&v._mediaSession?.media.readyState>=2},null,30000);
 const stat=()=>page.evaluate(()=>{const e=window.__ENGINE__,r=e.document.getElementById('result'),m=e.document.getElementById('v')._mediaSession;return{opened:r.getAttribute('data-opened'),updates:Number(r.getAttribute('data-updates')),index:Number(r.getAttribute('data-index')),events:r.getAttribute('data-events').split(','),time:m.media.currentTime,paused:m.media.paused,src:m.currentSrc,stats:e.media.streams.stats,lua:!!e.luaRuntime,js:!!e.scriptRuntime,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
 const initial=await stat();assert.equal(initial.opened,'1');assert.equal(initial.index,2);assert.equal(initial.stats.appendedBytes,segments[0].length+segments[1].length);assert.deepEqual(initial.errors,[]);assert.equal(initial.lua,true);assert.equal(initial.js,false);assert.ok(initial.src.startsWith('blob:aurora-media/'));
 const lua=source=>page.evaluate(source=>window.__ENGINE__.luaRuntime.execute(source,'media-contract.lua'),source);
 await lua("assert(sb.buffered.length==1 and sb.buffered:start(0)<0.2 and sb.buffered['end'](sb.buffered,0)>0.8);assert(not pcall(function() sb.buffered:start(3) end))");
 // Actual video control in the other native guest; shared registry and renderer
 // use the same decoded stream instead of synthesizing any playback markers.
 const js=async source=>page.evaluate(async source=>{const e=window.__ENGINE__,r=await e.ensureScriptRuntime(true);return r.evalScript(source)},source);
 await js('var v=document.getElementById("v");void v.play()');await wait(()=>{const m=window.__ENGINE__.document.getElementById('v')._mediaSession.media;return !m.paused&&m.currentTime>0.15},null,15000);
 const rgba=()=>page.evaluate(()=>{const e=window.__ENGINE__,b=e.document.getElementById('v')._primaryBox,c=e.canvas;return Array.from(c.getContext('2d').getImageData(Math.round((b.contentX+40)*e.dpr),Math.round((b.contentY+40)*e.dpr),1,1).data)});
 const red=await rgba();assert.ok(red[0]>180&&red[1]<70&&red[2]<70,JSON.stringify(red));
 for(let i=2;i<segments.length;i++){await lua('assert(appendNext())');await wait(i=>Number(window.__ENGINE__.document.getElementById('result').getAttribute('data-updates'))===i,i+1)}
 await lua("assert(sb.buffered.length==1 and sb.buffered['end'](sb.buffered,0)>2.8);source:endOfStream()");await wait(()=>window.__ENGINE__.document.getElementById('result').getAttribute('data-events').includes('sourceended'));
 await js('v.pause();v.currentTime=1.25');await wait(()=>{const m=window.__ENGINE__.document.getElementById('v')._mediaSession.media;return !m.seeking&&Math.abs(m.currentTime-1.25)<0.03});await new Promise(r=>setTimeout(r,150));const green=await rgba();assert.ok(green[1]>180&&green[0]<70&&green[2]<70,JSON.stringify(green));
 await js('v.pause();v.currentTime=2.25');await wait(()=>{const m=window.__ENGINE__.document.getElementById('v')._mediaSession.media;return !m.seeking&&Math.abs(m.currentTime-2.25)<0.03});await new Promise(r=>setTimeout(r,150));const blue=await rgba();assert.ok(blue[2]>180&&blue[0]<70&&blue[1]<70,JSON.stringify(blue));await page.screenshot({path:evidence+'/native-lua-blue-frame.png'});
 await lua("assert(source.readyState=='ended' and math.abs(source.duration-3)<.2);window:revokeMediaSourceURL(token)");const final=await stat();assert.equal(final.stats.appendedBytes,segments.reduce((n,b)=>n+b.length,0));assert.equal(final.stats.urls,0);assert.equal(final.stats.sources,1);assert.equal(final.stats.buffers,1);assert.deepEqual(final.errors,[]);
 const teardown=await page.evaluate(async()=>{const e=window.__ENGINE__,lua=e.luaRuntime,native=e.document.getElementById('v')._mediaSession.media;await e.loadDocument('<p>next document</p>',location.href);return{disposed:lua.disposed,sessions:e.media.size,stats:e.media.streams.stats,src:native.src,paused:native.paused}});
 assert.deepEqual(teardown,{disposed:true,sessions:0,stats:{sources:0,buffers:0,urls:0,appendedBytes:0},src:'',paused:true});
 console.log('NATIVE_LUA_MEDIA_SOURCE_EXACT_BINARY_APPEND_REAL_DECODE_EVENT_TEARDOWN_OK',JSON.stringify({bytes:final.stats.appendedBytes,segments:segments.length,red,green,blue,updates:final.updates,events:final.events,teardown}));
}catch(e){console.error('NATIVE_MEDIA_STREAM_FAILURE',page?await page.evaluate(()=>({logs:window.__ENGINE__?.consoleEntries?.slice(-12),stats:window.__ENGINE__?.media?.streams?.stats,attrs:window.__ENGINE__?.document.getElementById('result')?.attributes})).catch(()=>null):null);throw e}
finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true})}
