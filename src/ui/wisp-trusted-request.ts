import type { WispNetworkBackend } from '../engine/wisp-network';

const METHODS=['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'];
const TYPES=['text/plain; charset=utf-8','application/json','application/x-www-form-urlencoded'];
const PREVIEW_BYTES=8192;

/** Developer utility only; no guest receives this host capability. No automatic
 * redirect, repeated request, stored body or arbitrary credential headers. */
export function installWispTrustedRequest(backend:WispNetworkBackend):void{
 const header=document.querySelector('.topbar');if(!header)return;
 const open=document.createElement('button');open.type='button';open.className='ghost';open.id='wisp-http-test';open.textContent='Solicitudes HTTP de prueba…';header.append(open);
 const dialog=document.createElement('dialog');dialog.id='wisp-http-test-dialog';dialog.setAttribute('aria-labelledby','wisp-http-heading');
 const heading=document.createElement('h2');heading.id='wisp-http-heading';heading.textContent='Solicitudes HTTP de prueba';
 const explanation=document.createElement('p');explanation.textContent='Envío explícito por WISP a hosts HTTPS autorizados. Herramienta de prueba del anfitrión, no Fetch de la página ni navegación. No acepta credenciales, cookies ni cabeceras arbitrarias. No sigue redirecciones ni repite solicitudes; PUT, PATCH, POST y DELETE pueden modificar datos del destino.';
 const form=document.createElement('form');form.method='dialog';
 const methodLabel=document.createElement('label');methodLabel.textContent='Método ';
 const method=document.createElement('select');method.id='wisp-http-method';
 for(const item of METHODS){const option=document.createElement('option');option.value=item;option.textContent=item;method.append(option);}methodLabel.append(method);
 const urlLabel=document.createElement('label');urlLabel.textContent='URL HTTPS autorizada ';
 const url=document.createElement('input');url.id='wisp-http-url';url.type='url';url.required=true;url.placeholder='https://example.com/resource';url.autocomplete='off';urlLabel.append(url);
 const sendBodyLabel=document.createElement('label'),sendBody=document.createElement('input');sendBody.id='wisp-http-send-body';sendBody.type='checkbox';
 sendBodyLabel.append(sendBody,' Enviar cuerpo de solicitud (máx. 64 KiB)');
 const typeLabel=document.createElement('label');typeLabel.textContent='Content-Type ';
 const type=document.createElement('select');type.id='wisp-http-content-type';
 for(const item of TYPES){const option=document.createElement('option');option.value=item;option.textContent=item;type.append(option);}typeLabel.append(type);
 const bodyLabel=document.createElement('label');bodyLabel.textContent='Cuerpo ';
 const body=document.createElement('textarea');body.id='wisp-http-body';body.rows=4;body.maxLength=65536;body.spellcheck=false;bodyLabel.append(body);
 const consentLabel=document.createElement('label'),consent=document.createElement('input');consent.id='wisp-http-consent';consent.type='checkbox';consent.required=true;
 consentLabel.append(consent,' Confirmo enviar una sola solicitud al destino indicado. No se enviará de nuevo automáticamente.');
 const status=document.createElement('p');status.id='wisp-http-status';status.setAttribute('role','status');
 const output=document.createElement('pre');output.id='wisp-http-output';output.tabIndex=0;output.setAttribute('aria-label','Respuesta HTTP de prueba');
 const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost';cancel.id='wisp-http-cancel';cancel.textContent='Cerrar';
 const submit=document.createElement('button');submit.type='submit';submit.className='primary';submit.id='wisp-http-send';submit.textContent='Enviar una vez';
 form.append(methodLabel,urlLabel,sendBodyLabel,typeLabel,bodyLabel,consentLabel,status,cancel,submit,output);dialog.append(heading,explanation,form);document.body.append(dialog);
 let active:AbortController|null=null;
 function adjust(){
  const canBody=!['GET','HEAD'].includes(method.value);
  if(!canBody)sendBody.checked=false;
  sendBody.disabled=!canBody||!!active;type.disabled=!sendBody.checked||!!active;body.disabled=!sendBody.checked||!!active;
  method.disabled=!!active;url.disabled=!!active;consent.disabled=!!active;submit.disabled=!!active;
  cancel.textContent=active?'Cancelar solicitud':'Cerrar';
 }
 function reset(){
  active?.abort();active=null;method.value='GET';url.value='';body.value='';sendBody.checked=false;type.value=TYPES[0];consent.checked=false;status.textContent='';output.textContent='';adjust();
 }
 for(const control of [method,url,sendBody,type,body])control.addEventListener('input',()=>{consent.checked=false;adjust();});
 open.addEventListener('click',()=>{reset();dialog.showModal();});
 dialog.addEventListener('close',reset);
 cancel.addEventListener('click',()=>{if(active){active.abort();return;}dialog.close();});
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(active||!form.reportValidity())return;
  const controller=new AbortController();active=controller;
  const request={url:url.value.trim(),method:method.value,body:sendBody.checked?body.value:null,contentType:sendBody.checked?type.value:'',signal:controller.signal};
  // No persisted request body or consent. Another submission requires a new
  // explicit checkbox activation, and typed data is consumed once.
  body.value='';consent.checked=false;output.textContent='';status.textContent='Enviando una vez…';adjust();
  try{
    const response=await backend.requestTrustedHttp(request);
    if(active!==controller||controller.signal.aborted)return;
    const bytes=typeof response.body==='string'?new TextEncoder().encode(response.body):response.body;
    const contentType=response.headers['content-type']??'';
    const metadata=[`HTTP ${response.status} ${response.statusText}`,`Tipo: ${contentType.slice(0,200)||'sin especificar'}`,`Cuerpo recibido: ${bytes.byteLength} bytes`];
    if(response.headers.allow)metadata.push('Allow: '+response.headers.allow.slice(0,200));
    if(response.headers['retry-after'])metadata.push('Retry-After: '+response.headers['retry-after'].slice(0,100));
    if(response.headers.location){
      try{
        const target=new URL(response.headers.location,response.url);
        target.username='';target.password='';target.search='';target.hash='';
        metadata.push('Location (sin credenciales/parámetros): '+target.href.slice(0,500));
      }catch{metadata.push('Location: valor no mostrado');}
      metadata.push('No se siguió la redirección.');
    }
    const textual=/^(?:text\/|application\/(?:json|xml|[^;]+\+json|[^;]+\+xml))/i.test(contentType);
    const preview=textual?new TextDecoder().decode(bytes.slice(0,PREVIEW_BYTES)).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'�'):'[Vista de cuerpo binario no disponible]';
    output.textContent=metadata.join('\n')+'\n\n'+(bytes.byteLength?preview:'[Sin cuerpo]')+(textual&&bytes.byteLength>PREVIEW_BYTES?'\n[Vista limitada a 8 KiB]':'');
    status.textContent='Respuesta recibida; no se ha navegado ni ejecutado contenido.';
  }catch(error){
    if(active===controller)status.textContent=controller.signal.aborted?'Solicitud cancelada; no se reenviará.':error instanceof Error?error.message.slice(0,300):'Solicitud rechazada.';
  }finally{if(active===controller){active=null;adjust();}}
 });
 adjust();
}
