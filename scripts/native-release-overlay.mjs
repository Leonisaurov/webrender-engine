import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,statSync,lstatSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validateLinuxReleaseAssets} from './linux-pages-release.mjs';
import {validateAndroidFeed,ANDROID_TEST_SIGNER_SHA256} from './android-pages-release.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const git=(...args)=>execFileSync('git',args,{maxBuffer:128*1024*1024});
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[0-9a-f]{'+n+'}$').test(s);
const fail=message=>{throw Error(message);};
const files=(folder)=>{const result=new Map();const walk=(root,prefix='')=>{for(const name of readdirSync(root).sort()){const path=join(root,name),rel=prefix+name,s=lstatSync(path);if(s.isSymbolicLink())fail('symlink '+rel);if(s.isDirectory())walk(path,rel+'/');else{assert.ok(s.isFile());result.set(rel,hash(readFileSync(path)));}}};walk(folder);return result;};
export function classify(delta,receipt){
 if(!receipt||!['linux','android'].includes(receipt.platform)||!hex(receipt.sourceRevision,40)||!hex(receipt.packageSha256,64)||!Number.isSafeInteger(receipt.versionCode)||receipt.versionCode<1||!Number.isSafeInteger(receipt.nativeRunId)||!Number.isSafeInteger(receipt.nativeArtifactId)||!hex(receipt.nativeArtifactSha256,64))fail('missing reviewed exact native qualification receipt');
 const p=receipt.platform, n=receipt.versionCode;
 const packageName=p==='linux'?'aurora-linux-x86_64-'+n+'.tar.gz':'aurora-'+n+'.apk';
 const allowed=new Map([['public/'+p+'/'+packageName,'A'],['public/'+p+'/'+(p==='linux'?'update.json':'update-v2.json'),'M']]);
 if(p==='android'){
  // The index may display the new public version. All scripts/tests/legacy
  // feed changes deliberately route to the full Pages build.
  if(delta.some(d=>d.path==='public/android/index.html'))allowed.set('public/android/index.html','M');
  if(!hex(receipt.migrationHeadSha,40)||!Number.isSafeInteger(receipt.migrationRunId)||receipt.signerSha256!==ANDROID_TEST_SIGNER_SHA256)fail('missing reviewed signed Android migration evidence');
 }
 const receiptPath='qualification/release/receipts/'+p+'-'+n+'.json';
 if(delta.some(d=>d.path===receiptPath))allowed.set(receiptPath,'A');
 if(delta.length!==allowed.size||delta.some(d=>allowed.get(d.path)!==d.status))fail('not a release-only append: full Pages qualification required');
 return {packageName,feed:p==='linux'?'update.json':'update-v2.json'};
}
function gitTree(ref,platform){
 const raw=git('ls-tree','-r','-z',ref,'--','public/'+platform).toString('utf8');
 return new Map(raw.split('\0').filter(Boolean).map(line=>{
  const m=/^(100644|100755) blob ([0-9a-f]{40})\tpublic\/(linux|android)\/(.+)$/.exec(line);
  assert.ok(m&&m[3]===platform&&!m[4].includes('/')&&!m[4].includes('..'),'unsafe tracked distribution asset');
  return [m[4],git('show',ref+':public/'+platform+'/'+m[4])];
 }));
}
function assertExactDirectory(folder,tree){
 const existing=files(folder);assert.equal(existing.size,tree.size,'historical asset inventory changed');
 for(const [name,bytes] of tree)assert.equal(existing.get(name),hash(bytes),'historical asset differs '+name);
}
function assertCanonicalJson(bytes){const s=new TextDecoder('utf-8',{fatal:true}).decode(bytes),m=JSON.parse(s);assert.equal(s,JSON.stringify(m,null,2)+'\n','noncanonical or duplicate manifest');return m;}
export async function overlay({base,target,webSource,dist,nativePackage,receipt,allowAndroid=false}){
 assert.ok(hex(base,40)&&hex(target,40)&&hex(webSource,40),'exact SHAs required');
 git('merge-base','--is-ancestor',base,target);
 const delta=git('diff','--name-status','--no-renames',base,target).toString('utf8').trim().split('\n').map(line=>{const [status,path]=line.split('\t');return {status,path};});
 const {packageName,feed}=classify(delta,receipt);
 const platform=receipt.platform;
 // Android signed artifacts need exact certificate, signed migration and
 // qualified executable payload verification supplied by an approved gate.
 // Until such a gate is wired, do NOT admit them into this fast path.
 if(platform==='android'&&!allowAndroid)fail('Android requires independent signed payload/migration gate; use full Pages qualification');
 if(platform==='android')fail('Android fast path not enabled by this proof');
 const index=readFileSync(join(dist,'index.html'),'utf8');
 assert.ok(index.includes('data-build="'+webSource.slice(0,12)+'"'),'deployed Web build identity differs');
 // Both native cohorts must exactly match the last actual distribution before
 // any overlay, including historical files. No hidden replacement is allowed.
 for(const p of ['linux','android'])assertExactDirectory(join(dist,p),gitTree(base,p));
 const pre=files(dist);const before=gitTree(base,platform),after=gitTree(target,platform);
 const old=assertCanonicalJson(before.get(feed)),next=assertCanonicalJson(after.get(feed));
 assert.ok(next.versionCode>old.versionCode&&next.versionCode===receipt.versionCode,'nonmonotonic release');
 assert.equal(next.sourceRevision,receipt.sourceRevision,'native source identity differs');
 assert.equal(next.sha256,receipt.packageSha256,'native package digest differs');
 assert.equal(hash(after.get(packageName)),receipt.packageSha256);
 assert.equal(after.get(packageName).length,next.size);
 assert.equal(hash(readFileSync(nativePackage)),receipt.packageSha256,'qualified native artifact payload differs');
 assert.equal(after.size,before.size+1,'exactly one appended immutable package');
 for(const [name,bytes] of before)if(name!==feed)assert.equal(hash(after.get(name)),hash(bytes),'historical package changed '+name);
 // Existing release validator checks schema, URL, arch, size, current bytes
 // and bounded inventory. Validate candidate in the worktree before touching dist.
 const work=join(process.env.RUNNER_TEMP||'/tmp','release-candidate-'+target.slice(0,12));mkdirSync(work,{recursive:false});
 for(const [name,bytes] of after)writeFileSync(join(work,name),bytes,{flag:'wx'});
 await validateLinuxReleaseAssets(work);
 // All evidence checks passed; only the native directory changes.
 writeFileSync(join(dist,platform,packageName),after.get(packageName),{flag:'wx'});
 writeFileSync(join(dist,platform,feed),after.get(feed));
 await validateLinuxReleaseAssets(join(dist,platform));
 assertExactDirectory(join(dist,platform),after);
 const post=files(dist);
 for(const [name,digest] of pre)if(!name.startsWith(platform+'/'))assert.equal(post.get(name),digest,'nonrelease Web output changed '+name);
 assert.equal(post.size,pre.size+1);
 const result={previousDistribution:base,newDistribution:target,webSource,platform,versionCode:next.versionCode,packageSha256:next.sha256,nativeRunId:receipt.nativeRunId,nonreleaseUnchanged:[...pre.keys()].filter(x=>!x.startsWith(platform+'/')).length,historicalUnchanged:before.size-1};
 console.log('AURORA_NATIVE_RELEASE_OVERLAY_OK',JSON.stringify(result));return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [base,target,webSource,dist,nativePackage,receiptPath]=process.argv.slice(2);
 assert.ok(receiptPath,'receipt required');
 await overlay({base,target,webSource,dist,nativePackage,receipt:JSON.parse(readFileSync(receiptPath,'utf8'))});
}
