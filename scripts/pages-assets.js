// Project assets are immutable byte records. LocalStorage contains references only.
export const ASSET_DIR='__aurora_local_assets__';
export const MAX_ASSET=32*1024*1024, MAX_PROJECT=64*1024*1024, MAX_STORE=128*1024*1024, MAX_COUNT=128;
const ROOT=new URL('../',import.meta.url);
const dbName='aurora-playground-assets-v1:'+ROOT.pathname;
// Serialize byte admission/manifest publication with reclamation across tabs.
// Browser implementations without Web Locks still use the optimistic localStorage guard.
export function withAssetWorkspaceLock(callback){return navigator.locks?.request? navigator.locks.request(dbName,callback):callback();}
const types={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',avif:'image/avif',svg:'image/svg+xml',ico:'image/x-icon',mp4:'video/mp4',webm:'video/webm',ogg:'audio/ogg',ogv:'video/ogg',mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',aac:'audio/aac',flac:'audio/flac',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',otf:'font/otf',css:'text/css',json:'application/json',txt:'text/plain',csv:'text/plain',vtt:'text/vtt',lua:'text/plain',js:'text/plain',mjs:'text/plain',bin:'application/octet-stream',wasm:'application/wasm',m4s:'video/mp4',ts:'application/octet-stream'};
export function assetPath(raw){
 const path=String(raw).normalize('NFC');
 if(!path||path.length>240||/[\ud800-\udfff]/u.test(path)||/[\\%?#:\x00-\x1f\x7f]/u.test(path)||path.split('/').some(s=>!s||s==='.'||s==='..'||s===ASSET_DIR))throw Error('Ruta de recurso no válida.');
 return path;
}
export function assetType(path){const ext=path.split('.').pop().toLowerCase();return Object.prototype.hasOwnProperty.call(types,ext)?types[ext]:null;}
export function assetReference(path){return './'+ASSET_DIR+'/'+assetPath(path).split('/').map(encodeURIComponent).join('/');}
export function validAssets(entries){
 if(!Array.isArray(entries)||entries.length>MAX_COUNT)return false;
 try{return entries.every(a=>a&&typeof a.path==='string'&&assetPath(a.path)===a.path&&a.type===assetType(a.path)&&a.type&&/^[0-9a-f]{64}$/.test(a.sha)&&Number.isInteger(a.size)&&a.size>=0&&a.size<=MAX_ASSET)&&new Set(entries.map(a=>a.path)).size===entries.length&&entries.reduce((n,a)=>n+a.size,0)<=MAX_PROJECT;}catch{return false;}
}
export const cloneAssets=entries=>entries.map(({path,sha,size,type})=>({path,sha,size,type})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=()=>resolve();t.onabort=t.onerror=()=>reject(t.error||Error('No se pudo guardar el recurso.'));});
let dbPromise;
function database(){
 if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
  const open=indexedDB.open(dbName,1);
  open.onupgradeneeded=()=>{const db=open.result;db.createObjectStore('bytes',{keyPath:'sha'});db.createObjectStore('clients');};
  open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);open.onblocked=()=>reject(Error('Almacenamiento local bloqueado.'));
 }).catch(e=>{dbPromise=null;throw e;});
 return dbPromise;
}
export async function addAssets(files,existing,prefix=''){
 const items=Array.from(files);if(!items.length)return existing;
 if(items.length>MAX_COUNT)throw Error('Demasiados recursos.');
 prefix=prefix.trim();if(prefix)prefix=assetPath(prefix)+'/';
 const admitted=new Map(existing.map(a=>[a.path,a])),bytes=[];
 for(const file of items){
  const path=assetPath(prefix+(file.webkitRelativePath||file.name)),type=assetType(path);
  if(!type)throw Error('Tipo de recurso no admitido: '+path);
  if(file.size>MAX_ASSET)throw Error('Cada recurso admite hasta 32 MiB.');
  if(admitted.has(path))throw Error('Ya existe '+path+'; elimina el recurso anterior antes de sustituirlo.');
  const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  const sha=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  const record={path,type,size:file.size,sha};
  admitted.set(path,record);bytes.push({sha,size:file.size,blob:file});
  if(!validAssets([...admitted.values()]))throw Error('Límite por proyecto: 128 recursos / 64 MiB.');
 }
 const db=await database(),tx=db.transaction('bytes','readwrite'),finish=done(tx),store=tx.objectStore('bytes');
 try{
  // Read only key/size metadata through a cursor (not every asset's byte buffer).
  let total=0;const existingKeys=new Set();
  await new Promise((resolve,reject)=>{const cursor=store.openCursor();cursor.onerror=()=>reject(cursor.error);cursor.onsuccess=()=>{const c=cursor.result;if(!c){resolve();return;}total+=c.value.size;existingKeys.add(c.key);c.continue();};});
  for(const b of bytes)if(!existingKeys.has(b.sha)){total+=b.size;existingKeys.add(b.sha);if(total>MAX_STORE)throw Error('Límite de recursos locales: 128 MiB. Elimina borradores o recursos que no uses.');store.put(b);}
  await finish;
 }catch(error){try{tx.abort();}catch{}await finish.catch(()=>{});throw error;}
 return cloneAssets([...admitted.values()]);
}
let registration;
async function controller(){
 if(!navigator.serviceWorker)throw Error('Los recursos locales necesitan HTTPS o localhost.');
 if(!registration)registration=navigator.serviceWorker.register(new URL('pages-assets-sw.js',ROOT),{scope:ROOT.pathname}).catch(e=>{registration=null;throw e;});
 const reg=await registration;
 const matches=()=>navigator.serviceWorker.controller?.scriptURL===new URL('pages-assets-sw.js',ROOT).href;
 if(!matches())await new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{cleanup();reject(Error('No se pudo activar el servicio de recursos locales.'));},8000);
  const cleanup=()=>{clearTimeout(timeout);navigator.serviceWorker.removeEventListener('controllerchange',change);};
  const change=()=>{if(matches()){cleanup();resolve();}};
  navigator.serviceWorker.addEventListener('controllerchange',change);change();
 });
 return navigator.serviceWorker.controller;
}
async function message(worker,data){
 return new Promise((resolve,reject)=>{const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();reject(Error('El servicio de recursos no respondió.'));},8000);channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();e.data?.ok?resolve():reject(Error(e.data?.error||'Recursos locales no disponibles.'));};worker.postMessage(data,[channel.port2]);});
}
export async function bindAssets(entries){
 if(!entries.length&&!navigator.serviceWorker?.controller)return;
 const worker=await controller();await message(worker,{kind:'bind',entries});
}
export async function collectAssets(live){
 if(!registration&&!navigator.serviceWorker?.controller)return;
 const worker=await controller();await message(worker,{kind:'collect',live:[...new Set(live)]});
}
