import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import pw from './cdp.mjs';
import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';
import {PNG} from 'pngjs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'aurora-canvas-converter-'));
await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18389','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;
const evidence=resolve('artifacts/canvas-converter');await mkdir(evidence,{recursive:true});
try{
 const base='http://127.0.0.1:18389/webrender-engine/';
 for(let i=0;i<50;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await pw.chromium.launch();
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg)=>page.waitForFunction(fn,arg??null,{timeout:30000});
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id);
 const choose=async (id,value)=>page.evaluate(({id,value})=>{const s=document.getElementById(id);s.value=value;s.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});
 const state=()=>page.evaluate(()=>({status:document.getElementById('play-state').textContent,mode:window.__ENGINE__.pageScripting,selection:document.getElementById('play-example').value,language:document.getElementById('play-script-language').value,html:document.getElementById('play-html').value,css:document.getElementById('play-css').value,lua:document.getElementById('play-lua').value,javascript:document.getElementById('play-javascript').value,errors:window.__ENGINE__.consoleEntries.filter(x=>x.level==='error').map(x=>String(x.message))}));
 const setFields=fields=>page.evaluate(fields=>{for(const [key,value] of Object.entries(fields)){const el=document.getElementById('play-'+key);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));}},fields);
 const html='<canvas id="art" width="96" height="72"></canvas><p id="message">0</p>';
 const css='body{background:#202020;margin:0;padding:16px;color:#fff}canvas{display:block;width:96px;height:72px}';
 const lua=`local canvas=document:getElementById("art")
local ctx=canvas:getContext("2d")
local message=document:getElementById("message")
local count=0
local function draw()
  ctx:clearRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle="#224466"
  ctx:fillRect(0,0,canvas.width,canvas.height)
  ctx:save()
  ctx:translate(8,8)
  ctx.fillStyle="#F03C28"
  ctx:fillRect(0,0,24,16)
  ctx.strokeStyle="#F0F0F0"
  ctx.lineWidth=2
  ctx:strokeRect(2,2,20,12)
  ctx:restore()
  ctx:beginPath()
  ctx:arc(54,22,9,0,math.pi*2)
  ctx.fillStyle="#44CC66"
  ctx:fill()
  ctx.fillStyle=count%2==0 and "#2277DD" or "#EEDD22"
  ctx:fillRect(8,40,20,16)
  ctx.font="10px sans-serif"
  ctx.fillStyle="#FFFFFF"
  ctx:fillText("A",75,20)
  message.textContent=tostring(count)..":"..tostring(canvas.width)..":"..tostring(ctx.lineWidth)
end
canvas:addEventListener("click",function()count=count+1;draw()end)
draw()`;
 const javascript=`const canvas=document.getElementById("art");
const ctx=canvas.getContext("2d");
const message=document.getElementById("message");
let count=0;
function draw(){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle="#224466";
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.save();
  ctx.translate(8,8);
  ctx.fillStyle="#F03C28";
  ctx.fillRect(0,0,24,16);
  ctx.strokeStyle="#F0F0F0";
  ctx.lineWidth=2;
  ctx.strokeRect(2,2,20,12);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(54,22,9,0,Math.PI*2);
  ctx.fillStyle="#44CC66";
  ctx.fill();
  ctx.fillStyle=count%2===0?"#2277DD":"#EEDD22";
  ctx.fillRect(8,40,20,16);
  ctx.font="10px sans-serif";
  ctx.fillStyle="#FFFFFF";
  ctx.fillText("A",75,20);
  message.textContent=String(count)+":"+String(canvas.width)+":"+String(ctx.lineWidth);
}
canvas.addEventListener("click",function(){count+=1;draw();});
draw();`;
 const sample=async(name)=>{
   const image=await page.evaluate(()=>{
     const e=window.__ENGINE__;e.flushLayout();e.paint();
     const b=e.document.getElementById('art')._primaryBox,d=e.dpr,ctx=e.canvas.getContext('2d');
     const p=(x,y)=>Array.from(ctx.getImageData(Math.floor((b.contentX+x)*d),Math.floor((b.contentY+y)*d),1,1).data);
     const data=Array.from(ctx.getImageData(Math.floor(b.contentX*d),Math.floor(b.contentY*d),Math.round(96*d),Math.round(72*d)).data);
     return {pixels:[p(90,65),p(17,15),p(54,22),p(16,47)],data,width:Math.round(96*d),height:Math.round(72*d)};
   });
   const data=Buffer.from(image.data);if(name){const png=new PNG({width:image.width,height:image.height});png.data.set(data);await writeFile(join(evidence,name+'.png'),PNG.sync.write(png));}
   return {pixels:image.pixels,sha:createHash('sha256').update(data).digest('hex')};
 };
 const guestClick=()=>page.evaluate(()=>{const e=window.__ENGINE__,box=e.document.getElementById('art')._primaryBox,r=e.canvas.getBoundingClientRect(),d=window.devicePixelRatio||1;const clientX=r.left+(box.x+box.width/2)*r.width*d/e.canvas.width,clientY=r.top+(box.y+box.height/2)*r.height*d/e.canvas.height;for(const [type,buttons] of [['mousedown',1],['mouseup',0]])e.canvas.dispatchEvent(new MouseEvent(type,{bubbles:true,clientX,clientY,button:0,buttons}));});
 const drawn=async (n,name)=>{await wait(n=>window.__ENGINE__?.document?.getElementById('message')?.textContent===n+':96:1',n);const s=await sample(name);assert.deepEqual(s.pixels,[[34,68,102,255],[240,60,40,255],[68,204,102,255],n===0?[34,119,221,255]:[238,221,34,255]]);assert.equal((await state()).errors.length,0);return s;};
 const run=async()=>{await click('play-run');await wait(()=>document.getElementById('play-state').textContent.startsWith('Listo'));};
 const convert=async language=>{const original=await state();await click('play-convert');await wait(()=>!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));const copy=await state();assert.equal(copy.language,language);assert.notEqual(copy.selection,original.selection);assert.equal(copy.html,original.html);assert.equal(copy.css,original.css);assert.deepEqual(copy.mode,{lua:false,javascript:false});await run();return original;};
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded',timeout:30000});
 await wait(()=>window.__ENGINE__?.document?.getElementById('rune')?.getAttribute('data-ready')==='yes');
 await setFields({html,css,lua});await run();const baselineLua=await drawn(0,'lua-source');await guestClick();const clickedLua=await drawn(1,'lua-source-click');
 const luaOriginal=await convert('javascript');assert.deepEqual(await drawn(0,'lua-to-js'),baselineLua);await guestClick();assert.deepEqual(await drawn(1,'lua-to-js-click'),clickedLua);console.log('CANVAS_CONVERSION_LUA_TO_QUICKJS_PIXELS_OK',baselineLua.sha,clickedLua.sha);
 await choose('play-example',luaOriginal.selection);await click('play-load-example');await wait(()=>document.getElementById('play-state').textContent.startsWith('Listo'));assert.equal((await state()).lua,lua);
 await choose('play-script-language','javascript');await wait(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 await setFields({javascript});await run();const baselineJS=await drawn(0,'js-source');await guestClick();const clickedJS=await drawn(1,'js-source-click');
 const jsOriginal=await convert('lua');assert.deepEqual(await drawn(0,'js-to-lua'),baselineJS);await guestClick();assert.deepEqual(await drawn(1,'js-to-lua-click'),clickedJS);console.log('CANVAS_CONVERSION_JS_TO_NATIVE_LUA_PIXELS_OK',baselineJS.sha,clickedJS.sha);
 assert.deepEqual(baselineLua,baselineJS);assert.deepEqual(clickedLua,clickedJS);
 await choose('play-example',jsOriginal.selection);await click('play-load-example');await wait(()=>document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));assert.equal((await state()).javascript,javascript);
 for(const rejected of ['const c=document.getElementById("art");c.getContext("webgl");','const c=document.getElementById("art");const ctx=c.getContext("2d");ctx.getImageData(0,0,1);','const c=document.getElementById("art");const ctx=c.getContext("2d");ctx.createLinearGradient(0,0,1);','const c=document.getElementById("art");const ctx=c.getContext("2d");ctx.fillRect("2",0,1,1);']){
   await setFields({javascript:rejected});const before=await state();await click('play-convert');await wait(()=>!document.getElementById('play-convert').disabled&&document.getElementById('play-state').textContent!=='Convirtiendo…');const after=await state();assert.equal(after.selection,before.selection);assert.equal(after.javascript,rejected);assert.equal(after.language,'javascript');assert.deepEqual(after.mode,{lua:false,javascript:false});assert.match(after.status,/Canvas|WebGL|ImageData|createLinearGradient|convertible/i);
 }
 console.log('CANVAS_CONVERSION_REFUSAL_SOURCE_AND_RUNTIME_POLICY_OK');
 await choose('play-example','canvasLab');await click('play-load-example');await wait(()=>window.__ENGINE__?.document?.getElementById('scene-name')?.textContent==='Amanecer'&&document.getElementById('play-state').textContent.startsWith('Listo'));
 await convert('javascript');await wait(()=>window.__ENGINE__?.document?.getElementById('scene-name')?.textContent==='Amanecer');
 const found=await page.evaluate(()=>{
   const e=window.__ENGINE__,el=e.document.getElementById('landscape'),b=el._primaryBox,r=e.canvas.getBoundingClientRect(),d=e.dpr,scroll=e.rootScroll;
   e.flushLayout();e.paint();
   const probes=[];let point=null;
   for(const fy of [.2,.5,.8])for(const fx of [.2,.5,.8]){
     const docX=b.contentX+b.contentW*fx,docY=b.contentY+b.contentH*fy,clientX=docX-scroll.x,clientY=docY-scroll.y;
     if(clientX<0||clientX>=e.viewport.width||clientY<0||clientY>=e.viewport.height)continue;
     const hit=e.input.hit({clientX,clientY,docX,docY});
     probes.push({clientX,clientY,id:hit?.element?.id,tag:hit?.element?.tagName});
     if(!point&&hit?.element===el)point={x:r.left+clientX*r.width*d/e.canvas.width,y:r.top+clientY*r.height*d/e.canvas.height};
   }
   return {point,probes,box:[b.contentX,b.contentY,b.contentW,b.contentH],scroll,viewport:e.viewport};
 });
 console.log('CANVAS_DEMO_CLICK_GEOMETRY',JSON.stringify(found));await page.screenshot({path:join(evidence,'horizontes-before-click.png')});assert.ok(found.point,'Horizontes canvas must have a real visible hit region');
 await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...found.point,button:'left',clickCount:1});await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',...found.point,button:'left',clickCount:1});
 try{await wait(()=>window.__ENGINE__?.document?.getElementById('scene-name')?.textContent==='Montaña');}catch(error){console.log('CANVAS_DEMO_CLICK_FAILED',JSON.stringify(await state()),await page.evaluate(()=>window.__ENGINE__?.document?.getElementById('scene-name')?.textContent));await page.screenshot({path:join(evidence,'horizontes-click-failure.png')});throw error;}assert.equal((await state()).errors.length,0);await page.screenshot({path:join(evidence,'horizontes-converted.png')});console.log('CANVAS_CONVERSION_HORIZONTES_DEMO_INTERACTION_OK');
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
