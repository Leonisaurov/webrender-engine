// One lazily initialized dedicated module worker per Playground host document.
// The converter itself is synchronous CPU work *inside the worker*. A canceled
// conversion terminates that worker; no in-flight result can reach a new owner.
export function createConverterClient(makeWorker,{timeoutMs=5000}={}){
  let worker=null,ready=false,pending=null,sequence=0;
  function retire(){
    const old=worker;worker=null;ready=false;
    if(old){old.onmessage=null;old.onerror=null;old.onmessageerror=null;old.terminate();}
  }
  function settle(job,error,data,retireWorker=false){
    if(pending!==job)return;
    pending=null;clearTimeout(job.timer);
    if(retireWorker)retire();
    if(error)job.reject(error);else job.resolve(data);
  }
  function send(job,type){
    if(pending!==job||worker!==job.worker)return;
    try{job.stage=type;job.worker.postMessage(type==='init'?{type,requestId:job.id}:{...job.payload,type,requestId:job.id});}
    catch{settle(job,new Error('No se pudo enviar la conversión.'),null,true);}
  }
  function beginWorker(){
    const created=makeWorker();worker=created;ready=false;
    created.onmessage=event=>{
      const job=pending,data=event.data;
      if(!job||worker!==created||job.worker!==created||data?.requestId!==job.id)return;
      if(job.stage==='init'&&data.type==='ready'){ready=true;send(job,'convert');return;}
      if(job.stage==='convert'&&data.type==='result'){settle(job,null,data);return;}
      settle(job,new Error('Respuesta inesperada del conversor; original intacto.'),null,true);
    };
    created.onerror=()=>{
      if(worker!==created)return;
      if(pending)settle(pending,new Error('No se pudo iniciar el conversor.'),null,true);
      else retire();
    };
    created.onmessageerror=()=>{
      if(worker!==created)return;
      if(pending)settle(pending,new Error('Respuesta ilegible del conversor; original intacto.'),null,true);
      else retire();
    };
    return created;
  }
  function request(payload){
    if(pending)return Promise.reject(new Error('Ya hay una conversión en curso.'));
    return new Promise((resolve,reject)=>{
      let current;
      try{current=worker??beginWorker();}catch{retire();reject(new Error('No se pudo iniciar el conversor.'));return;}
      const job={id:++sequence,worker:current,payload,resolve,reject,stage:'',timer:null};
      pending=job;
      job.timer=setTimeout(()=>settle(job,new Error('Tiempo de conversión agotado.'),null,true),timeoutMs);
      send(job,ready?'convert':'init');
    });
  }
  function cancel(message='Conversión cancelada. Original intacto.'){
    if(pending)settle(pending,new Error(message),null,true);
  }
  function dispose(){cancel();retire();}
  return {request,cancel,dispose};
}
