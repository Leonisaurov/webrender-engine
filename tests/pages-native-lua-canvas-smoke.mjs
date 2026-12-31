import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-native-lua-canvas-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18389','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
try{
 const base='http://127.0.0.1:18389/webrender-engine/';
 for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg)=>page.waitForFunction(fn,arg??null,{timeout:30000});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await wait(()=>window.__ENGINE__?.ready&&document.getElementById('play-state').textContent.startsWith('Listo'));
 const script=`
local c=document:getElementById("scene")
assert(c.width==96 and c.height==64)
local g=c:getContext("2d")
assert(c:getContext("webgl")==nil)
assert(g==c:getContext("2d") and g.canvas==c)
assert(not pcall(function() c.width=999999 end))
assert(c.width==96)
assert(not pcall(function() g:fillRect(1,2,3) end))
assert(not pcall(function() g.fillStyle=7 end))
-- drawImage itself is now supported; invalid receiver and arity remain rejected.
assert(not pcall(function() g:drawImage(document,0,0) end))
assert(not pcall(function() g:drawImage(c,0) end))
g.fillStyle="#ff0000"
g:fillRect(0,0,96,64)
g:save(); g:translate(12,12); g.fillStyle="#00ff00"
g:beginPath(); g:rect(0,0,12,12); g:fill(); g:restore()
assert(g.fillStyle=="#ff0000")
g:save(); g:translate(30,28); g:rotate(0); g:scale(1,1); g:beginPath()
g:arc(0,0,4,0,6.283185307179586,false); g.fillStyle="#ff00ff";g:fill();g:restore()
g:save();g.lineWidth=2;g.strokeStyle="#000000";g:strokeRect(70,30,14,14);g:restore()
g.imageSmoothingEnabled=false;assert(g.imageSmoothingEnabled==false)
g:save();g.font="10px sans-serif";g.fillStyle="#000000";g:fillText("Lua",2,58);g:restore()
document:getElementById("go"):addEventListener("click",function() g.fillStyle="#0000ff";g:fillRect(40,10,12,12) end)
document:getElementById("done").textContent="native-ok"
`;
 const html='<canvas id="scene" width="96" height="64"></canvas><button id="go">Paint blue</button><p id="done">pending</p>';
 const css='body{margin:0;padding:12px;background:#fff;color:#111}canvas{display:block;width:96px;height:64px}button{padding:8px}';
 await page.evaluate(({html,css,script})=>{for(const [id,value]of Object.entries({html,css,lua:script})){const el=document.getElementById('play-'+id);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));}document.getElementById('play-run').click();},{html,css,script});
 await wait(()=>window.__ENGINE__?.document?.getElementById('done')?.textContent==='native-ok');
 assert.deepEqual(await page.evaluate(()=>({lua:!!window.__ENGINE__.luaRuntime,js:!!window.__ENGINE__.scriptRuntime})),{lua:true,js:false});
 const pixel=(x,y)=>page.evaluate(({x,y})=>{const e=window.__ENGINE__,b=e.document.getElementById('scene')._primaryBox;e.flushLayout();e.paint();return Array.from(e.ctx2d.getImageData(Math.round((b.contentX+x)*e.dpr),Math.round((b.contentY+y)*e.dpr),1,1).data);},{x,y});
 const red=[255,0,0,255],green=[0,255,0,255],magenta=[255,0,255,255],blue=[0,0,255,255],yellow=[255,255,0,255];
 assert.deepEqual(await pixel(4,4),red);assert.deepEqual(await pixel(18,18),green);assert.deepEqual(await pixel(30,28),magenta);
 const hit=await page.evaluate(()=>{const e=window.__ENGINE__,box=e.document.getElementById('go')._primaryBox,r=e.canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;return {x:r.left+(box.x+box.width/2)*r.width*dpr/e.canvas.width,y:r.top+(box.y+box.height/2)*r.height*dpr/e.canvas.height};});
 await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...hit,button:'left',clickCount:1});
 await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...hit,button:'left',clickCount:1});
 assert.deepEqual(await pixel(45,15),blue);
 console.log('NATIVE_LUA_CANVAS_2D_PIXEL_OK',JSON.stringify({red:await pixel(4,4),green:await pixel(18,18),magenta:await pixel(30,28),buttonBlue:await pixel(45,15)}));
 // Explicitly admitted JS tooling sees the same document-owned surface, not a duplicate.
 const mixed=await page.evaluate(async()=>{const e=window.__ENGINE__,r=await e.ensureScriptRuntime(true);return JSON.parse(r.evalScript(`var c=document.getElementById("scene"),g=c.getContext("2d"); var before=Array.from(g.getImageData(45,15,1,1).data);g.fillStyle="#ffff00";g.fillRect(60,4,8,8);JSON.stringify({before})`));});
 assert.deepEqual(mixed.before,blue);assert.deepEqual(await pixel(63,7),yellow);assert.deepEqual(await pixel(45,15),blue);
 const resized=await page.evaluate(()=>{const e=window.__ENGINE__,ok=e.luaRuntime.execute('local c=document:getElementById("scene");local g=c:getContext("2d");c.width=96;assert(g==c:getContext("2d"));assert(g.fillStyle=="#000000")','canvas-resize.lua');return {ok,pixel:JSON.parse(e.scriptRuntime.evalScript('JSON.stringify(Array.from(g.getImageData(63,7,1,1).data))'))};});
 assert.equal(resized.ok,true);assert.deepEqual(resized.pixel,[0,0,0,0]);
 const lifecycle=await page.evaluate(async()=>{const e=window.__ENGINE__,r=e.scriptRuntime;await e.loadDocument('<body>new document</body>',location.href);return r.graphicsStats;});
 assert.deepEqual(lifecycle,{contexts:0,pixels:0});
 console.log('NATIVE_LUA_CANVAS_SHARED_REGISTRY_RESIZE_DISPOSE_OK',JSON.stringify({mixed,resized,lifecycle}));
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
