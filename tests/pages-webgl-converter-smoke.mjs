import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {PNG} from 'pngjs';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-webgl-convert-'));await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18435','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser,page;const proof='artifacts/native-lua-webgl';await mkdir(proof,{recursive:true});
try{
 const base='http://127.0.0.1:18435/webrender-engine/',doc='target/graphics-webgl.html';
 for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 const manifest=await(await fetch(base+'assets/pages-comparison-projects.json')).json(),row=manifest.entries.find(x=>x.path===doc);
 const originalSource=await(await fetch(base+'target/graphics-webgl.js')).text();
 assert.equal(row.status,'copy');assert.equal(row.project.javascript,originalSource);
 browser=await pw.chromium.launch({softwareGL:true});page=await browser.newPage({viewport:{width:1600,height:1100}});
 const wait=(fn,arg=null,timeout=30000)=>page.waitForFunction(fn,arg,{timeout});
 const state=()=>page.evaluate(()=>{const e=window.__ENGINE__,f=k=>document.getElementById(k),d=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')||'{}');return{status:f('play-state')?.textContent,selection:f('play-example')?.value,language:f('play-script-language')?.value,html:f('play-html')?.value,lua:f('play-lua')?.value,javascript:f('play-javascript')?.value,drafts:d.drafts,mode:e.pageScripting,base:e.baseUrl,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id),choose=(id,value)=>page.evaluate(({id,value})=>{const f=document.getElementById(id);f.value=value;f.dispatchEvent(new Event('change',{bubbles:true}))},{id,value});
 const staticReady=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 const ready=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled);
 const js=source=>page.evaluate(source=>window.__ENGINE__.scriptRuntime.evalScript(source),source);
 const lua=source=>page.evaluate(source=>window.__ENGINE__.luaRuntime.execute(source,'webgl-converter-acceptance.lua'),source);
 const luaRead=async expression=>{const n=await page.evaluate(()=>window.__ENGINE__.consoleEntries.length);assert.equal(await lua('print("GRAPHICS_RESULT",J.JSON.stringify('+expression+'))'),true,JSON.stringify((await state()).errors));const line=await page.evaluate(n=>window.__ENGINE__.consoleEntries.slice(n).map(x=>x.parts.map(String).join(' ')).find(s=>s.startsWith('GRAPHICS_RESULT ')),n);assert.ok(line,JSON.stringify(await state()));return JSON.parse(line.slice('GRAPHICS_RESULT '.length));};
 const canvasPixels=()=>page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();e.paint();const b=e.document.getElementById('scene')._primaryBox,d=e.dpr,ctx=e.canvas.getContext('2d');const x=Math.round((b.contentX-e.rootScroll.x)*d),y=Math.round((b.contentY-e.rootScroll.y)*d),w=Math.round(b.contentW*d),h=Math.round(b.contentH*d);return {png:e.canvas.toDataURL(),rect:[x,y,w,h]};});
 const assertGraphics=r=>{assert.equal(r.failure,null,r.failure);assert.equal(r.frames,6);assert.equal(r.checks.fbo,true);assert.equal(r.checks.identity,true);assert.equal(r.checks.fbo2,true);assert.equal(r.checks.isolated,true);assert.equal(r.checks.error,0);assert.equal(r.checks.error2,0);assert.deepEqual(r.checks.fboPixel,[32,64,128,255]);assert.deepEqual(r.checks.corner,[13,26,38,255]);assert.notDeepEqual(r.checks.center,r.checks.corner);assert.deepEqual(r.checks.mrt0,[255,0,0,255]);assert.deepEqual(r.checks.mrt1,[0,255,0,255]);};
 await page.goto(base+'playground.html?comparison='+encodeURIComponent(doc),{waitUntil:'domcontentloaded'});await staticReady();
 const original=await state();assert.equal(original.javascript,originalSource);assert.deepEqual(original.mode,{lua:false,javascript:false});
 await click('play-run');await ready();await wait(()=>window.__ENGINE__.scriptRuntime.evalScript('glFailure!==null||glFrames===6'));
 const source=JSON.parse(await js('JSON.stringify({failure:glFailure,checks:glChecks,frames:glFrames})'));assertGraphics(source);
 const sourceImage=await canvasPixels();
 const dry=await page.evaluate(source=>new Promise(resolve=>{const worker=new Worker('assets/pages-converter-worker.js',{type:'module'});worker.onmessage=e=>{worker.terminate();resolve(e.data)};worker.onerror=e=>{worker.terminate();resolve({ok:false,message:e.message})};worker.postMessage({from:'javascript',strategy:'fidelity',source});}),originalSource);assert.ok(dry.ok,JSON.stringify({message:dry.message,error:dry.error}));
 await choose('play-convert-strategy','fidelity');await click('play-convert');
 try{await staticReady();}catch(e){const st=await state();throw Error('Conversion did not change the draft: '+JSON.stringify({status:st.status,errors:st.errors,language:st.language,note:await page.evaluate(()=>document.getElementById('play-convert-note')?.textContent)}));}
 const converted=await state();assert.equal(converted.language,'lua',JSON.stringify({status:converted.status,errors:converted.errors}));assert.deepEqual(converted.mode,{lua:false,javascript:false});
 assert.equal(converted.drafts.find(x=>x.id===original.selection).code.javascript,originalSource);
 assert.equal(converted.drafts.find(x=>x.id===converted.selection).code.runtime,'jsrt-binary');
 await click('play-run');await ready();
 let result;
 for(let i=0;i<40;i++){result=await luaRead('J.obj("failure",glFailure,"checks",glChecks,"frames",glFrames)');if(result.failure!==null||result.frames===6)break;await new Promise(r=>setTimeout(r,150));}
 assertGraphics(result);assert.deepEqual(result,source);assert.deepEqual((await state()).errors,[]);assert.deepEqual((await state()).mode,{lua:true,javascript:false});
 const targetImage=await canvasPixels();assert.deepEqual(targetImage.rect,sourceImage.rect);
 const a=PNG.sync.read(Buffer.from(sourceImage.png.split(',')[1],'base64')),b=PNG.sync.read(Buffer.from(targetImage.png.split(',')[1],'base64'));const [x,y,w,h]=sourceImage.rect;assert.ok(Number.isInteger(w)&&Number.isInteger(h)&&w>=400&&h>=240&&x>=0&&y>=0&&x+w<=a.width&&y+h<=a.height,JSON.stringify({rect:sourceImage.rect,image:[a.width,a.height]}));
 for(let yy=y;yy<y+h;yy++){assert.deepEqual(b.data.subarray((yy*b.width+x)*4,(yy*b.width+x+w)*4),a.data.subarray((yy*a.width+x)*4,(yy*a.width+x+w)*4),'final scene row '+yy);}
 await writeFile(proof+'/original-webgl-js.png',Buffer.from(sourceImage.png.split(',')[1],'base64'));await writeFile(proof+'/converted-webgl-lua.png',Buffer.from(targetImage.png.split(',')[1],'base64'));
 const denied=await page.evaluate(async ({doc,html})=>{try{await window.__auroraRunPlayground(html,'javascript',doc,null,{'other.js':'void 0'});return '';}catch(e){return e.message;}},{doc,html:original.html});assert.match(denied,/Script WebGL local no autorizado/);
 console.log('WEBGL_ORIGINAL_COMPARISON_JS_LUA_EXACT_SHADER_FBO_MRT_PIXELS_ANIMATION_OK',JSON.stringify({result,region:sourceImage.rect,originalBytes:originalSource.length,convertedBytes:converted.lua.length}));
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
