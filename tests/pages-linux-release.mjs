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
// Retain all already-published immutable releases, not just current feed.
const historical=[
  {code:6,bytes:1270063,sha:'b8688516c04e19c739d0c1175df167c92d3904c274d19c267a4af1762bd72739'},
  {code:7,bytes:1279598,sha:'ed4ee0d25af641c9a90e32640e03f5724ebfd5cc00875af6c21faf1164a8d0fe'},
  {code:8,bytes:1281949,sha:'b82b82ba2032b0aff2ed8cd5300f4c354d7b79ae18445e4b4efa811e930d76a3'},
  {code:9,bytes:1293421,sha:'8236ecbb75ff0fbab041eda15304621576a1013f7f66073ee7c1092725606734'},
  {code:10,bytes:1300665,sha:'31ef648c6611e9ebb72e27b0d589fb1af684aa2bdd9c6561e16a0768a1a64260'},
  {code:11,bytes:1310850,sha:'374e6a3f311af13a2701a5c887878ef00380af4da06c2619f95e2b319892c1e3'},
  {code:12,bytes:1311410,sha:'60506d65f1c2f8a82ebfef0d058bd65721bf7fe997e28689a662b990168f34cb'},
  {code:13,bytes:1333570,sha:'36df837c70f2e62a16776d789f5332e9eb9cc08a383268cd960dfb778096fa5b'},
  {code:21,bytes:2518594,sha:'9c4f0c5eca73e691e62a7650fe2568f29aaee60ba8df0e5955828c86d8780c75'},
].filter(x=>x.code<=source.m.versionCode);
for(const item of historical){
  const name='aurora-linux-x86_64-'+item.code+'.tar.gz';
  const bytes=source.archives.find(([n])=>n===name)?.[1];
  assert(bytes&&bytes.length===item.bytes,'missing/changed immutable release '+name);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),item.sha);
}
const server=createServer(async(req,res)=>{
  const prefix='/webrender-engine/linux/';
  if(!req.url.startsWith(prefix)){res.writeHead(404).end();return;}
  const name=req.url.slice(prefix.length);
  if(!['update.json',...source.archives.map(([n])=>n)].includes(name)){res.writeHead(404).end();return;}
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
  for(const item of historical){
    const name='aurora-linux-x86_64-'+item.code+'.tar.gz',old=await fetch(url+name,{redirect:'error'});assert.equal(old.status,200);
    const retained=Buffer.from(await old.arrayBuffer());assert.equal(retained.length,item.bytes);assert.equal(createHash('sha256').update(retained).digest('hex'),item.sha);
    console.log('LINUX_IMMUTABLE_RELEASE_RETAINED',item.code,item.bytes,item.sha);
  }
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
  if(source.m.versionCode>6){
    const name='aurora-linux-x86_64-6.tar.gz';await writeFile(join(tmp,name),source.archives.find(([n])=>n===name)[1]);
    await test('downgrade-with-newer-archive',{versionCode:6,versionName:'0.1.6',sourceRevision:'e71659ef60fbc67dba1a34b02854c5310336083a',size:1270063,sha256:'b8688516c04e19c739d0c1175df167c92d3904c274d19c267a4af1762bd72739',url:'https://leonisaurov.github.io/webrender-engine/linux/'+name});
    await rm(join(tmp,name));
  }
  if(source.m.versionCode>7){
    const name='aurora-linux-x86_64-7.tar.gz';await writeFile(join(tmp,name),source.archives.find(([n])=>n===name)[1]);
    await test('downgrade-to-7-with-newer-archive',{versionCode:7,versionName:'0.1.7',sourceRevision:'6d2e60d1d034c2198858fa71a8d454d134476fe4',size:1279598,sha256:'ed4ee0d25af641c9a90e32640e03f5724ebfd5cc00875af6c21faf1164a8d0fe',url:'https://leonisaurov.github.io/webrender-engine/linux/'+name});await rm(join(tmp,name));
  }
  if(source.m.versionCode>8){
    const name='aurora-linux-x86_64-8.tar.gz';await writeFile(join(tmp,name),source.archives.find(([n])=>n===name)[1]);
    await test('downgrade-to-8-with-newer-archive',{versionCode:8,versionName:'0.1.8',sourceRevision:'e2bbc636915ae1607c594157855c43df7b7f3286',size:1281949,sha256:'b82b82ba2032b0aff2ed8cd5300f4c354d7b79ae18445e4b4efa811e930d76a3',url:'https://leonisaurov.github.io/webrender-engine/linux/'+name});await rm(join(tmp,name));
  }
  if(source.m.versionCode>9){
    const name='aurora-linux-x86_64-9.tar.gz';await writeFile(join(tmp,name),source.archives.find(([n])=>n===name)[1]);
    await test('downgrade-to-9-with-newer-archive',{versionCode:9,versionName:'0.1.9',sourceRevision:'e67a040f9f5a32115b4e96f1f0c8edc3fac6bedb',size:1293421,sha256:'8236ecbb75ff0fbab041eda15304621576a1013f7f66073ee7c1092725606734',url:'https://leonisaurov.github.io/webrender-engine/linux/'+name});await rm(join(tmp,name));
  }
  if(source.m.versionCode>10){
    const name='aurora-linux-x86_64-10.tar.gz';await writeFile(join(tmp,name),source.archives.find(([n])=>n===name)[1]);
    await test('downgrade-to-10-with-newer-archive',{versionCode:10,versionName:'0.1.10',sourceRevision:'006c7a5dd8154c7ff2a162000528deba66490c6a',size:1300665,sha256:'31ef648c6611e9ebb72e27b0d589fb1af684aa2bdd9c6561e16a0768a1a64260',url:'https://leonisaurov.github.io/webrender-engine/linux/'+name});await rm(join(tmp,name));
  }
  if(source.m.versionCode>11){
    const name='aurora-linux-x86_64-11.tar.gz';await writeFile(join(tmp,name),source.archives.find(([n])=>n===name)[1]);
    await test('downgrade-to-11-with-newer-archive',{versionCode:11,versionName:'0.1.11',sourceRevision:'9af888c3b3e2ada1d3121799cd1a55ea4ee53e1b',size:1310850,sha256:'374e6a3f311af13a2701a5c887878ef00380af4da06c2619f95e2b319892c1e3',url:'https://leonisaurov.github.io/webrender-engine/linux/'+name});await rm(join(tmp,name));
  }
  if(source.m.versionCode>12){
    const name='aurora-linux-x86_64-12.tar.gz';await writeFile(join(tmp,name),source.archives.find(([n])=>n===name)[1]);
    await test('downgrade-to-12-with-newer-archive',{versionCode:12,versionName:'0.1.12',sourceRevision:'fdb951debe6e18b3c4de93ec523a478b9f7908fc',size:1311410,sha256:'60506d65f1c2f8a82ebfef0d058bd65721bf7fe997e28689a662b990168f34cb',url:'https://leonisaurov.github.io/webrender-engine/linux/'+name});await rm(join(tmp,name));
  }
  if(source.m.versionCode>21){
    const name='aurora-linux-x86_64-21.tar.gz';await writeFile(join(tmp,name),source.archives.find(([n])=>n===name)[1]);
    await test('downgrade-to-21-with-newer-archive',{versionCode:21,versionName:'0.1.21',sourceRevision:'930814f5449e07829f1fe8d3cd42133ed1dafdbd',size:2518594,sha256:'9c4f0c5eca73e691e62a7650fe2568f29aaee60ba8df0e5955828c86d8780c75',url:'https://leonisaurov.github.io/webrender-engine/linux/'+name});await rm(join(tmp,name));
  }
  await writeFile(join(tmp,'update.json'),source.manifestBytes.toString().replace('"schema": 1,','"schema": 1,\n  "schema": 1,'));
  await assert.rejects(validateLinuxReleaseAssets(tmp));console.log('LINUX_FEED_REJECTED duplicate');
  await writeFile(join(tmp,'update.json'),source.manifestBytes);
  await writeFile(join(tmp,'private-fixture.html'),'never publish');await assert.rejects(validateLinuxReleaseAssets(tmp));await rm(join(tmp,'private-fixture.html'));
  await rm(join(tmp,source.packageName));await symlink('/etc/passwd',join(tmp,source.packageName));await assert.rejects(validateLinuxReleaseAssets(tmp));
}finally{await rm(tmp,{recursive:true,force:true});}
console.log('LINUX_UPDATE_SERVED_SUBPATH_BYTES_OK',source.m.versionCode,source.m.size,source.m.sha256,source.m.sourceRevision);
