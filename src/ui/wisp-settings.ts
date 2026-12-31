import { WispNetworkBackend, validateWispSettings, type WispSettings } from '../engine/wisp-network';

const KEY='aurora/experimental-wisp-session-v1';
// Suggested endpoint only: no activation, allowlist or network request is implied.
const DEFAULT_RELAY='wss://wisp.dolci-vita.link/wisp-general/';
export function readWispSettings():WispSettings|null {
  try{
    const raw=sessionStorage.getItem(KEY);
    return raw?validateWispSettings(JSON.parse(raw)):null;
  }catch{return null;}
}
export function installWispSettings(active:WispSettings|null):void {
  const header=document.querySelector('.topbar');
  if(!header)return;
  const toggle=document.createElement('button');
  toggle.className='ghost';toggle.type='button';toggle.id='wisp-settings';
  toggle.textContent=active?'Red WISP (activa)':'Red WISP…';
  toggle.title='Transporte experimental para navegación estática';
  header.append(toggle);
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-labelledby','wisp-heading');
  dialog.style.cssText='max-width:min(520px,90vw);background:#222;border:1px solid #666;color:white;padding:18px;border-radius:10px';
  const heading=document.createElement('h2');heading.id='wisp-heading';heading.textContent='Transporte WISP experimental';
  const explain=document.createElement('p');explain.textContent='Solo un relay propio autorizado; WSS y TLS del destino se verifican por separado. Aurora no envía cookies ni contraseñas; los scripts de todas las páginas y las fuentes remotas se desconectan durante esta sesión. Las referencias del navegador anfitrión conservan sus restricciones.';
  const form=document.createElement('form');form.method='dialog';
  const label=document.createElement('label');label.textContent='Relay WSS autorizado ';
  const relay=document.createElement('input');relay.id='wisp-relay';relay.type='url';relay.required=true;relay.placeholder='wss://relay.example/wisp-general/';relay.value=active?.relay??DEFAULT_RELAY;relay.style.cssText='display:block;width:100%;margin:6px 0';
  label.append(relay);
  const hostsLabel=document.createElement('label');hostsLabel.textContent='Hosts HTTPS permitidos (separados por comas) ';
  const hosts=document.createElement('input');hosts.id='wisp-hosts';hosts.required=true;hosts.placeholder='example.com, static.example.com';hosts.value=active?.hosts.join(', ')??'';hosts.style.cssText='display:block;width:100%;margin:6px 0';hostsLabel.append(hosts);
  const consentLabel=document.createElement('label');
  const consent=document.createElement('input');consent.id='wisp-consent';consent.type='checkbox';consent.required=true;
  consentLabel.append(consent,' Confío en este relay y autorizo estos destinos; el relay debe tener su propio control de acceso.');
  const status=document.createElement('p');status.id='wisp-status';status.setAttribute('role','status');
  status.textContent=active?'WISP activo solo en esta pestaña.':'WISP desactivado; las peticiones conservan el transporte normal.';
  const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost';cancel.textContent='Cancelar';cancel.addEventListener('click',()=>dialog.close());
  const submit=document.createElement('button');submit.type='submit';submit.id='wisp-enable';submit.className='primary';submit.textContent='Activar en esta pestaña';
  const disable=document.createElement('button');disable.type='button';disable.id='wisp-disable';disable.className='ghost';disable.textContent='Desactivar y recargar';disable.hidden=!active;
  disable.addEventListener('click',()=>{sessionStorage.removeItem(KEY);location.reload();});
  form.append(label,hostsLabel,consentLabel,status,cancel,disable,submit);
  dialog.append(heading,explain,form);document.body.append(dialog);
  toggle.addEventListener('click',()=>{consent.checked=false;dialog.showModal();});
  form.addEventListener('submit',async(event)=>{
    event.preventDefault();if(!form.reportValidity())return;
    submit.disabled=true;
    try{
      const cfg=validateWispSettings({relay:relay.value.trim(),hosts:hosts.value.split(',').map(v=>v.trim())});
      // The asset is present only in a qualified opt-in WISP build.
      const probe=await fetch(new URL('assets/wisp-worker.js',location.href),{credentials:'same-origin',cache:'no-store'});
      if(!probe.ok||!(probe.headers.get('content-type')??'').includes('javascript'))throw new Error('Esta compilación no incluye el módulo WISP');
      sessionStorage.setItem(KEY,JSON.stringify(cfg));
      location.reload();
    }catch(error){status.textContent=error instanceof Error?error.message:'No se pudo activar WISP';submit.disabled=false;}
  });
}
export function makeWispBackend(settings:WispSettings|null){
  return settings?new WispNetworkBackend(settings):undefined;
}
