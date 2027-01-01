import { WispNetworkBackend, normalizeWispHost, validateWispSettings, type WispSettings, type WispUserAgent } from '../engine/wisp-network';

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
  // Present only on Pages builds that actually ship the separate opaque-frame lab.
  if(document.body.dataset.auroraHostedWisp){
    const lab=document.createElement('a');lab.className='ghost';lab.id='wisp-hosted-link';
    lab.href=new URL(document.body.dataset.auroraHostedWisp,location.href).href;
    lab.target='_blank';lab.rel='noopener noreferrer';lab.textContent='JS/Lua WISP aislado ↗';
    lab.title='Laboratorio experimental separado; requiere autorización después de cargar la página';header.append(lab);
  }
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-labelledby','wisp-heading');
  dialog.id='wisp-settings-dialog';
  const heading=document.createElement('h2');heading.id='wisp-heading';heading.textContent='Transporte WISP experimental';
  const explain=document.createElement('p');explain.textContent='Solo un relay propio autorizado; WSS y TLS del destino se verifican por separado. Aurora no envía cookies ni contraseñas; esta vista conserva el modo estático y el experimento clásico limitado; el laboratorio separado permite autorizar JS/Lua en un marco aislado. Las fuentes remotas se desconectan durante esta sesión. Las referencias del navegador anfitrión conservan sus restricciones.';
  const form=document.createElement('form');form.method='dialog';
  const label=document.createElement('label');label.textContent='Relay WSS autorizado ';
  const relay=document.createElement('input');relay.id='wisp-relay';relay.type='url';relay.required=true;relay.placeholder='wss://relay.example/wisp-general/';relay.value=active?.relay??DEFAULT_RELAY;
  label.append(relay);
  const publicLabel=document.createElement('label');
  const publicMode=document.createElement('input');publicMode.id='wisp-public-hosts';publicMode.type='checkbox';publicMode.checked=active?.mode==='public';
  publicMode.setAttribute('aria-describedby','wisp-hosts-help');
  publicLabel.append(publicMode,' Todos los hosts HTTPS públicos (opcional)');
  const hostsLabel=document.createElement('label');hostsLabel.textContent='Hosts HTTPS permitidos (separados por comas) ';
  const hosts=document.createElement('input');hosts.id='wisp-hosts';hosts.required=true;hosts.placeholder='example.com, static.example.com';hosts.value=active?.hosts.join(', ')??'';hostsLabel.append(hosts);hosts.setAttribute('aria-describedby','wisp-hosts-help');
  const hostHelp=document.createElement('p');hostHelp.id='wisp-hosts-help';hostHelp.setAttribute('aria-live','polite');
  const parseHosts=()=>[...new Set(hosts.value.split(',').map(v=>v.trim()).filter(Boolean).map(normalizeWispHost))];
  let retainedHosts=active?.hosts??[];
  const updateHosts=()=>{
    hosts.disabled=publicMode.checked;hosts.required=!publicMode.checked;
    hosts.setAttribute('aria-invalid','false');
    if(publicMode.checked){
      hostHelp.textContent='Lista desactivada: se conservan los hosts exactos válidos. El relay debe verificar que todas las IP resueltas sean públicas y enrutables. Solo HTTPS 443; sin IP literales ni dominios locales/reservados.';return;
    }
    try{
      const next=parseHosts();if(next.length>16)throw new Error('Máximo 16 hosts');retainedHosts=next;
      hostHelp.textContent=next.length?'Se autorizarán únicamente: '+next.join(', '):'Pega un nombre DNS, host/ruta o URL HTTPS. Se autoriza solo el host, no la ruta. Máximo 16.';
    }catch(error){hosts.setAttribute('aria-invalid','true');hostHelp.textContent=error instanceof Error?error.message:'Host no válido';}
  };
  hosts.addEventListener('input',updateHosts);
  hosts.addEventListener('change',()=>{try{const next=parseHosts();if(next.length<=16)hosts.value=next.join(', ');}catch{}updateHosts();});
  const uaLabel=document.createElement('label');uaLabel.textContent='Perfil User-Agent (solo cabecera HTTP) ';
  const ua=document.createElement('select');ua.id='wisp-user-agent';
  for(const [value,text] of [['aurora','Aurora (predeterminado)'],['firefox-compatible','Compatible con Firefox (experimental)']]){
    const option=document.createElement('option');option.value=value;option.textContent=text;ua.append(option);
  }
  ua.value=active?.userAgent??'aurora';uaLabel.append(ua);
  const uaHelp=document.createElement('p');uaHelp.id='wisp-ua-help';uaHelp.textContent='Solo cambia la cabecera HTTP declarada para comparar renderizado; Aurora no convierte su motor en Firefox ni modifica huellas del navegador.';
  ua.setAttribute('aria-describedby','wisp-ua-help');
  const consentLabel=document.createElement('label');
  const consent=document.createElement('input');consent.id='wisp-consent';consent.type='checkbox';consent.required=true;
  const consentText=document.createTextNode('');consentLabel.append(consent,consentText);
  const updateConsent=()=>{consentText.data=publicMode.checked?' Confío en este relay y autorizo todos los destinos HTTPS públicos; el relay debe verificar las IP resueltas y controlar el acceso.':' Confío en este relay y autorizo estos destinos; el relay debe tener su propio control de acceso.';};
  publicMode.addEventListener('change',()=>{consent.checked=false;updateHosts();updateConsent();});
  updateHosts();updateConsent();
  const status=document.createElement('p');status.id='wisp-status';status.setAttribute('role','status');
  status.textContent=active?(active.mode==='public'?'WISP activo para todos los hosts públicos, solo en esta pestaña.':'WISP activo para hosts exactos, solo en esta pestaña.'):'WISP desactivado; las peticiones conservan el transporte normal.';
  const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost';cancel.textContent='Cancelar';cancel.addEventListener('click',()=>dialog.close());
  const submit=document.createElement('button');submit.type='submit';submit.id='wisp-enable';submit.className='primary';submit.textContent='Activar en esta pestaña';
  const disable=document.createElement('button');disable.type='button';disable.id='wisp-disable';disable.className='ghost';disable.textContent='Desactivar y recargar';disable.hidden=!active;
  disable.addEventListener('click',()=>{sessionStorage.removeItem(KEY);location.reload();});
  form.append(label,publicLabel,hostsLabel,hostHelp,uaLabel,uaHelp,consentLabel,status,cancel,disable,submit);
  dialog.append(heading,explain,form);document.body.append(dialog);
  toggle.addEventListener('click',()=>{consent.checked=false;dialog.showModal();});
  form.addEventListener('submit',async(event)=>{
    event.preventDefault();if(!form.reportValidity())return;
    submit.disabled=true;
    try{
      const cfg=validateWispSettings({relay:relay.value.trim(),hosts:publicMode.checked?retainedHosts:parseHosts(),mode:publicMode.checked?'public':'exact',userAgent:ua.value as WispUserAgent});
      hosts.value=cfg.hosts.join(', ');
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
