import type {QuickJSContext,QuickJSHandle} from 'quickjs-emscripten-core';
// Only unencrypted capability queries: no permission, device, EME, or
// decoder object is exposed across the guest boundary.
export function installMediaCapabilities(ctx:QuickJSContext,nav:QuickJSHandle,pump:()=>void){
 const native=globalThis.navigator?.mediaCapabilities;
 if(!native)return;
 const obj=ctx.newObject();
 for(const method of ['decodingInfo','encodingInfo'] as const){
  if(typeof native[method]!=='function')continue;
  const host=ctx.newFunction(method,(cfg)=>{
   const promise=ctx.newPromise();
   let task:Promise<MediaCapabilitiesInfo>;
   try{
    const source=ctx.dump(cfg);const packed=JSON.stringify(source);
    if(!packed||packed.length>8192||!source||typeof source!=='object')throw new TypeError('Media configuration required');
    if('keySystemConfiguration' in source)throw new DOMException('Encrypted media not exposed','NotSupportedError');
    const clean:any={type:source.type};
    for(const k of ['audio','video'])if(source[k]!==undefined){
     if(!source[k]||typeof source[k]!=='object')throw new TypeError('Invalid media configuration');
     const c:any={};for(const field of ['contentType','channels','bitrate','samplerate','width','height','framerate','spatialRendering','hdrMetadataType','colorGamut','transferFunction','scalabilityMode'])if(source[k][field]!==undefined)c[field]=source[k][field];
     clean[k]=c;
    }
    task=method==='decodingInfo'?native.decodingInfo(clean):native.encodingInfo(clean);
   }catch(e){task=Promise.reject(e)}
   void task.then(value=>{
    if(!ctx.alive)return;const result=ctx.newObject();
    for(const k of ['supported','smooth','powerEfficient'] as const)ctx.setProp(result,k,value[k]?ctx.true:ctx.false);
    promise.resolve(result);result.dispose();pump();
   },e=>{
    if(!ctx.alive)return;const err=ctx.newError(e?.message||String(e)),name=ctx.newString(e?.name||'Error');ctx.setProp(err,'name',name);name.dispose();promise.reject(err);err.dispose();pump();
   });
   return promise.handle;
  });
  ctx.setProp(obj,method,host);host.dispose();
 }
 ctx.setProp(nav,'mediaCapabilities',obj);obj.dispose();
}
