import {readFileSync,writeFileSync,lstatSync,existsSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const hash=b=>createHash('sha256').update(b).digest('hex');
const invariant=(ok,msg)=>{if(!ok)throw Error(msg)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function file(root,name){
 invariant(/^[A-Za-z0-9_.-]+$/.test(name)&&name!=='.'&&name!=='..','unsafe evidence name');
 const path=join(root,name);const stat=lstatSync(path);
 invariant(stat.isFile()&&!stat.isSymbolicLink(),'not a regular evidence file '+name);
 return readFileSync(path);
}
export function reusable(row){
 return row?.suite==='test262'&&!row.control&&row.executed===true&&row.process?.code===0&&row.process?.profileRootRemoved===true&&!row.process?.timedOut&&!row.process?.error&&(['passed','failed'].includes(row.status)||row.status==='blocked'&&row.blockKind==='capability');
}
export function sealEvidence(root,row){
 invariant(reusable(row),'cannot seal incomplete case');
 const names=[row.id+'.json',row.id+'.log'];
 const raw=JSON.parse(file(root,names[0]));
 invariant(raw.id===row.id&&raw.status===row.status&&raw.blockKind===row.blockKind,'raw report mismatch '+row.id);
 return Object.fromEntries(names.map(n=>[n,hash(file(root,n))]));
}
export function buildIdentity(root){
 // Only pre-existing build output, excluding the runner's staged resources.
 const entries=[];
 function walk(dir,prefix=''){
  for(const name of readdirSync(dir).sort()){
   if(!prefix&&['resources','lab-fixtures'].includes(name))continue;
   const p=join(dir,name),rel=prefix+name,st=lstatSync(p);
   invariant(!st.isSymbolicLink(),'symlink in build output '+rel);
   if(st.isDirectory())walk(p,rel+'/');
   else {invariant(st.isFile(),'unsupported build output '+rel);entries.push([rel,hash(readFileSync(p))]);}
  }
 }
 walk(root);return hash(JSON.stringify(entries));
}
export function restoreEvidence(source,target,meta,rows){
 invariant(resolve(source)!==resolve(target),'resume requires different output directories');
 const bytes=file(source,'report.json'),prior=JSON.parse(bytes);
 invariant(meta.commit&&meta.dirty===''&&prior.meta?.dirty==='','resume requires clean tracked checkout');
 for(const key of ['commit','ci','engineBase','node','platform','environment','network','filesystem','externalRevisions','selection','executionIdentity'])invariant(same(meta[key],prior.meta[key]),'resume provenance mismatch '+key);
 invariant(meta.network?.loopbackOnly===true&&meta.selection?.category==='test262'&&meta.executionIdentity?.buildSha256&&meta.executionIdentity?.chromium,'resume identity incomplete');
 const watchdog=prior.meta?.watchdog;
 invariant(watchdog?.timedOut&&watchdog.signal==='SIGKILL'&&watchdog.profileRootRemoved,'source watchdog was not verified');
 invariant(Array.isArray(prior.results)&&prior.results.length===rows.length,'case inventory mismatch');
 const previous=new Map(prior.results.map(r=>[r.id,r]));
 invariant(previous.size===rows.length,'duplicate source case');
 const selected=new Set(meta.selection.ids),plan=[];
 for(const [i,row] of rows.entries()){
  const old=previous.get(row.id);
  invariant(old?.fingerprint===row.fingerprint,'fixture fingerprint mismatch '+row.id);
  invariant(!old.executed||selected.has(row.id),'unexpected source execution '+row.id);
  if(!selected.has(row.id)||!reusable(old))continue;
  const names=[row.id+'.json',row.id+'.log'];
  invariant(same(Object.keys(old.evidence??{}).sort(),[...names].sort()),'missing evidence manifest '+row.id);
  const content=names.map(n=>{const b=file(source,n);invariant(hash(b)===old.evidence[n],'evidence digest mismatch '+n);invariant(!existsSync(join(target,n)),'output already exists '+n);return [n,b]});
  const raw=JSON.parse(content[0][1]);
  invariant(raw.id===row.id&&raw.status===old.status&&raw.blockKind===old.blockKind,'source raw result mismatch '+row.id);
  // The stored raw worker result is authoritative for its own fields.
  for(const [key,value] of Object.entries(raw))invariant(same(value,old[key]),'source result differs from raw '+row.id+' '+key);
  plan.push({i,old,content});
 }
 const sourceReportSha256=hash(bytes);
 for(const {i,old,content} of plan){
  for(const [n,b] of content)writeFileSync(join(target,n),b,{flag:'wx'});
  rows[i]={...old,recovered:true,recoveredFrom:old.recoveredFrom??{commit:prior.meta.commit,ci:prior.meta.ci,generated:prior.meta.generated,reportSha256:sourceReportSha256}};
 }
 return {sourceReportSha256,recovered:plan.length,sourceGenerated:prior.meta.generated};
}
