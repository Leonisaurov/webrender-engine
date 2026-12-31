// Narrow virtual resource route. No caching/proxying of normal HTTP requests.
const ROOT=new URL(self.registration.scope), MARKER='__aurora_local_assets__';
const dbName='aurora-playground-assets-v1:'+ROOT.pathname;
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=()=>resolve();t.onabort=t.onerror=()=>reject(t.error);});
let dbPromise;
function database(){
 return dbPromise??=(new Promise((resolve,reject)=>{
  const open=indexedDB.open(dbName,1);
  open.onupgradeneeded=()=>{const db=open.result;db.createObjectStore('bytes',{keyPath:'sha'});db.createObjectStore('clients');};
  open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);open.onblocked=()=>reject(Error('DB blocked'));
 })).catch(e=>{dbPromise=null;throw e;});
}
function validPath(p){return typeof p==='string'&&p.length>0&&p.length<=240&&!/[\ud800-\udfff]/u.test(p)&&!/[\\%?#:\x00-\x1f\x7f]/u.test(p)&&p.split('/').every(s=>s&&s!=='.'&&s!=='..'&&s!==MARKER);}
const playground=client=>client?.type==='window'&&new URL(client.url).origin===ROOT.origin&&new URL(client.url).pathname===ROOT.pathname+'playground.html';
const validEntry=a=>a&&validPath(a.path)&&/^[0-9a-f]{64}$/.test(a.sha)&&Number.isInteger(a.size)&&a.size>=0&&a.size<=32*1024*1024&&typeof a.type==='string'&&/^(?:image\/(?:png|jpeg|gif|webp|avif|svg\+xml|x-icon)|video\/(?:mp4|webm|ogg)|audio\/(?:ogg|mpeg|wav|mp4|aac|flac)|font\/(?:woff2?|ttf|otf)|text\/(?:css|plain|vtt)|application\/(?:json|octet-stream|wasm))$/.test(a.type);
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('message',event=>{
 const port=event.ports[0];if(!port||!playground(event.source))return;
 event.waitUntil((async()=>{
  try{
   const data=event.data,db=await database();
   if(data.kind==='bind'){
    if(!Array.isArray(data.entries)||data.entries.length>128||!data.entries.every(validEntry)||new Set(data.entries.map(a=>a.path)).size!==data.entries.length||data.entries.reduce((n,a)=>n+a.size,0)>64*1024*1024)throw Error('Manifiesto de recursos no válido.');
    const tx=db.transaction(['bytes','clients'],'readwrite'),finish=done(tx),store=tx.objectStore('bytes');
    try{
     for(const a of data.entries){const rec=await request(store.get(a.sha));if(!rec||rec.size!==a.size||rec.blob.size!==a.size)throw Error('Falta el recurso local '+a.path+'. Quítalo del proyecto y vuelve a añadirlo.');}
     tx.objectStore('clients').put(data.entries,event.source.id);await finish;
    }catch(e){try{tx.abort();}catch{}await finish.catch(()=>{});throw e;}
   }else if(data.kind==='collect'){
    // Do not reclaim any content while another Playground tab may be making
    // edits against a different local draft snapshot.
    const liveClients=(await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(playground);
    const ids=new Set(liveClients.map(c=>c.id));
    const tx=db.transaction(['bytes','clients'],'readwrite'),finish=done(tx);
    const bindings=tx.objectStore('clients'),keys=await request(bindings.getAllKeys());
    const keep=new Set(Array.isArray(data.live)?data.live.filter(k=>/^[0-9a-f]{64}$/.test(k)):[]);
    for(const id of keys){
     if(!ids.has(id)){bindings.delete(id);continue;}
     for(const a of await request(bindings.get(id))??[])keep.add(a.sha);
    }
    if(liveClients.length===1){
     const bytes=tx.objectStore('bytes');
     await new Promise((resolve,reject)=>{const r=bytes.openKeyCursor();r.onerror=()=>reject(r.error);r.onsuccess=()=>{const c=r.result;if(!c){resolve();return;}if(!keep.has(c.key))bytes.delete(c.key);c.continue();};});
    }
    await finish;
   }else throw Error('Operación de recursos desconocida.');
   port.postMessage({ok:true});
  }catch(e){port.postMessage({ok:false,error:e?.message||'Error de recursos locales.'});}
 })());
});
const headers=(type,size)=>({'Content-Type':type,'Content-Length':String(size),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'",'Cross-Origin-Resource-Policy':'same-origin','Accept-Ranges':'bytes'});
const fail=status=>new Response(null,{status,headers:headers('text/plain',0)});
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(url.origin!==ROOT.origin||!url.pathname.startsWith(ROOT.pathname))return;
 const relative=url.pathname.slice(ROOT.pathname.length),marker=relative.split('/').indexOf(MARKER);
 if(marker<0)return;
 event.respondWith((async()=>{
  try{
   // Uploaded content is not a navigable site or host script. Only a guest
   // request (or image/media/font decoder) originating at the Playground.
   if(!event.clientId||!playground(await self.clients.get(event.clientId))||event.request.mode==='navigate'||['document','iframe','script','worker','sharedworker','serviceworker','style','object','embed'].includes(event.request.destination))return fail(403);
   if(!['GET','HEAD'].includes(event.request.method))return fail(405);
   const path=relative.split('/').slice(marker+1).map(decodeURIComponent).join('/');
   if(!validPath(path)||relative.split('/').slice(marker+1).some(s=>/%2f|%5c/i.test(s)))return fail(400);
   const db=await database(),tx=db.transaction(['clients','bytes'],'readonly');
   const entries=await request(tx.objectStore('clients').get(event.clientId)),asset=entries?.find(a=>a.path===path);
   if(!asset)return fail(404);
   const record=await request(tx.objectStore('bytes').get(asset.sha));
   if(!record)return fail(404);
   const type=asset.type,size=record.blob.size,range=event.request.headers.get('range');
   if(range&&event.request.method==='GET'){
    const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||(!m[1]&&!m[2])||size===0)return new Response(null,{status:416,headers:{...headers(type,0),'Content-Range':'bytes */'+size}});
    const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2])),end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=size||end<start)return new Response(null,{status:416,headers:{...headers(type,0),'Content-Range':'bytes */'+size}});
    return new Response(record.blob.slice(start,end+1),{status:206,headers:{...headers(type,end-start+1),'Content-Range':'bytes '+start+'-'+end+'/'+size}});
   }
   return new Response(event.request.method==='HEAD'?null:record.blob,{status:200,headers:headers(type,size)});
  }catch{return fail(500);}
 })());
});
