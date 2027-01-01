import { createServer } from 'node:http';
import { mkdtemp, rm, readFile, mkdir, writeFile, symlink, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateLinuxReleaseAssets } from '../scripts/linux-pages-release.mjs';
const source=await validateLinuxReleaseAssets('public/linux');
const dist=await validateLinuxReleaseAssets('dist/linux');
assert.deepEqual(source.m,dist.m);
assert(source.manifestBytes.equals(dist.manifestBytes));
const archive=source.archives.find(([n])=>n===source.packageName)[1];
const server=createServer(async(req,res)=>{
  const prefix='/webrender-engine/linux/';
  if(!req.url.startsWith(prefix)){res.writeHead(404).end();return;}
  const name=req.url.slice(prefix.length);
  if(!['update.json',source.packageName].includes(name)){res.writeHead(404).end();return;}
  const b=await readFile(join('dist/linux',name));res.writeHead(200,{'Content-Type':name==='update.json'?'application/json':'application/gzip','Content-Length':b.length});res.end(b);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+'/webrender-engine/linux/';
try{
  const response=await fetch(url+'update.json',{redirect:'error'});assert.equal(response.status,200);
  assert(Buffer.from(await response.arrayBuffer()).equals(source.manifestBytes));
  const r=await fetch(url+source.packageName,{redirect:'error'});assert.equal(r.status,200);
  assert.equal(Number(r.headers.get('content-length')),source.m.size);
  const bytes=Buffer.from(await r.arrayBuffer());assert(bytes.equals(archive));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),source.m.sha256);
}finally{await new Promise(r=>server.close(r));}
const tmp=await mkdtemp(join(tmpdir(),'aurora-linux-feed-'));
try{
  await writeFile(join(tmp,source.packageName),archive);
  async function test(name,modify){
    const manifest=JSON.stringify({...source.m,...modify},null,2)+'\n';
    await writeFile(join(tmp,'update.json'),manifest);await assert.rejects(validateLinuxReleaseAssets(tmp));console.log('LINUX_FEED_REJECTED',name);
  }
  await test('wrong-sha',{sha256:'a'.repeat(64)});
  await test('wrong-size',{size:source.m.size+1});
  await test('wrong-platform',{platform:'android'});
  await test('wrong-arch',{arch:'arm64'});
  await test('redirect-or-origin',{url:'https://example.invalid/aurora.tar.gz'});
  await test('wrong-path',{url:source.m.url+'?redirect=1'});
  await test('zero-source',{sourceRevision:'0'.repeat(40)});
  await test('unknown-field',{unexpected:true});
  await writeFile(join(tmp,'update.json'),source.manifestBytes.toString().replace('"schema": 1,','"schema": 1,\n  "schema": 1,'));
  await assert.rejects(validateLinuxReleaseAssets(tmp));console.log('LINUX_FEED_REJECTED duplicate');
  await writeFile(join(tmp,'update.json'),source.manifestBytes);
  await writeFile(join(tmp,'private-fixture.html'),'never publish');await assert.rejects(validateLinuxReleaseAssets(tmp));await rm(join(tmp,'private-fixture.html'));
  await rm(join(tmp,source.packageName));await symlink('/etc/passwd',join(tmp,source.packageName));await assert.rejects(validateLinuxReleaseAssets(tmp));
}finally{await rm(tmp,{recursive:true,force:true});}
console.log('LINUX_UPDATE_SERVED_SUBPATH_BYTES_OK',source.m.versionCode,source.m.size,source.m.sha256,source.m.sourceRevision);
