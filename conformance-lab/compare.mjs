import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
function indexed(report){
 if(!Array.isArray(report?.results))throw Error('Invalid report: results must be an array');
 const map=new Map();
 for(const r of report.results){if(!r.id||map.has(r.id))throw Error('Missing or duplicate case ID: '+r.id);map.set(r.id,r)}
 return map;
}
export function compare(before,after){
 const old=indexed(before),current=indexed(after);
 const env=before.meta.environment,env2=after.meta.environment;
 // Performance comparisons require known, matching hardware and runner generation.
 // Probe duration includes startup. A candidate is not a statistically proven regression.
 const samePerfEnv=!!env&&!!env2&&['cpu','arch','kernel','cores'].every(k=>env[k]!==undefined&&env[k]===env2[k])&&before.meta.suite===after.meta.suite;
 const out=[];
 for(const r of current.values()){
  const p=old.get(r.id),pair={id:r.id,before:p?.status,after:r.status,control:!!r.control};
  if(!p||!p.fingerprint||p.fingerprint!==r.fingerprint){out.push({...pair,category:'incomparable',reason:!p?'new case':'fixture changed'});continue;}
  if(r.control){out.push({...pair,category:'control'});continue;}
  if(!['passed','failed','blocked'].includes(p.status)||!['passed','failed','blocked'].includes(r.status)){out.push({...pair,category:'not-compared',reason:'not an evaluated result in both reports'});continue;}
  const matchedEnv=!!p.chrome&&p.chrome===r.chrome&&before.meta.node===after.meta.node&&before.meta.network?.loopbackOnly===after.meta.network?.loopbackOnly;
  if(!matchedEnv){out.push({...pair,category:'environment-changed'});continue;}
  const category=p.status==='passed'&&r.status==='failed'?'regression':p.status==='failed'&&r.status==='passed'?'improvement':p.status==='passed'&&r.status==='blocked'?'infrastructure-blocked':p.status===r.status?'unchanged':'status-changed';
  const prior=p.probeDurationMs,now=r.probeDurationMs;
  const timingComparable=samePerfEnv&&p.status==='passed'&&r.status==='passed'&&Number.isFinite(prior)&&Number.isFinite(now)&&prior>0;
  out.push({...pair,category,timingComparable,performanceCandidate:timingComparable&&now>prior*2&&now-prior>500,priorMs:prior,currentMs:now});
 }
 for(const p of old.values())if(!current.has(p.id))out.push({id:p.id,category:'removed',before:p.status,control:!!p.control});
 return out;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [a,b,out='regressions.json']=process.argv.slice(2);
 if(!a||!b)throw Error('Usage: node conformance-lab/compare.mjs old/report.json new/report.json [output.json]');
 const before=JSON.parse(readFileSync(a)),after=JSON.parse(readFileSync(b));
 const rows=compare(before,after),counts={};
 for(const r of rows)counts[r.category]=(counts[r.category]??0)+1;
 const result={schema:2,before:{commit:before.meta.commit,ci:before.meta.ci},after:{commit:after.meta.commit,ci:after.meta.ci},counts,rows};
 writeFileSync(out,JSON.stringify(result,null,2));console.log(JSON.stringify(result.counts));
}
