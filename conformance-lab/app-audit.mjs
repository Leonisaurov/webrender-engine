import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const project=x=>{
 if(x&&Object.hasOwn(x,'targetObserved'))return {targetObserved:x.targetObserved,url:x.url,values:x.values,hostDocument:x.hostDocument,ready:x.ready,initial:x.initial,triggered:x.triggered};
 return x;
};
export function auditApps(reports,cases,namespace,fsControl){
 const issues=[],rows=[],expected=cases.filter(c=>c.suite==='local-app'&&!c.skip),ids=new Set(expected.map(c=>c.id));
 const issue=(category,mode,id,detail)=>issues.push({category,mode,id,detail});
 if(ids.size!==expected.length)throw Error('Duplicate app case ID');
 const modes=['full','normal','guarded'],base=reports.full?.meta;
 for(const mode of modes){
  const d=reports[mode],meta=d?.meta;
  if(!meta||!Array.isArray(d.results)){issue('missing-report',mode,null,'report unavailable');continue;}
  for(const key of ['commit','ci','engineBase','node','platform','externalRevisions'])if(!same(meta[key],base?.[key]))issue('provenance',mode,null,key+' differs');
  if(!meta.commit||!meta.ci||meta.dirty!==''||meta.network?.loopbackOnly!==true)issue('provenance',mode,null,'expected clean isolated CI');
  const guarded=mode==='guarded';
  if(meta.filesystem?.landlock!==guarded||meta.filesystem?.privateTmp!==guarded)issue('isolation',mode,null,'incorrect filesystem mode');
  if(mode==='full'&&meta.selection)issue('selection',mode,null,'expected full report');
  if(mode!=='full'&&(meta.selection?.category!=='local-app'||meta.selectedExecution?.planned!==ids.size||meta.selectedExecution?.executed!==ids.size||meta.selectedExecution?.recovered!==0))issue('selection',mode,null,'expected every app freshly executed');
  if(!meta.watchdog?.timedOut||meta.watchdog.signal!=='SIGKILL'||!meta.watchdog.profileRootRemoved)issue('control',mode,null,'watchdog missing');
  const control=d.results.find(r=>r.control);
  if(!(control?.executed&&control.status==='failed'&&control.actual?.value===2&&control.reference?.value===2&&control.expected===3&&control.process?.profileRootRemoved))issue('control',mode,null,'wrong-oracle missing');
  const relevant=d.results.filter(r=>r.suite==='local-app');
  if(relevant.length!==ids.size||new Set(relevant.map(r=>r.id)).size!==ids.size||relevant.some(r=>!ids.has(r.id)))issue('inventory',mode,null,'duplicate/missing/unexpected app cases');
 }
 if(!same(namespace?.interfaces,['lo'])||!Array.isArray(namespace?.routes)||namespace.routes.length!==0||namespace.noNewPrivs!==true||!namespace.tmpfs?.includes(' - tmpfs ')||namespace.loopbackFixture!==true)issue('isolation','guarded',null,'namespace control incomplete');
 if(typeof fsControl!=='string'||!fsControl.includes('outside read/write denied; workspace write denied; designated output read/write permitted'))issue('isolation','guarded',null,'filesystem canary control missing');
 for(const c of expected){
  const seen={};
  for(const mode of modes){
   const r=reports[mode]?.results?.find(r=>r.id===c.id);
   if(!r||!r.executed||!['passed','failed'].includes(r.status)){issue('execution',mode,c.id,'app not completely evaluated');continue;}
   if(r.fingerprint!==digest(c)||!r.process?.profileRootRemoved||r.cleanupError||r.process?.timedOut||r.networkIsolation!==true)issue('evidence',mode,c.id,'fixture, isolation or cleanup mismatch');
   seen[mode]={status:r.status,chrome:r.chrome,reference:project(r.reference),actual:project(r.actual),expected:r.expected,visual:r.afterVisual??null};
  }
  for(const mode of ['normal','guarded'])if(seen.full&&seen[mode]&&!same(seen.full,seen[mode]))issue('disagreement',mode,c.id,'status, oracle, guest values or visual differs');
  rows.push({id:c.id,module:c.module,statuses:Object.fromEntries(Object.entries(seen).map(([m,r])=>[m,r.status])),...('full'in seen?{reference:seen.full.reference,actual:seen.full.actual,visual:seen.full.visual}:{})});
 }
 const readinessReasons=['Chromium native sandbox is disabled in the existing CDP launcher; untrusted-page isolation is not independently validated.'];
 for(const id of ['nav-guest-same-origin','nav-guest-cross-origin','app2-storage-separation']){
  const row=rows.find(r=>r.id===id);
  if(!row||modes.some(m=>row.statuses[m]!=='passed'))readinessReasons.push(id+' has not demonstrated guest realm/storage isolation.');
 }
 return {schema:1,commit:base?.commit,ci:base?.ci,expected:ids.size,compared:rows.filter(r=>modes.every(m=>r.statuses[m])).length,passed:issues.length===0,issues,rows,externalSiteReadiness:{ready:false,reasons:readinessReasons}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [full,normal,guarded,ns,fs,out]=process.argv.slice(2);
 if(!out)throw Error('usage: app-audit.mjs FULL NORMAL GUARDED NAMESPACE_LOG FS_LOG OUTPUT');
 const {cases}=await import('./cases.mjs');
 const read=p=>JSON.parse(readFileSync(p,'utf8'));
 const result=auditApps({full:read(full),normal:read(normal),guarded:read(guarded)},cases,read(ns),readFileSync(fs,'utf8'));
 writeFileSync(out,JSON.stringify(result,null,2));
 console.log(JSON.stringify({expected:result.expected,compared:result.compared,passed:result.passed,issues:result.issues,externalSiteReadiness:result.externalSiteReadiness}));
 if(!result.passed)process.exitCode=1;
}
