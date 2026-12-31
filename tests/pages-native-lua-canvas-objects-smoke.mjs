import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-native-lua-canvas-objects-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18394','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser,page;
try{
 const base='http://127.0.0.1:18394/webrender-engine/';for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg,t=15000)=>page.waitForFunction(fn,arg??null,{timeout:t});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});await wait(()=>window.__ENGINE__?.ready&&document.getElementById('play-state').textContent.startsWith('Listo'));
 const script=`
local c=document:getElementById("scene")
local g=c:getContext("2d"); assert(g==c:getContext("2d") and g.canvas==c)
assert(c:getContext("webgl")==nil)
local tile=document:createElement("canvas");tile.width=32;tile.height=32;local t=tile:getContext("2d")
t.fillStyle="#f5c45a";t:fillRect(0,0,32,32);t.fillStyle="#1d3248";t:fillRect(0,0,16,16);t:fillRect(16,16,16,16)
local grad=g:createLinearGradient(0,0,400,240);grad:addColorStop(0,"#19375b");grad:addColorStop(1,"#4387a3")
g.fillStyle=grad; assert(g.fillStyle==grad);g:fillRect(0,0,400,240)
local radial=g:createRadialGradient(50,50,0,50,50,20);radial:addColorStop(0,"#ffffff");radial:addColorStop(1,"#000000")
g:save();g.fillStyle=radial;g:restore();assert(g.fillStyle==grad)
local foreign=t:createLinearGradient(0,0,10,10);foreign:addColorStop(0,"red");assert(not pcall(function() g.fillStyle=foreign end));assert(g.fillStyle==grad)
assert(not pcall(function() grad:addColorStop(2,"red") end));assert(not pcall(function() g.fillStyle={} end))
local blank=document:createElement("canvas");assert(not pcall(function() g:drawImage(blank,0,0) end));assert(not pcall(function() g:drawImage(document,0,0) end))
g.imageSmoothingEnabled=false;g:drawImage(tile,150,48,124,124)
local function color(x,y,r,gg,b,a) local data=g:getImageData(x,y,1,1).data;assert(data.length==4 and data:get(0)==r and data:get(1)==gg and data:get(2)==b and data:get(3)==a);assert(data:get(-1)==nil and data:get(4)==nil);return data end
color(155,53,29,50,72,255);color(260,53,245,196,90,255)
g.fillStyle="#e95d70";g:fillRect(340,20,36,36);color(350,30,233,93,112,255)
local p=g:createImageData(2,2);assert(p.width==2 and p.height==2 and p.data==p.data and p.data.length==16);assert(p.data:get(0)==0)
p.data:set({0,255,0,255,0,255,0,255,0,255,0,255,0,255,0,255})
assert(p.data:get(1)==255 and p.data:toArray()[2]==255)
p.data:setAt(0,2.5);assert(p.data:get(0)==2);p.data:setAt(0,-3);assert(p.data:get(0)==0);p.data:setAt(1,300);assert(p.data:get(1)==255)
assert(not pcall(function() p.data:setAt(16,1) end));assert(not pcall(function() p.data:set({1,"no"}) end));assert(not pcall(function() p.data:set({1,2},15) end));assert(p.data:get(15)==255)
g:putImageData(p,330,10);color(330,10,0,255,0,255);color(331,11,0,255,0,255)
assert(not pcall(function() g:putImageData({},0,0) end));assert(not pcall(function() g:putImageData(grad,0,0) end));assert(not pcall(function() g:getImageData(0,0,200,200) end));assert(not pcall(function() g:createImageData(200,200) end))
local m=g:getTransform();assert(m.a==1 and m.b==0 and m.c==0 and m.d==1 and m.e==0 and m.f==0 and m.is2D);assert(not pcall(function() m.a=9 end));g:save();g:translate(12,7);g:scale(2,3);local next=g:getTransform();assert(next.a==2 and next.d==3 and next.e==12 and next.f==7 and m.a==1);g:restore()
assert(c:toDataURL():sub(1,22)=="data:image/png;base64,");assert(not pcall(function() c:toDataURL("image/jpeg") end))
-- Per-object, transfer and cumulative document byte budgets are distinct.
local big=g:createImageData(128,128);assert(big.data.length==65536);assert(not pcall(function() big.data:toArray() end));assert(#big.data:toArray(0,4096)==4096)
local too={};for i=1,4097 do too[i]=0 end;assert(not pcall(function() big.data:set(too) end));local count=0
for i=1,40 do local ok=pcall(function() g:createImageData(128,128) end);if ok then count=count+1 end end;assert(count==30,"allocation budget "..count)
local state=document:getElementById("done");state:setAttribute("data-ready","yes");local frames=0;local last=-1
local cancelled=requestAnimationFrame(function() state:setAttribute("data-cancelled","bad") end);cancelAnimationFrame(cancelled)
local function animate(time) assert(type(time)=="number" and time>=last);last=time;g:clearRect(286,65,100,105);g.fillStyle="#a8d8e8";g:beginPath();g:arc(310+frames*12,110,16,0,math.pi*2);g:fill();frames=frames+1;state:setAttribute("data-frames",tostring(frames));if frames<5 then requestAnimationFrame(animate) end end
requestAnimationFrame(animate)
`;
 const html='<canvas id="scene" width="400" height="240"></canvas><p id="done">canvas objects</p>',css='body{margin:0;padding:4px}canvas{display:block;width:400px;height:240px}';
 await page.evaluate(({html,css,script})=>{for(const [id,value]of Object.entries({html,css,lua:script})){const el=document.getElementById('play-'+id);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));}document.getElementById('play-run').click();},{html,css,script});
 await wait(()=>window.__ENGINE__?.document?.getElementById('done')?.getAttribute('data-ready')==='yes');await wait(()=>window.__ENGINE__.document.getElementById('done').getAttribute('data-frames')==='5');
 const actual=await page.evaluate(()=>{const e=window.__ENGINE__,s=e.document.getElementById('done'),b=e.document.getElementById('scene')._primaryBox;e.flushLayout();e.paint();const px=(x,y)=>Array.from(e.ctx2d.getImageData(Math.round((b.contentX+x)*e.dpr),Math.round((b.contentY+y)*e.dpr),1,1).data);return{lua:!!e.luaRuntime,js:!!e.scriptRuntime,cancel:s.getAttribute('data-cancelled'),pixels:[[155,53],[260,53],[350,30],[330,10],[358,110]].map(([x,y])=>px(x,y)),errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))};});
 assert.deepEqual(actual,{lua:true,js:false,cancel:null,pixels:[[29,50,72,255],[245,196,90,255],[233,93,112,255],[0,255,0,255],[168,216,232,255]],errors:[]});
 console.log('NATIVE_LUA_CANVAS_OBJECTS_PIXEL_IDENTITY_BOUNDS_RAF_OK',JSON.stringify(actual));
 const shared=await page.evaluate(async()=>{const e=window.__ENGINE__,runtime=await e.ensureScriptRuntime(true);return JSON.parse(runtime.evalScript('var c=document.getElementById("scene"),g=c.getContext("2d");JSON.stringify({pixel:Array.from(g.getImageData(330,10,1,1).data),png:c.toDataURL().startsWith("data:image/png"),identity:g===c.getContext("2d")})'));});assert.deepEqual(shared,{pixel:[0,255,0,255],png:true,identity:true});
 const replacement=await page.evaluate(async()=>{const e=window.__ENGINE__,lua=e.luaRuntime,js=e.scriptRuntime;lua.execute('requestAnimationFrame(function() error("BAD_STALE_RAF") end)','stale-raf.lua');await e.loadDocument('<p id="new">new</p>',location.href);return {disposed:lua.disposed,registry:js.graphicsStats};});assert.deepEqual(replacement,{disposed:true,registry:{contexts:0,pixels:0}});await new Promise(r=>setTimeout(r,100));assert.doesNotMatch(await page.evaluate(()=>window.__ENGINE__.consoleEntries.flatMap(e=>e.parts).join(' ')),/BAD_STALE_RAF/);
 console.log('NATIVE_LUA_CANVAS_OBJECTS_SHARED_REGISTRY_TEARDOWN_OK',JSON.stringify({shared,replacement}));
}catch(e){if(page)try{console.error('NATIVE_LUA_CANVAS_OBJECTS_FAILURE',JSON.stringify(await page.evaluate(()=>({mode:window.__ENGINE__?.pageScripting,ready:window.__ENGINE__?.document?.getElementById('done')?.getAttribute('data-ready'),frames:window.__ENGINE__?.document?.getElementById('done')?.getAttribute('data-frames'),errors:window.__ENGINE__?.consoleEntries?.slice(-20).map(x=>({level:x.level,parts:x.parts.map(String)}))}))));}catch{}throw e;
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
