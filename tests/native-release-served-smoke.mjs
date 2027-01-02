import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {createServer} from 'node:http';
import {join} from 'node:path';
const source=process.argv[2];assert.match(source,/^[a-f0-9]{40}$/);
const prefix='/webrender-engine/';
const paths=new Set(['','assets/app.js','linux/update.json','android/update.json','android/update-v2.json']);
for(const p of ['linux/update.json','android/update.json','android/update-v2.json']){
 const m=JSON.parse(readFileSync('dist/'+p));paths.add(new URL(m.url||m.apk).pathname.split('/').slice(-2).join('/'));
}
const server=createServer((req,res)=>{const path=req.url.startsWith(prefix)?req.url.slice(prefix.length):null;if(req.method!=='GET'||path===null||!paths.has(path)){res.writeHead(404).end();return;}const b=readFileSync(join('dist',path||'index.html'));res.writeHead(200,{'Content-Length':b.length});res.end(b);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
 const base='http://127.0.0.1:'+server.address().port+prefix;
 const get=async path=>{const r=await fetch(base+path,{redirect:'error'});assert.equal(r.status,200);const b=Buffer.from(await r.arrayBuffer());assert.equal(Number(r.headers.get('content-length')),b.length);return b;};
 const index=await get('');assert.ok(index.toString('utf8').includes('data-build="'+source.slice(0,12)+'"'));assert.ok((await get('assets/app.js')).equals(readFileSync('dist/assets/app.js')));
 for(const p of ['linux/update.json','android/update.json','android/update-v2.json']){const bytes=await get(p);assert.ok(bytes.equals(readFileSync('dist/'+p)));const m=JSON.parse(bytes),path=new URL(m.url||m.apk).pathname.split('/').slice(-2).join('/');const pkg=await get(path);assert.equal(pkg.length,m.size);assert.equal(createHash('sha256').update(pkg).digest('hex'),m.sha256);console.log('ACTUAL_SERVED_NATIVE_RELEASE_OK',p,m.versionCode,m.sha256);}
 console.log('ACTUAL_REUSED_WEB_SOURCE_OK',source);
}finally{await new Promise(r=>server.close(r));}
