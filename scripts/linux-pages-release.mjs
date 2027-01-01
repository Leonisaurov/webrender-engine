/* Native Linux release assets remain independent from the Android updater.
 * Copy only bounded immutable package names and the strict owner-qualified feed. */
import { lstat, readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const ROOT='https://leonisaurov.github.io/webrender-engine/linux/';
const ARCHIVE=/^aurora-linux-x86_64-([1-9]\d{0,9})\.tar\.gz$/;
const KEYS=['schema','platform','arch','versionCode','versionName','sourceRevision','size','sha256','url','notes'];
const LIMIT=50*1024*1024;
const hash=b=>createHash('sha256').update(b).digest('hex');
const fail=message=>{throw new Error('Linux update feed: '+message);};
async function bounded(path,limit){
  const s=await lstat(path);
  if(!s.isFile()||s.isSymbolicLink()||s.size<1||s.size>limit)fail('unsafe file or size '+path);
  const b=await readFile(path);if(b.length!==s.size)fail('file changed '+path);return b;
}
const safeHex=(s,n)=>typeof s==='string'&&s.length===n&&!/[^a-f0-9]/.test(s)&&!/^0+$/.test(s);
const codeOk=n=>Number.isSafeInteger(n)&&n>=1&&n<=2147483647;
export async function validateLinuxReleaseAssets(folder){
  const s=await lstat(folder);if(!s.isDirectory()||s.isSymbolicLink())fail('invalid asset directory');
  const manifestBytes=await bounded(join(folder,'update.json'),32*1024);
  const serialized=new TextDecoder('utf-8',{fatal:true}).decode(manifestBytes);
  const m=JSON.parse(serialized);
  if(!m||Array.isArray(m)||typeof m!=='object'||Object.keys(m).length!==KEYS.length||
    KEYS.some(k=>!Object.hasOwn(m,k))||serialized!==JSON.stringify(m,null,2)+'\n')
    fail('noncanonical, duplicate or unknown manifest fields');
  if(m.schema!==1||m.platform!=='linux'||m.arch!=='x86_64'||!codeOk(m.versionCode)||
    typeof m.versionName!=='string'||! /^\d+\.\d+\.\d+$/.test(m.versionName)||/\s/.test(m.versionName)||m.versionName.length>32||
    !safeHex(m.sourceRevision,40)||!safeHex(m.sha256,64)||!Number.isSafeInteger(m.size)||m.size<1||m.size>LIMIT||
    typeof m.notes!=='string'||!m.notes.isWellFormed()||Buffer.byteLength(m.notes)>768||/[\u0000-\u0008\u000b\u000c\u000d\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(m.notes))
    fail('invalid schema, architecture, identity, version, digest, size or release notes');
  const packageName='aurora-linux-x86_64-'+m.versionCode+'.tar.gz';
  if(m.url!==ROOT+packageName)fail('invalid immutable HTTPS archive URL');
  const names=await readdir(folder);
  if(!names.includes(packageName))fail('current archive missing');
  const archives=[];
  for(const file of names.sort()){
    if(file==='update.json')continue;
    const match=ARCHIVE.exec(file);
    if(!match||match[0]!==file||!codeOk(Number(match[1]))||Number(match[1])>m.versionCode)fail('unexpected asset '+file);
    const bytes=await bounded(join(folder,file),LIMIT);
    if(file===packageName&&(bytes.length!==m.size||hash(bytes)!==m.sha256))fail('archive byte count or SHA-256 mismatch');
    archives.push([file,bytes]);
  }
  return {m,manifestBytes,archives,packageName};
}
export async function copyLinuxReleaseAssets(source,dest){
  const release=await validateLinuxReleaseAssets(source);
  await mkdir(dest,{recursive:true});
  for(const [name,bytes] of release.archives)await writeFile(join(dest,name),bytes,{flag:'wx'});
  await writeFile(join(dest,'update.json'),release.manifestBytes,{flag:'wx'});
  const copied=await validateLinuxReleaseAssets(dest);
  if(!copied.manifestBytes.equals(release.manifestBytes))fail('copy differs from source');
  console.log('LINUX_UPDATE_ASSET_BYTES_OK',copied.m.versionCode,copied.m.size,copied.m.sha256,copied.m.sourceRevision);
  return copied.m;
}
