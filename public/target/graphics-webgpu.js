var gpuReferenceMode=String(location.search||'').includes('staged-reference=1'),gpuAdapterInfo=null,gpuChecks=null,gpuFailure=null,gpuDevice=null,gpuStage='adapter',gpuValidation=null;
(async function(){
 if(!navigator.gpu)throw new Error('WebGPU API unavailable');
 const adapter=await navigator.gpu.requestAdapter();if(!adapter)throw new Error('WebGPU adapter unavailable');
 if(gpuReferenceMode)gpuAdapterInfo={vendor:adapter.info?.vendor,architecture:adapter.info?.architecture,description:adapter.info?.description};gpuStage='device';const d=gpuDevice=await adapter.requestDevice();gpuStage='build';d.pushErrorScope('validation');
 const input=d.createBuffer({size:16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});
 const output=d.createBuffer({size:16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
 d.queue.writeBuffer(input,0,new Uint32Array([2,4,6,8]));
 const cs=d.createShaderModule({code:`@group(0) @binding(0) var<storage,read_write> values:array<u32>; @compute @workgroup_size(4) fn main(@builtin(global_invocation_id) i:vec3u){values[i.x]=values[i.x]*2u+1u;}`});
 const cp=d.createComputePipeline({layout:'auto',compute:{module:cs,entryPoint:'main'}});
 const group=d.createBindGroup({layout:cp.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}}]});
 const render=d.createShaderModule({code:`@vertex fn vs(@location(0) p:vec2f)->@builtin(position) vec4f{return vec4f(p,0,1);} @fragment fn fs()->@location(0) vec4f{return vec4f(0.91,0.36,0.44,1);}`});
 const v=d.createBuffer({size:24,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST}),idx=d.createBuffer({size:8,usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST});
 d.queue.writeBuffer(v,0,new Float32Array([-0.8,-0.8,0.8,-0.8,0,0.8]));d.queue.writeBuffer(idx,0,new Uint16Array([0,1,2,0]));
 const format=navigator.gpu.getPreferredCanvasFormat(),canvas=document.getElementById('gpuScene'),g=gpuReferenceMode?null:canvas.getContext('webgpu');if(!gpuReferenceMode){if(!g)throw new Error('GPUCanvasContext unavailable');g.configure({device:d,format,alphaMode:'opaque'});}
 const texture=d.createTexture({size:[64,64,1],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
 const pixels=d.createBuffer({size:16384,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
 const pipeline=f=>d.createRenderPipeline({layout:'auto',vertex:{module:render,entryPoint:'vs',buffers:[{arrayStride:8,attributes:[{shaderLocation:0,offset:0,format:'float32x2'}]}]},fragment:{module:render,entryPoint:'fs',targets:[{format:f}]},primitive:{topology:'triangle-list'}});
 const enc=d.createCommandEncoder(),p=enc.beginComputePass();p.setPipeline(cp);p.setBindGroup(0,group);p.dispatchWorkgroups(1);p.end();enc.copyBufferToBuffer(input,0,output,0,16);
 const tex=gpuReferenceMode?d.createTexture({size:[192,192,1],format,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC}):g.getCurrentTexture(),same=gpuReferenceMode?null:tex===g.getCurrentTexture();
 const staging=gpuReferenceMode?d.createBuffer({size:192*192*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}):null;
 const draw=(view,format)=>{const pass=enc.beginRenderPass({colorAttachments:[{view,loadOp:'clear',storeOp:'store',clearValue:{r:0.05,g:0.10,b:0.15,a:1}}]});pass.setPipeline(pipeline(format));pass.setVertexBuffer(0,v);pass.setIndexBuffer(idx,'uint16');pass.drawIndexed(3);pass.end();};
 draw(texture.createView(),'rgba8unorm');draw(tex.createView(),format);enc.copyTextureToBuffer({texture},{buffer:pixels,bytesPerRow:256},[64,64,1]);
 if(staging)enc.copyTextureToBuffer({texture:tex},{buffer:staging,bytesPerRow:768},[192,192,1]);
 gpuStage='submit';d.queue.submit([enc.finish()]);gpuStage='queue';await d.queue.onSubmittedWorkDone();gpuStage='validation';const errors=await d.popErrorScope();gpuValidation=errors?.message??null;if(errors)throw new Error(gpuValidation);gpuStage='compute map';await output.mapAsync(GPUMapMode.READ);const values=Array.from(new Uint32Array(output.getMappedRange()));output.unmap();
 gpuStage='texture map';await pixels.mapAsync(GPUMapMode.READ);const data=new Uint8ClampedArray(pixels.getMappedRange()).slice();pixels.unmap();
 if(staging){gpuStage='native presentation map';await staging.mapAsync(GPUMapMode.READ);const frame=new Uint8ClampedArray(staging.getMappedRange()).slice();staging.unmap();if(format==='bgra8unorm')for(let i=0;i<frame.length;i+=4){const b=frame[i];frame[i]=frame[i+2];frame[i+2]=b;}canvas.getContext('2d').putImageData(new ImageData(frame,192,192),0,0);staging.destroy();tex.destroy();}
 const ctx=document.getElementById('readback').getContext('2d');ctx.putImageData(new ImageData(data,64,64),0,0);
 const sample=(x,y)=>Array.from(data.slice((y*64+x)*4,(y*64+x)*4+4));gpuStage='shader info';const shaderInfo=await render.getCompilationInfo();
 gpuChecks={values,center:sample(32,32),corner:sample(0,0),same,modeLock:gpuReferenceMode?null:canvas.getContext('2d')===null,validation:errors?.message??null,shaderErrors:shaderInfo.messages.filter(m=>m.type==='error').length,format};
})().catch(e=>{gpuFailure=gpuStage+': '+String(e?.name)+': '+String(e?.message)+'\n'+String(e?.stack??'');});
