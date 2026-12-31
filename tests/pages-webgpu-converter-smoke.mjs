import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {PNG} from 'pngjs';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-webgpu-convert-'));await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18448','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser,page;const proof='artifacts/native-lua-webgpu';await mkdir(proof,{recursive:true});
try{
 const base='http://127.0.0.1:18448/webrender-engine/',doc='target/graphics-webgpu.html';
 for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 const manifest=await(await fetch(base+'assets/pages-comparison-projects.json')).json(),row=manifest.entries.find(x=>x.path===doc);
 const originalSource=await(await fetch(base+'target/graphics-webgpu.js')).text();
 assert.equal(row.status,'copy');assert.equal(row.project.javascript,originalSource);
 browser=await pw.chromium.launch({softwareGL:true,args:['--enable-unsafe-webgpu','--use-webgpu-adapter=swiftshader','--enable-dawn-features=allow_unsafe_apis']});page=await browser.newPage({viewport:{width:1600,height:1100}});
 const wait=(fn,arg=null,timeout=40000)=>page.waitForFunction(fn,arg,{timeout});
 const state=()=>page.evaluate(()=>{const e=window.__ENGINE__,f=k=>document.getElementById(k),d=JSON.parse(localStorage.getItem('aurora-playground-workspace-v2')||'{}');return{status:f('play-state')?.textContent,selection:f('play-example')?.value,language:f('play-script-language')?.value,html:f('play-html')?.value,lua:f('play-lua')?.value,javascript:f('play-javascript')?.value,drafts:d.drafts,mode:e.pageScripting,base:e.baseUrl,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
 const click=id=>page.evaluate(id=>document.getElementById(id).click(),id),choose=(id,value)=>page.evaluate(({id,value})=>{const f=document.getElementById(id);f.value=value;f.dispatchEvent(new Event('change',{bubbles:true}))},{id,value});
 const staticReady=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled&&document.getElementById('play-state').textContent.includes('pulsa Ejecutar'));
 const ready=()=>wait(()=>window.__ENGINE__?.ready&&!document.getElementById('play-run').disabled);
 const js=source=>page.evaluate(source=>window.__ENGINE__.scriptRuntime.evalScript(source),source);
 const lua=source=>page.evaluate(source=>window.__ENGINE__.luaRuntime.execute(source,'webgpu-converter-acceptance.lua'),source);
 const luaRead=async expression=>{const n=await page.evaluate(()=>window.__ENGINE__.consoleEntries.length);assert.equal(await lua('print("GPU_RESULT",J.JSON.stringify('+expression+'))'),true,JSON.stringify((await state()).errors));const line=await page.evaluate(n=>window.__ENGINE__.consoleEntries.slice(n).map(x=>x.parts.map(String).join(' ')).find(s=>s.startsWith('GPU_RESULT ')),n);assert.ok(line,JSON.stringify((await state()).errors));return JSON.parse(line.slice('GPU_RESULT '.length));};
 const canvasPixels=()=>page.evaluate(()=>{const e=window.__ENGINE__;e.flushLayout();e.paint();return{png:e.canvas.toDataURL(),rects:['gpuScene','readback'].map(id=>{const b=e.document.getElementById(id)._primaryBox,d=e.dpr;return [Math.round((b.contentX-e.rootScroll.x)*d),Math.round((b.contentY-e.rootScroll.y)*d),Math.round(b.contentW*d),Math.round(b.contentH*d)];})}});
 const assertGPU=r=>{assert.equal(r.failure,null,r.failure);assert.equal(r.validation,null);assert.deepEqual(r.checks.values,[5,9,13,17]);assert.equal(r.checks.same,true);assert.equal(r.checks.modeLock,true);assert.equal(r.checks.validation,null);assert.equal(r.checks.shaderErrors,0);assert.deepEqual(r.checks.center,[232,92,112,255]);assert.deepEqual(r.checks.corner,[13,26,38,255]);};
 await page.goto(base+'playground.html?comparison='+encodeURIComponent(doc),{waitUntil:'domcontentloaded'});await staticReady();
 const original=await state();assert.equal(original.javascript,originalSource);assert.deepEqual(original.mode,{lua:false,javascript:false});
 await click('play-run');await ready();await wait(()=>window.__ENGINE__.scriptRuntime.evalScript('gpuFailure!==null||gpuChecks!==null'));
 const source=JSON.parse(await js('JSON.stringify({failure:gpuFailure,checks:gpuChecks,validation:gpuValidation,stage:gpuStage})'));assertGPU(source);const sourceImage=await canvasPixels();
 const dry=await page.evaluate(source=>new Promise(resolve=>{const worker=new Worker('assets/pages-converter-worker.js',{type:'module'});worker.onmessage=e=>{worker.terminate();resolve(e.data)};worker.onerror=e=>{worker.terminate();resolve({ok:false,message:e.message})};worker.postMessage({from:'javascript',strategy:'fidelity',source});}),originalSource);assert.ok(dry.ok,JSON.stringify({message:dry.message,error:dry.error}));
 await choose('play-convert-strategy','fidelity');await click('play-convert');try{await staticReady()}catch{const st=await state();throw Error('Conversion failed: '+JSON.stringify({status:st.status,errors:st.errors,language:st.language}));}
 const converted=await state();assert.equal(converted.language,'lua');assert.deepEqual(converted.mode,{lua:false,javascript:false});assert.equal(converted.drafts.find(x=>x.id===original.selection).code.javascript,originalSource);assert.equal(converted.drafts.find(x=>x.id===converted.selection).code.runtime,'jsrt-async-binary');
 await click('play-run');await ready();let result;
 for(let i=0;i<160;i++){result=await luaRead('J.obj("failure",gpuFailure,"checks",gpuChecks,"validation",gpuValidation,"stage",gpuStage)');if(result.failure!==null||result.checks!==null)break;await new Promise(r=>setTimeout(r,150));}
 assertGPU(result);assert.deepEqual(result,source);assert.deepEqual((await state()).errors,[]);assert.deepEqual((await state()).mode,{lua:true,javascript:false});
 const targetImage=await canvasPixels();assert.deepEqual(targetImage.rects,sourceImage.rects);
 const a=PNG.sync.read(Buffer.from(sourceImage.png.split(',')[1],'base64')),b=PNG.sync.read(Buffer.from(targetImage.png.split(',')[1],'base64'));let compared=0;
 for(const [x,y,w,h] of sourceImage.rects){assert.ok(Number.isInteger(w)&&Number.isInteger(h)&&w>=192&&h>=192&&x>=0&&y>=0&&x+w<=a.width&&y+h<=a.height,JSON.stringify({rect:[x,y,w,h],image:[a.width,a.height]}));for(let yy=y;yy<y+h;yy++){assert.deepEqual(b.data.subarray((yy*b.width+x)*4,(yy*b.width+x+w)*4),a.data.subarray((yy*a.width+x)*4,(yy*a.width+x+w)*4),'WebGPU composited scene row '+yy);compared+=w;}}
 await writeFile(proof+'/original-webgpu-js.png',Buffer.from(sourceImage.png.split(',')[1],'base64'));await writeFile(proof+'/converted-webgpu-lua.png',Buffer.from(targetImage.png.split(',')[1],'base64'));
 const teardown=await page.evaluate(async()=>{const e=window.__ENGINE__,old=e.luaRuntime,reg=old.canvas2d.lease.registry;await e.loadDocument('<p>replacement</p>',location.href);return{disposed:old.disposed,canvas:reg.stats,gpu:reg.gpu.stats};});assert.deepEqual(teardown,{disposed:true,canvas:{contexts:0,pixels:0},gpu:{resources:0,bytesReserved:0,surfaces:0}});
 console.log('WEBGPU_ORIGINAL_COMPARISON_JS_LUA_EXACT_COMPUTE_RENDER_MAP_PRESENTATION_OK',JSON.stringify({result,compared,regions:sourceImage.rects,originalBytes:originalSource.length,convertedBytes:converted.lua.length,teardown}));
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
