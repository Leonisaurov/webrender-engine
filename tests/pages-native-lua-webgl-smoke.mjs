import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,symlink,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pw from './cdp.mjs';
const root=await mkdtemp(join(tmpdir(),'aurora-native-webgl-'));await symlink(resolve('dist'),join(root,'webrender-engine'));
const server=spawn('python3',['-m','http.server','18428','--bind','127.0.0.1','--directory',root],{stdio:'ignore'});
const proof='artifacts/native-lua-webgl';await mkdir(proof,{recursive:true});let browser,page;
try{
 const base='http://127.0.0.1:18428/webrender-engine/';
 for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 browser=await pw.chromium.launch({softwareGL:true});page=await browser.newPage({viewport:{width:1280,height:900}});
 const wait=(fn,arg=null)=>page.waitForFunction(fn,arg,{timeout:30000});
 await page.goto(base+'playground.html',{waitUntil:'domcontentloaded'});await wait(()=>window.__ENGINE__?.ready&&typeof window.__auroraRunPlayground==='function');
 const code=`
local status=document:getElementById('result')
local canvas=document:getElementById('gl')
local gl=assert(canvas:getContext('webgl',false,true))
assert(gl==canvas:getContext('webgl') and gl.canvas==canvas and gl.mode=='webgl' and canvas:getContext('2d')==nil)
assert(gl:hasMethod('readPixels') and gl.drawingBufferWidth==64 and gl.drawingBufferHeight==64)
local function api(g,m,...)return g:invoke(m,...)end
local function shader(g,type,source)
 local o=api(g,'createShader',g:getConstant(type));api(g,'shaderSource',o,source);api(g,'compileShader',o);assert(api(g,'getShaderParameter',o,g:getConstant('COMPILE_STATUS')),api(g,'getShaderInfoLog',o));return o
end
local function program(g,vs,fs)
 local p=api(g,'createProgram');api(g,'attachShader',p,shader(g,'VERTEX_SHADER',vs));api(g,'attachShader',p,shader(g,'FRAGMENT_SHADER',fs));api(g,'linkProgram',p);assert(api(g,'getProgramParameter',p,g:getConstant('LINK_STATUS')),api(g,'getProgramInfoLog',p));api(g,'useProgram',p);return p
end
local function pixel(g,x,y)return api(g,'readPixels',x,y,1,1,g:getConstant('RGBA'),g:getConstant('UNSIGNED_BYTE'),4)end
local p=program(gl,'attribute vec2 position;void main(){gl_Position=vec4(position,0,1);}','precision mediump float;void main(){gl_FragColor=vec4(1,0,0,1);}')
local vb=api(gl,'createBuffer');api(gl,'bindBuffer',gl:getConstant('ARRAY_BUFFER'),vb);assert(api(gl,'getParameter',gl:getConstant('ARRAY_BUFFER_BINDING'))==vb)
api(gl,'bufferData',gl:getConstant('ARRAY_BUFFER'),{type='Float32Array',bytes=string.pack('<ffffff',-.8,-.8,.8,-.8,0,.8)},gl:getConstant('STATIC_DRAW'))
local loc=api(gl,'getAttribLocation',p,'position');api(gl,'enableVertexAttribArray',loc);api(gl,'vertexAttribPointer',loc,2,gl:getConstant('FLOAT'),false,0,0)
api(gl,'viewport',0,0,64,64);api(gl,'clearColor',0,0,1,1);api(gl,'clear',gl:getConstant('COLOR_BUFFER_BIT'));api(gl,'drawArrays',gl:getConstant('TRIANGLES'),0,3)
assert(pixel(gl,32,32)==string.char(255,0,0,255));assert(pixel(gl,0,0)==string.char(0,0,255,255));assert(api(gl,'getError')==0)
assert(not pcall(function()api(gl,'bindBuffer',gl:getConstant('ARRAY_BUFFER'),{1})end))
assert(not pcall(function()api(gl,'bufferData',gl:getConstant('ARRAY_BUFFER'),1000000000,gl:getConstant('STATIC_DRAW'))end))
local canvas2=document:createElement('canvas');canvas2.width=16;canvas2.height=16
local g=assert(canvas2:getContext('webgl2',false,true));assert(g.mode=='webgl2' and g~=gl)
assert(not pcall(function()api(g,'bindBuffer',g:getConstant('ARRAY_BUFFER'),vb)end))
local p2=program(g,'#version 300 es\\nvoid main(){vec2 p=vec2((gl_VertexID==1)?3.0:-1.0,(gl_VertexID==2)?3.0:-1.0);gl_Position=vec4(p,0,1);}','#version 300 es\\nprecision mediump float;layout(location=0) out vec4 a;layout(location=1) out vec4 b;void main(){a=vec4(1,0,0,1);b=vec4(0,1,0,1);}')
local vao=api(g,'createVertexArray');api(g,'bindVertexArray',vao)
local fb=api(g,'createFramebuffer');api(g,'bindFramebuffer',g:getConstant('FRAMEBUFFER'),fb)
for i=0,1 do local tex=api(g,'createTexture');api(g,'bindTexture',g:getConstant('TEXTURE_2D'),tex);api(g,'texImage2D',g:getConstant('TEXTURE_2D'),0,g:getConstant('RGBA8'),16,16,0,g:getConstant('RGBA'),g:getConstant('UNSIGNED_BYTE'),nil);api(g,'texParameteri',g:getConstant('TEXTURE_2D'),g:getConstant('TEXTURE_MIN_FILTER'),g:getConstant('NEAREST'));api(g,'framebufferTexture2D',g:getConstant('FRAMEBUFFER'),g:getConstant('COLOR_ATTACHMENT0')+i,g:getConstant('TEXTURE_2D'),tex,0)end
api(g,'drawBuffers',{g:getConstant('COLOR_ATTACHMENT0'),g:getConstant('COLOR_ATTACHMENT1')});assert(api(g,'checkFramebufferStatus',g:getConstant('FRAMEBUFFER'))==g:getConstant('FRAMEBUFFER_COMPLETE'));api(g,'viewport',0,0,16,16);api(g,'drawArraysInstanced',g:getConstant('TRIANGLES'),0,3,2)
api(g,'readBuffer',g:getConstant('COLOR_ATTACHMENT0'));assert(pixel(g,8,8)==string.char(255,0,0,255));api(g,'readBuffer',g:getConstant('COLOR_ATTACHMENT1'));assert(pixel(g,8,8)==string.char(0,255,0,255));assert(api(g,'getError')==0)
status:setAttribute('data-ready','yes')
`;
 await page.evaluate(html=>window.__auroraRunPlayground(html,'lua'),'<style>body{margin:20px}canvas{display:block;width:192px;height:192px}</style><canvas id="gl" width="64" height="64"></canvas><p id="result">Native WebGL</p><script type="text/lua">'+code+'</script>');
 await wait(()=>{const e=window.__ENGINE__;return e.document.getElementById('result')?.getAttribute('data-ready')==='yes'||e.consoleEntries.some(x=>x.level==='error')});
 const result=await page.evaluate(()=>{const e=window.__ENGINE__,r=e.document.getElementById('result'),b=e.document.getElementById('gl')._primaryBox;e.paint();const c=e.canvas.getContext('2d');return{ready:r.getAttribute('data-ready'),contexts:e.luaRuntime.canvas2d.lease.registry.stats.contexts,lua:!!e.luaRuntime,js:!!e.scriptRuntime,center:Array.from(c.getImageData(Math.floor((b.contentX+96)*e.dpr),Math.floor((b.contentY+96)*e.dpr),1,1).data),errors:e.consoleEntries.filter(x=>x.level==='error').map(x=>x.parts.map(String).join(' '))}});
 assert.equal(result.ready,'yes',JSON.stringify(result.errors));assert.equal(result.contexts,2);assert.equal(result.lua,true);assert.equal(result.js,false);assert.deepEqual(result.center,[255,0,0,255]);assert.deepEqual(result.errors,[]);
 await page.screenshot({path:proof+'/native-gl.png'});
 const teardown=await page.evaluate(async()=>{const e=window.__ENGINE__,old=e.luaRuntime,reg=old.canvas2d.lease.registry;await e.loadDocument('<p>replacement</p>',location.href);return{disposed:old.disposed,stats:reg.stats}});assert.deepEqual(teardown,{disposed:true,stats:{contexts:0,pixels:0}});
 console.log('NATIVE_LUA_WEBGL_WEBGL2_REAL_SHADER_PIXELS_MRT_RESOURCE_ISOLATION_OK',JSON.stringify({result,teardown}));
}catch(e){console.error('NATIVE_LUA_GL_FAILURE',JSON.stringify(page?await page.evaluate(()=>({logs:window.__ENGINE__?.consoleEntries?.slice(-15).map(x=>({level:x.level,parts:x.parts.map(String)}))})).catch(()=>null):null));throw e}
finally{await browser?.close();server.kill();await rm(root,{recursive:true,force:true})}
