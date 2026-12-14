import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const sort=(a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0;
const invariant=(ok,msg)=>{if(!ok)throw Error(msg)};
export const fingerprintDigest=rows=>hash(rows.map(r=>[r.id,r.fingerprint]).sort(sort));
function indexed(rows){const m=new Map();for(const r of rows){invariant(r.id&&!m.has(r.id),'duplicate/missing ID');m.set(r.id,r)}return m;}
export function evaluateGate(baseline,report,inventory,expectedCommit){
 invariant(baseline.schema===1&&report.meta&&Array.isArray(report.results)&&Array.isArray(inventory),'invalid gate input');
 const prior=new Map();for(const [state,ids] of Object.entries(baseline.groups)){
  invariant(['passed','failed','blocked:capability','blocked:reference'].includes(state),'invalid baseline state');
  for(const id of ids){invariant(!prior.has(id),'duplicate baseline case '+id);prior.set(id,state)}
 }
 const current=indexed(report.results),expected=indexed(inventory),issues=[],changes=[];
 const issue=(category,id,detail)=>issues.push({category,id,detail});
 const meta=report.meta;
 if(!meta.commit||expectedCommit&&meta.commit!==expectedCommit||meta.dirty!=='')issue('provenance',null,'report must belong to clean requested commit');
 if(meta.selection||!meta.network?.loopbackOnly)issue('provenance',null,'full isolated report required');
 if(meta.node!==baseline.provenance.node||JSON.stringify(meta.externalRevisions)!==JSON.stringify(baseline.provenance.externalRevisions))issue('environment-review',null,'Node or pinned upstream revision differs');
 const control=current.get('control-wrong-oracle');
 if(!(control?.executed&&control.status==='failed'&&control.actual?.value===2&&control.reference?.value===2&&control.expected===3&&control.process?.profileRootRemoved))issue('control',control?.id,'wrong-oracle failed to demonstrate expected rejection');
 if(!meta.watchdog?.timedOut||meta.watchdog?.signal!=='SIGKILL'||!meta.watchdog?.profileRootRemoved)issue('control',null,'watchdog not verified');
 const baseRows=[];
 for(const [id,state] of prior){
  const row=current.get(id);
  if(!row){issue('missing-baseline',id,'baseline case absent');continue;}
  baseRows.push(row);
  if(!row.executed||!['passed','failed','blocked'].includes(row.status)){issue('coverage-loss',id,'baseline case not evaluated');continue;}
  if(row.chrome!==baseline.provenance.chrome)issue('environment-review',id,'Chromium version differs');
  const now=row.status+(row.blockKind?':'+row.blockKind:'');
  if(state!==now)changes.push({id,before:state,after:now});
  if(state==='passed'&&now!=='passed')issue('regression',id,'previously passed; now '+now);
  else if(state==='failed'&&row.status==='blocked')issue('coverage-loss',id,'previously evaluated failure is now blocked');
  else if(state!=='blocked:reference'&&now==='blocked:reference')issue('oracle-review',id,'new reference disagreement');
 }
 if(baseRows.length!==prior.size||fingerprintDigest(baseRows)!==baseline.fingerprintsSha256)issue('fixture-review',null,'baseline fixture fingerprints or membership changed; review instead of rebasing automatically');
 for(const [id,t] of expected){
  const row=current.get(id);
  if(!row){issue('missing-current',id,'not in report');continue;}
  if(row.fingerprint!==hash(t))issue('fixture-review',id,'report fingerprint does not match current inventory');
  if(t.skip){if(row.executed)issue('unexpected-execution',id,'omitted case executed');continue;}
  if(!row.executed||!['passed','failed','blocked'].includes(row.status))issue('coverage-loss',id,'active case not fully evaluated');
  if(!row.process?.profileRootRemoved||row.cleanupError)issue('cleanup',id,'worker cleanup not demonstrated');
  if(row.status==='blocked'&&!['capability','reference'].includes(row.blockKind))issue('infrastructure',id,'unclassified/infrastructure block');
  if(!prior.has(id)&&row.blockKind==='reference')issue('oracle-review',id,'new reference disagreement');
 }
 for(const id of current.keys())if(!expected.has(id))issue('unexpected-row',id,'not in current inventory');
 return {schema:1,baseline:baseline.provenance,commit:meta.commit,ci:meta.ci,baselineCases:prior.size,activeCases:inventory.filter(t=>!t.skip&&!t.control).length,issues,changes,passed:issues.length===0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [baselinePath,reportPath,out]=process.argv.slice(2);
 invariant(baselinePath&&reportPath&&out,'usage: gate.mjs BASELINE REPORT OUTPUT');
 const {cases}=await import('./cases.mjs');
 const result=evaluateGate(JSON.parse(readFileSync(baselinePath)),JSON.parse(readFileSync(reportPath)),cases,process.env.GITHUB_SHA);
 writeFileSync(out,JSON.stringify(result,null,2));
 console.log(JSON.stringify({passed:result.passed,baselineCases:result.baselineCases,activeCases:result.activeCases,issues:result.issues,changes:result.changes}));
 if(!result.passed)process.exitCode=1;
}
