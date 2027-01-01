/* Dedicated opt-in host transport, never loaded by guest scripts. */
self.onmessage=async ({data})=>{
  self.onmessage=null;
  try{
    importScripts('wisp-wasm-exec.js');
    const go=new Go();
    const bytes=await (await fetch('wisp.wasm',{credentials:'same-origin'})).arrayBuffer();
    const {instance}=await WebAssembly.instantiate(bytes,go.importObject);
    go.run(instance).catch(()=>self.postMessage({error:'WISP: ejecución interrumpida'}));
    if(self.auroraWispVersion!==5||typeof self.auroraWispRequest!=='function')throw new Error('bridge unavailable');
    self.auroraWispRequest(data.relay,data.url,data.method,data.body,data.mode,data.hosts,data.userAgent,data.formOrigin,data.trusted===true,data.contentType??'',data.bodyPresent===true,(error,result)=>{
      if(error)self.postMessage({error:String(error)});
      else self.postMessage({result},[result.body.buffer]);
    });
  }catch{self.postMessage({error:'WISP: módulo no disponible'});}
};
