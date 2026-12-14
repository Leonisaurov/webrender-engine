import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export function compare(before,after){
 const old=new Map(before.results.map(r=>[r.id,r]));
 return after.results.map(r=>{
  const p=old.get(r.id);
  if(!p||!p.fingerprint||p.fingerprint!==r.fingerprint)return {id:r.id,category:'incomparable',before:p?.status,after:r.status};
  const matchedEnv=p.chrome===r.chrome&&before.meta.node===after.meta.node&&before.meta.network?.loopbackOnly===after.meta.network?.loopbackOnly;
  if(!matchedEnv)return {id:r.id,category:'environment-changed',before:p.status,after:r.status};
  const category=p.status==='passed'&&r.status==='failed'?'regression':p.status==='failed'&&r.status==='passed'?'improvement':p.status==='passed'&&r.status==='blocked'?'infrastructure-blocked':p.status===r.status?'unchanged':'status-changed';
  const prior=p.probeDurationMs,now=r.probeDurationMs;
  return {id:r.id,category,before:p.status,after:r.status,performanceCandidate:!r.control&&p.status==='passed'&&r.status==='passed'&&prior>0&&now>prior*2&&now-prior>500,priorMs:prior,currentMs:now};
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [a,b,out='regressions.json']=process.argv.slice(2);
 if(!a||!b)throw Error('Usage: node conformance-lab/compare.mjs old/report.json new/report.json [output.json]');
 const result=compare(JSON.parse(readFileSync(a)),JSON.parse(readFileSync(b)));
 writeFileSync(out,JSON.stringify(result,null,2));console.log(result);
}
