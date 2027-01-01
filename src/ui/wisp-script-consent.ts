import type { RenderEngine } from '../engine/engine';
import type { Document as GuestDocument } from '../engine/dom/nodes';
import type { WispNetworkBackend } from '../engine/wisp-network';
import { runWispClassicExperiment } from '../engine/js/wisp-experiment';

/** One approval authorizes one explicit reload of this exact HTTPS URL only.
 * No persisted permission, no full-runtime switch, no automatic next-page JS. */
export function installWispScriptConsent(engine:RenderEngine,backend:WispNetworkBackend):void{
 const header=document.querySelector('.topbar');if(!header)return;
 const button=document.createElement('button');button.type='button';button.className='ghost';button.id='wisp-script-experiment';
 button.textContent='JS WISP…';button.title='Experimento de JavaScript clásico limitado';
 const dialog=document.createElement('dialog');dialog.id='wisp-script-dialog';dialog.setAttribute('aria-labelledby','wisp-script-heading');
 const title=document.createElement('h2');title.id='wisp-script-heading';title.textContent='JavaScript experimental (una recarga)';
 const urlText=document.createElement('p');urlText.id='wisp-script-url';
 const help=document.createElement('p');help.textContent='Solo scripts clásicos síncronos de esta URL, con lectura/escritura de texto DOM limitada. No es el runtime web completo: sin fetch, XHR, Worker, temporizadores, almacenamiento, eventos, módulos ni scripts de otro origen. Se respetan restricciones CSP de forma conservadora. No se ejecuta en el DOM anfitrión.';
 const form=document.createElement('form');form.method='dialog';
 const label=document.createElement('label'),consent=document.createElement('input');consent.type='checkbox';consent.required=true;consent.id='wisp-script-consent';
 label.append(consent,' Autorizo ejecutar estos scripts limitados una vez tras recargar exactamente esta página.');
 const status=document.createElement('p');status.id='wisp-script-status';status.setAttribute('role','status');
 const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost';cancel.textContent='Cancelar';cancel.addEventListener('click',()=>dialog.close());
 const run=document.createElement('button');run.type='submit';run.className='primary';run.id='wisp-script-run';run.textContent='Autorizar y recargar una vez';
 const clear=document.createElement('button');clear.type='button';clear.className='ghost';clear.id='wisp-script-disable';clear.textContent='Volver a estático';clear.hidden=true;
 form.append(label,status,cancel,clear,run);dialog.append(title,urlText,help,form);document.body.append(dialog);header.append(button);
 let shownDocument:GuestDocument|null=null,shownUrl='',executedDocument:GuestDocument|null=null,active:AbortController|null=null;
 function eligible():boolean{
  try{const u=new URL(engine.currentUrl);return engine.ready&&!engine.documentRequiresRepost&&u.protocol==='https:'&&u.origin!==location.origin&&!u.username&&!u.password&&!u.port;}
  catch{return false;}
 }
 function update(){
  const activeDocument=!!executedDocument&&executedDocument===engine.document;
  button.textContent=activeDocument?'JS WISP (ensayo)':'JS WISP…';
  button.disabled=!eligible();
  button.title=eligible()?'Experimento de JavaScript clásico limitado':'Requiere documento HTTPS remoto cargado por WISP que permita una recarga GET';
  clear.hidden=!activeDocument&&!active;
 }
 button.addEventListener('click',()=>{
  if(!eligible())return;
  shownDocument=engine.document;shownUrl=engine.currentUrl;urlText.textContent='URL autorizada: '+shownUrl;
  consent.checked=false;status.textContent=executedDocument===engine.document?'Experimento ya realizado en este documento; consulta el resultado en la consola.':'Desactivado por defecto. Autoriza solo la siguiente recarga.';
  update();dialog.showModal();
 });
 form.addEventListener('submit',event=>{
  event.preventDefault();if(!form.reportValidity()||!eligible()||engine.document!==shownDocument||engine.currentUrl!==shownUrl)return;
  const authorizedUrl=shownUrl;consent.checked=false;dialog.close();
  active?.abort();const controller=new AbortController();active=controller;executedDocument=null;update();
  // loadUrl verifies its exact navigation generation before invoking this host
  // callback. Redirects do not inherit the one-shot permission.
  void engine.loadUrl(authorizedUrl,{
   signal:controller.signal,
   onDocumentLoaded:async(response,document,isCurrent)=>{
    if(active!==controller||!isCurrent()||response.url!==authorizedUrl||engine.currentUrl!==authorizedUrl){
      if(isCurrent())engine.log('[WISP JS] Cambio de URL: autorización revocada.','warn','engine');return;
    }
    executedDocument=document;
    const result=await runWispClassicExperiment(engine,backend,response,document,isCurrent,controller.signal);
    if(isCurrent()&&active===controller){
      engine.log('[WISP JS] '+result.reason+' · '+result.executed+' ejecutados, '+result.skipped+' omitidos, '+result.errors+' errores.','info','engine');
      status.textContent=result.reason;update();
    }
   },
  }).finally(()=>{if(active===controller){active=null;update();}});
 });
 clear.addEventListener('click',()=>{
  dialog.close();active?.abort();active=null;executedDocument=null;
  if(eligible())void engine.loadUrl(engine.currentUrl);
  update();
 });
 engine.on('ready',()=>{
  if(executedDocument!==engine.document)executedDocument=null;
  // A normal navigation does not carry an approval. The generation lease
  // makes any unfinished previous experiment inert.
  if(dialog.open&&engine.document!==shownDocument){dialog.close();consent.checked=false;}
  update();
 });
 engine.on('load-error',update);update();
}
