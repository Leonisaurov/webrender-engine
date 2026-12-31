import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-native-webgpu-'));await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18438','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
let browser;const proof='artifacts/native-lua-webgpu';await mkdir(proof,{recursive:true});
try{
 const base='http://127.0.0.1:18438/webrender-engine/';
 for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 browser=await pw.chromium.launch({softwareGL:true,args:['--enable-unsafe-webgpu','--use-webgpu-adapter=swiftshader','--enable-dawn-features=allow_unsafe_apis']});const page=await browser.newPage({viewport:{width:1400,height:900}});
 const wait=(fn,arg=null)=>page.waitForFunction(fn,arg,{timeout:40000});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded'});await wait(()=>window.__ENGINE__?.ready&&typeof window.__auroraRunPlayground==='function');
 const lua=`
local report=document:getElementById('result')
local function go()
 local root=window:getWebGPU();assert(root.available)
 local a=task.await(root:invokeAsync('adapter','{"options":{}}'));assert(a and a.kind=='adapter')
 local d=task.await(a:invokeAsync('device','{"options":{}}'));assert(d.kind=='device')
 local function call(o,op,desc,...)return o:invoke(op,desc or '{}',...)end
 local function await(o,op,desc,...)return task.await(o:invokeAsync(op,desc or '{}',...))end
 call(d,'pushError','{"filter":"validation"}')
 local input=call(d,'createBuffer','{"desc":{"size":16,"usage":140}}')
 local output=call(d,'createBuffer','{"desc":{"size":16,"usage":9}}')
 d:writeBuffer(input,0,string.pack('<I4I4I4I4',2,4,6,8))
 local shader=call(d,'shader','{"desc":{"code":"@group(0) @binding(0) var<storage,read_write> values:array<u32>; @compute @workgroup_size(4) fn main(@builtin(global_invocation_id) i:vec3u){values[i.x]=values[i.x]*2u+1u;}"}}')
 local pipeline=call(d,'computePipeline','{"desc":{"layout":"auto","compute":{"module":{"$resource":1},"entryPoint":"main"}}}',shader)
 local layout=call(pipeline,'layout','{"index":0}')
 local group=call(d,'bindGroup','{"desc":{"layout":{"$resource":1},"entries":[{"binding":0,"resource":{"buffer":{"$resource":2}}}]}}',layout,input)
 local enc=call(d,'encoder');local pass=call(enc,'computePass');call(pass,'pipeline','{"pipeline":{"$resource":1}}',pipeline);call(pass,'group','{"index":0,"group":{"$resource":1}}',group);call(pass,'dispatch','{"x":1,"y":1,"z":1}');call(pass,'end')
 call(enc,'copyBuffer','{"source":{"$resource":1},"sourceOffset":0,"destination":{"$resource":2},"destinationOffset":0,"size":16}',input,output)
 local cn=document:getElementById('gpu');local gc=cn:getContext('webgpu');assert(gc and gc==cn:getContext('webgpu') and cn:getContext('2d')==nil)
 local format=call(root,'format');assert(format=='rgba8unorm' or format=='bgra8unorm')
 call(gc,'configure','{"device":{"$resource":1},"config":{"format":"'..format..'","alphaMode":"opaque"}}',d)
 local tex=call(gc,'currentTexture');assert(tex==call(gc,'currentTexture'))
 local other=call(d,'createTexture','{"desc":{"size":[64,64,1],"format":"rgba8unorm","usage":17}}')
 local pixels=call(d,'createBuffer','{"desc":{"size":16384,"usage":9}}')
 local sh=call(d,'shader','{"desc":{"code":"@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{var p=array<vec2f,3>(vec2f(-0.8,-0.8),vec2f(0.8,-0.8),vec2f(0,0.8));return vec4f(p[i],0,1);} @fragment fn fs()->@location(0) vec4f{return vec4f(0.91,0.36,0.44,1);}"}}')
 local function draw(t,f)
  local pipeline=call(d,'renderPipeline','{"desc":{"layout":"auto","vertex":{"module":{"$resource":1},"entryPoint":"vs"},"fragment":{"module":{"$resource":1},"entryPoint":"fs","targets":[{"format":"'..f..'"}]},"primitive":{"topology":"triangle-list"}}}',sh)
  local view=call(t,'view','{"desc":{}}')
  local pass=call(enc,'renderPass','{"desc":{"colorAttachments":[{"view":{"$resource":1},"loadOp":"clear","storeOp":"store","clearValue":{"r":0.05,"g":0.1,"b":0.15,"a":1}}]}}',view)
  call(pass,'pipeline','{"pipeline":{"$resource":1}}',pipeline);call(pass,'draw','{"count":3,"instances":1,"first":0,"firstInstance":0}');call(pass,'end')
 end
 draw(other,'rgba8unorm');draw(tex,format)
 call(enc,'copyTexture','{"texture":{"$resource":1},"buffer":{"$resource":2},"bytesPerRow":256,"size":[64,64,1]}',other,pixels)
 local commands=call(enc,'finish');call(d,'submit','{"commands":[{"$resource":1}]}',commands);await(d,'done');assert(await(d,'popError')=='null')
 local values=await(output,'map','{"mode":1,"offset":0,"size":16}');local x,y,z,w=string.unpack('<I4I4I4I4',values);assert(x==5 and y==9 and z==13 and w==17);call(output,'unmap')
 local raw=await(pixels,'map','{"mode":1,"offset":0,"size":16384}');assert(#raw==16384);local center=(32*64+32)*4+1
 assert(raw:sub(center,center+3)==string.char(232,92,112,255));assert(raw:sub(1,4)==string.char(13,26,38,255));call(pixels,'unmap')
 assert(not pcall(function()call(d,'createBuffer','{"desc":{"size":999999999,"usage":8}}')end))
 assert(not pcall(function()call(enc,'copyBuffer','{"source":1,"destination":2,"sourceOffset":0,"destinationOffset":0,"size":16}')end))
 assert(not pcall(function()call(gc,'configure','{"device":{"$resource":1},"config":{"format":"rgba8unorm"}}',input)end))
 assert(not pcall(function()call(root,'adapter','{"options":{}}')end))
 report:setAttribute('data-ready','yes');report.textContent='5,9,13,17; real GPU pixels'
end
task.spawn(function()local ok,err=pcall(go);if not ok then report:setAttribute('data-ready','error');report.textContent=tostring(err)end end)
`;
 const html='<style>body{margin:0}#gpu{display:block;width:192px;height:192px}</style><canvas id="gpu" width="192" height="192"></canvas><p id="result">Waiting</p><script type="text/lua">'+lua+'</script>';
 await page.evaluate(html=>window.__auroraRunPlayground(html,'lua'),html);
 await wait(()=>['yes','error'].includes(window.__ENGINE__?.document.getElementById('result')?.getAttribute('data-ready')));
 const evidence=await page.evaluate(()=>{const e=window.__ENGINE__,r=e.document.getElementById('result'),b=e.document.getElementById('gpu')._primaryBox; e.flushLayout();e.paint();const c=e.canvas.getContext('2d'),pixel=(x,y)=>Array.from(c.getImageData(Math.floor((b.contentX+x)*e.dpr),Math.floor((b.contentY+y)*e.dpr),1,1).data);return{state:r.getAttribute('data-ready'),text:r.textContent,center:pixel(96,96),corner:pixel(2,2),stats:e.luaRuntime.canvas2d.lease.registry.gpu.stats,mode:e.pageScripting,guestJS:!!e.scriptRuntime,errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' ')),image:e.canvas.toDataURL()}});
 assert.equal(evidence.state,'yes',JSON.stringify({text:evidence.text,errors:evidence.errors}));assert.deepEqual(evidence.center,[232,92,112,255]);assert.deepEqual(evidence.corner,[13,26,38,255]);assert.equal(evidence.guestJS,false);assert.deepEqual(evidence.mode,{javascript:false,lua:true});assert.deepEqual(evidence.errors,[]);
 await writeFile(proof+'/native-lua-webgpu.png',Buffer.from(evidence.image.split(',')[1],'base64'));
 const after=await page.evaluate(async()=>{const e=window.__ENGINE__,old=e.luaRuntime,reg=old.canvas2d.lease.registry;await e.loadDocument('<p>replacement</p>',location.href);return{disposed:old.disposed,canvas:reg.stats,gpu:reg.gpu.stats};});
 assert.deepEqual(after,{disposed:true,canvas:{contexts:0,pixels:0},gpu:{resources:0,bytesReserved:0,surfaces:0}});delete evidence.image;
 console.log('NATIVE_LUA_WEBGPU_COMPUTE_RENDER_MAP_PRESENTATION_OPAQUE_REFS_TEARDOWN_OK',JSON.stringify({evidence,after}));
}finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true});}
