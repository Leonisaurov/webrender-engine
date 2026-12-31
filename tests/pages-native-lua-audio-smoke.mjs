import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-native-audio-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18426','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const evidence='artifacts/native-lua-audio';await mkdir(evidence,{recursive:true});
let browser,page;
try{
  const base='http://127.0.0.1:18426/webrender-engine/';
  for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
  browser=await pw.chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
  page=await browser.newPage({viewport:{width:1280,height:900}});
  const wait=(fn,arg=null,timeout=30000)=>page.waitForFunction(fn,arg,{timeout});
  await page.goto(base+'playground.html',{waitUntil:'domcontentloaded'});
  await wait(()=>window.__ENGINE__?.ready&&typeof window.__auroraRunPlayground==='function');
  const luaCode=`
local r=document:getElementById('result')
local function mark(k,v) r:setAttribute('data-'..k,tostring(v)) end
assert(window:isWebAudioAvailable())
local c=window:createOfflineAudioContext(1,48000,48000)
assert(c.contextType=='OfflineAudioContext' and c.sampleRate==48000 and c.destination==c.destination)
local completed,ended,completionBuffer=0,0,nil
local onComplete=function(e) assert(e.target==c and e.type=='complete');completed=completed+1;completionBuffer=e.renderedBuffer end
c:addEventListener('complete',onComplete,{once=true});c:addEventListener('complete',onComplete,{once=true})
local o=c:createOscillator()
local g=c:createGain()
assert(o.context==c and o.frequency==o.frequency)
o.type='sine'; o.frequency.value=440; g.gain.value=0.25
assert(o:connect(g)==g); g:connect(c.destination)
local b=window:createAudioBuffer(1,8,48000)
assert(b.length==8 and b.numberOfChannels==1)
b:copyToChannelBytes(string.pack('<f',0.25)..string.pack('<f',-0.5),0,1)
local raw=b:getChannelBytes(0)
assert(#raw==32 and string.unpack('<f',raw,5)==0.25 and string.unpack('<f',raw,9)==-0.5)
local worked=window:analyzeAudioFloat32(string.pack('<ffff',-1,0,1,-1),0,4,'rms');assert(math.abs(worked-math.sqrt(.75))<1e-12)
assert(window:analyzeAudioFloat32(string.pack('<ffff',-1,0,1,-1),0,4,'crossings')==1)
assert(not pcall(function()window:analyzeAudioFloat32(raw,0,9,'rms')end))
local src=c:createBufferSource(); src.buffer=b; assert(src.buffer==b)
src.buffer=nil;assert(src.buffer==nil)
local playingSource=c:createBufferSource();playingSource.buffer=b;playingSource:connect(g)
playingSource:addEventListener('ended',function(e)assert(e.target==playingSource and e.type=='ended');ended=ended+1 end,{once=true});playingSource:start(0)
o:start(0);o:stop(1)
assert(not pcall(function() c:startRendering() end))
mark('admitted','yes')
local function rms(x,n) local sum=0; for i=1,n,19 do local v=string.unpack('<f',x,(i-1)*4+1); sum=sum+v*v end;return math.sqrt(sum/(math.floor((n-1)/19)+1)) end
task.spawn(function()
  local render=task.await(c:startRendering());assert(completed==1 and completionBuffer==render);assert(render.length==48000 and render.sampleRate==48000 and render.numberOfChannels==1)
  local v=rms(render:getChannelBytes(0),48000);assert(v>0.16 and v<0.19);mark('offline',v)
  local res=task.await(fetch('${base}target/media-test/tone.wav'));assert(res.ok)
  local wav=res.arrayBuffer();assert(wav:sub(1,4)=='RIFF')
  local decoded=task.await(c:decodeAudioData(wav));assert(decoded.length==144000 and decoded.sampleRate==48000)
  local w=rms(decoded:getChannelBytes(0),144000);assert(w>0.08 and w<0.10);mark('wav',w)
  local ok=pcall(function()task.await(c:decodeAudioData('RIFF\\0\\0\\0\\0WAVE'))end)
  assert(not ok)
  for i=1,20 do if ended==1 then break end;task.wait(20) end
  assert(ended==1);mark('events',completed..','..ended)
  local live=window:createAudioContext(48000)
  local osc=live:createOscillator();local gain=live:createGain();local analyser=live:createAnalyser()
  local changes=0;live:addEventListener('statechange',function(e)assert(e.target==live);changes=changes+1 end)
  osc.frequency.value=880;gain.gain.value=0.1;analyser.fftSize=2048;analyser.smoothingTimeConstant=0
  osc:connect(gain);gain:connect(analyser);analyser:connect(live.destination)
  osc:start();task.await(live:resume());assert(live.state=='running')
  local peak,amplitude,waveRms=0,0,0
  for i=1,30 do
    task.wait(20)
    local freq=analyser:getByteFrequencyBytes(analyser.frequencyBinCount)
    local wave=analyser:getFloatTimeDomainBytes(analyser.fftSize)
    assert(#freq==1024 and #wave==8192)
    for j=1,#freq do local f=string.byte(freq,j);if f>amplitude then amplitude=f;peak=j-1 end end
    waveRms=rms(wave,2048);if amplitude>30 and waveRms>0.04 then break end
  end
  assert(peak>=36 and peak<=40 and waveRms>0.04 and waveRms<0.09)
  mark('peak',peak*48000/2048);mark('live-rms',waveRms)
  osc:stop();task.await(live:suspend());assert(live.state=='suspended')
  task.await(live:close());assert(live.state=='closed');assert(changes>=1)
  mark('ready','yes')
end)`;
  await page.evaluate(html=>window.__auroraRunPlayground(html,'lua'),'<p id="result">Native Lua audio contracts</p><script type="text/lua">'+luaCode+'</script>');
  await wait(()=>{const e=window.__ENGINE__;return e.document.getElementById('result')?.getAttribute('data-ready')==='yes'||e.consoleEntries.some(x=>x.level==='error')});
  const result=await page.evaluate(()=>{const e=window.__ENGINE__,r=e.document.getElementById('result');return{offline:Number(r.getAttribute('data-offline')),wav:Number(r.getAttribute('data-wav')),events:r.getAttribute('data-events'),peak:Number(r.getAttribute('data-peak')),liveRms:Number(r.getAttribute('data-live-rms')),nativeLua:!!e.luaRuntime,guestJS:!!e.scriptRuntime,stats:e.media.audio.stats,decode:e.media.audio.decodeStats,requests:e.luaRuntime.hostRequests.size,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
  assert.equal(result.events,'1,1');assert.ok(result.peak>840&&result.peak<940);assert.equal(result.nativeLua,true);assert.equal(result.guestJS,false);assert.deepEqual(result.decode,{portableWav:1,platform:0});assert.equal(result.requests,0);assert.deepEqual(result.errors,[]);
  const teardown=await page.evaluate(async()=>{const e=window.__ENGINE__,lua=e.luaRuntime;await e.loadDocument('<p>new document</p>',location.href);return{disposed:lua.disposed,stats:e.media.audio.stats,requests:lua.hostRequests.size,decode:e.media.audio.decodeStats}});
  assert.equal(teardown.disposed,true);assert.equal(teardown.requests,0);assert.deepEqual(teardown.stats,{contexts:0,nodes:0,buffers:0,params:0,samples:0,reserved:0});assert.deepEqual(teardown.decode,{portableWav:0,platform:0});
  console.log('NATIVE_LUA_AUDIO_OFFLINE_LIVE_ANALYSER_EVENTS_PCM_IDENTITY_TEARDOWN_OK',JSON.stringify({result,teardown}));
}catch(error){console.error('NATIVE_LUA_AUDIO_FAILURE',JSON.stringify(page?await page.evaluate(()=>({logs:window.__ENGINE__?.consoleEntries?.slice(-20).map(x=>({level:x.level,parts:x.parts.map(String)})),stats:window.__ENGINE__?.media?.audio?.stats,attrs:['admitted','offline','wav','events','peak','live-rms','ready'].map(k=>[k,window.__ENGINE__?.document.getElementById('result')?.getAttribute('data-'+k)])})).catch(()=>null):null));throw error;}
finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true})}
