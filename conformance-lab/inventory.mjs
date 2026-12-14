import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,renameSync,rmSync,existsSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {classicMetadata,validPath,reviewedRegistryCases} from './reviewed-registry.mjs';
import {reviewedWindowCase} from './wpt-window-policy.mjs';
const invariant=(ok,msg)=>{if(!ok)throw Error(msg)};
const sha=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const validSha=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const repos={test262:'tc39/test262',wpt:'web-platform-tests/wpt'};
const git=(repo,args)=>execFileSync('git',['-C',repo,...args],{maxBuffer:64*1024*1024});
function revision(repo,rev){
 invariant(validSha(rev),'expected full pinned SHA');
 invariant(git(repo,['rev-parse','--verify',rev+'^{commit}']).toString().trim()===rev,'pinned checkout unavailable');
 return rev;
}
function tree(repo,rev,prefix){
 invariant(validPath(prefix),'invalid discovery prefix');
 const raw=git(repo,['ls-tree','-r','-z','--full-tree',rev,'--',prefix]);
 return raw.toString('utf8').split('\0').filter(Boolean).map(line=>{
  const m=/^(\d+) (\w+) ([a-f0-9]{40})\t([\s\S]+)$/.exec(line);
  invariant(m,'unrecognized Git tree record');
  return {mode:m[1],type:m[2],blob:m[3],path:m[4]};
 });
}
function exactEntry(repo,rev,path){
 const e=tree(repo,rev,path).filter(e=>e.path===path);
 invariant(e.length===1&&e[0].type==='blob'&&e[0].mode==='100644','missing or unsupported source '+path);
 return e[0];
}
function readBlob(repo,e){
 invariant(e.mode==='100644'&&e.type==='blob'&&validPath(e.path)&&validSha(e.blob),'unsupported source entry');
 const bytes=git(repo,['cat-file','blob',e.blob]);
 invariant(bytes.length<=2*1024*1024,'source exceeds review size limit '+e.path);
 invariant(sha(bytes)===e.blob,'source blob mismatch '+e.path);
 const text=bytes.toString('utf8');
 invariant(Buffer.from(text,'utf8').equals(bytes),'non UTF-8 source '+e.path);
 return {bytes,text};
}
const isTest=(suite,p)=>suite==='test262'?p.startsWith('test/')&&p.endsWith('.js')&&!p.endsWith('_FIXTURE.js'):/\.(html|window\.js|any\.js)$/.test(p);
export function discoverCandidates(repo,suite,manifest,prefix,limit=250){
 invariant(Object.hasOwn(repos,suite),'unknown suite');
 invariant(Number.isSafeInteger(limit)&&limit>=1&&limit<=5000,'invalid discovery limit');
 const rev=revision(repo,manifest.revisions[suite]);
 const entries=tree(repo,rev,prefix).filter(e=>isTest(suite,e.path));
 const known=new Set(manifest.files.filter(e=>e.suite===suite).map(e=>e.path));
 const candidates=[];
 for(const e of entries.slice(0,limit)){
  const row={suite,path:e.path,blob:e.blob,approved:false,classification:'manual-review'};
  try{
   if(known.has(e.path)){row.classification='already-pinned';candidates.push(row);continue;}
   const {text}=readBlob(repo,e);
   if(suite==='test262'){
    const metadata=classicMetadata(text);
    const dependencies=metadata.includes.map(p=>{const d=exactEntry(repo,rev,'harness/'+p);readBlob(repo,d);return {path:d.path,blob:d.blob}});
    Object.assign(row,metadata,{dependencies,module:'js/QuickJS',classification:'classic-positive-candidate'});
   }else{
    reviewedWindowCase(['discovery',e.path,1,'unassigned'],{text,entry:e});
    Object.assign(row,{dependencies:[],module:null,expectedSubtests:null,classification:'single-window-candidate'});
   }
  }catch(err){row.reason=String(err.message??err);}
  candidates.push(row);
 }
 return {schema:1,suite,revision:rev,prefix,treeTestPaths:entries.length,inspected:candidates.length,truncated:entries.length>candidates.length,cases:candidates};
}
export function stageReviewed(repo,suite,baseDir,plan,outDir){
 invariant(Object.hasOwn(repos,suite),'unknown suite');
 invariant(plan?.schema===1&&plan.suite===suite&&Array.isArray(plan.cases)&&plan.cases.length>0,'invalid review plan');
 const manifest=JSON.parse(readFileSync(join(baseDir,'manifest.json'),'utf8'));
 const registry=JSON.parse(readFileSync(join(baseDir,'reviewed-extra.json'),'utf8'));
 const rev=revision(repo,manifest.revisions[suite]);
 invariant(plan.revision===rev,'approval revision differs from pinned revision');
 const index=new Map(manifest.files.map(e=>[e.suite+'/'+e.path,e]));
 invariant(index.size===manifest.files.length,'duplicate manifest source');
 const newFiles=new Map(),stagedCases=[];
 function add(path,blob){
  invariant(validPath(path)&&validSha(blob),'invalid approved file');
  const key=suite+'/'+path,old=index.get(key);
  if(old){invariant(old.blob===blob&&old.revision===rev,'existing manifest differs '+path);return;}
  const e=exactEntry(repo,rev,path);invariant(e.blob===blob,'approved blob differs '+path);
  const bytes=readBlob(repo,e).bytes;
  const entry={suite,repository:repos[suite],revision:rev,path,blob};
  index.set(key,entry);manifest.files.push(entry);newFiles.set(key,bytes);
 }
 for(const row of plan.cases){
  invariant(row.suite===suite&&row.approved===true&&validPath(row.path)&&validSha(row.blob)&&typeof row.module==='string'&&row.module,'explicit approval/module required '+row.path);
  invariant(isTest(suite,row.path),'not a supported test path '+row.path);
  invariant(!index.has(suite+'/'+row.path),'test already pinned; refusing duplicate '+row.path);
  add(row.path,row.blob);
  invariant(Array.isArray(row.dependencies),'explicit dependency review required');
  for(const d of row.dependencies)add(d.path,d.blob);
  const clean={suite,path:row.path,blob:row.blob,approved:true,module:row.module,dependencies:row.dependencies};
  if(suite==='test262')Object.assign(clean,{flags:row.flags,includes:row.includes,features:row.features});
  else clean.expectedSubtests=row.expectedSubtests;
  stagedCases.push(clean);
 }
 const source=(s,p)=>{
  const key=s+'/'+p,entry=index.get(key);invariant(entry&&entry.revision===manifest.revisions[s],'unpinned dependency '+key);
  const bytes=newFiles.get(key)??readFileSync(join(baseDir,s,p));
  invariant(sha(bytes)===entry.blob,'existing source hash mismatch '+key);
  return {text:bytes.toString('utf8'),entry};
 };
 const cases=reviewedRegistryCases({schema:1,cases:stagedCases},source,manifest.revisions);
 registry.cases.push(...stagedCases);
 const dest=resolve(outDir);
 invariant(!existsSync(dest),'staging output must not exist');
 const temporary=mkdtempSync(join(dirname(dest),'.aurora-import-'));
 try{
  for(const [key,bytes] of newFiles){const p=join(temporary,key);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,bytes,{flag:'wx'});}
  writeFileSync(join(temporary,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  writeFileSync(join(temporary,'reviewed-extra.json'),JSON.stringify(registry,null,2)+'\n',{flag:'wx'});
  const summary={schema:1,suite,revision:rev,newFiles:[...newFiles.keys()],newCases:cases.map(c=>c.id),execution:'not-executed'};
  writeFileSync(join(temporary,'import-summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
  renameSync(temporary,dest);
  return summary;
 }catch(e){rmSync(temporary,{recursive:true,force:true});throw e;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [command,suite,repo,arg,out]=process.argv.slice(2);
 const baseDir=fileURLToPath(new URL('./upstream/',import.meta.url));
 if(command==='discover'){
  invariant(repo&&arg,'usage: inventory.mjs discover SUITE CHECKOUT PREFIX [LIMIT]');
  const manifest=JSON.parse(readFileSync(join(baseDir,'manifest.json'),'utf8'));
  console.log(JSON.stringify(discoverCandidates(repo,suite,manifest,arg,out===undefined?250:Number(out)),null,2));
 }else if(command==='stage'){
  invariant(repo&&arg&&out,'usage: inventory.mjs stage SUITE CHECKOUT REVIEW_PLAN OUTPUT_DIR');
  console.log(JSON.stringify(stageReviewed(repo,suite,baseDir,JSON.parse(readFileSync(arg,'utf8')),out),null,2));
 }else throw Error('expected discover or stage');
}
