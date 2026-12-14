// Verify real interaction transport and semantics across independently run reports.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {commands,dragPlan,inputVerdict} from './interaction-policy.mjs';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const requireOK=(ok,msg)=>{if(!ok)throw Error(msg)};
function index(rows){
 const m=new Map();
 for(const r of rows){requireOK(r.id&&!m.has(r.id),'duplicate/missing ID');m.set(r.id,r);}
 return m;
}
function transport(t,side){
 const m=side?.mapping,w=t.viewport?.width??320,h=t.viewport?.height??200;
 requireOK(m&&m.dpr===1&&m.canvasWidth===w&&m.canvasHeight===h&&[m.left,m.top,m.width,m.height].every(Number.isFinite)&&m.width>0&&m.height>0,'invalid canvas mapping');
 const sent=[],points=[];
 for(const a of t.actions){
  if(a.type==='drag'){
   const plan=dragPlan(a,(x,y)=>{requireOK(Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&x<w&&y>=0&&y<h,'drag outside viewport');return {x:m.left+x*m.width/w,y:m.top+y*m.height/h};});
   sent.push(...plan.sent);points.push(...plan.points);continue;
  }
  const pointer=a.type==='click'||a.type==='wheel';
  const p=pointer?{x:m.left+a.x*m.width/w,y:m.top+a.y*m.height/h}:null;
  sent.push(...commands(a,p));
  if(pointer){points.push(p);if(a.type==='click')points.push(p);}else points.push(null,null);
 }
 requireOK(same(sent,side.sent),'CDP command plan differs from recorded input');
 requireOK(side.transportComplete&&side.error==null&&side.trace?.length===points.length,'missing trusted delivery');
 for(const [i,e] of side.trace.entries()){
  const p=points[i];
  requireOK(e.trusted===true&&e.pointOK===true&&(p?Math.abs(e.x-p.x)<=1&&Math.abs(e.y-p.y)<=1:e.x===null&&e.y===null),'trusted delivery coordinates differ');
 }
}
export function replay(t,row){
 requireOK(row.executed===true&&row.networkIsolation===true&&row.process?.profileRootRemoved===true&&!row.process?.timedOut&&!row.cleanupError,'incomplete execution or cleanup');
 requireOK(row.fingerprint===sha(t)&&same(row.expected,t.expected),'fixture or expected value differs');
 transport(t,row.reference);transport(t,row.actual);
 const v=inputVerdict(row.actual,row.reference,t.expected,t.actions,t.coordinatePolicy);
 requireOK(v.referenceValid&&v.transportValid&&row.referenceValid===true&&row.transportValid===true&&v.actualValid===row.actualValid,'input oracle replay invalid');
 let status=v.status,visual=null;
 if(t.afterVisual){
  const a=row.afterVisual,s=t.afterVisual.samples;
  requireOK(a&&a.samples?.length===s.length&&Number.isInteger(a.changed)&&a.changed>=0&&a.changed<=a.pixels&&a.pixels===(t.viewport?.width??320)*(t.viewport?.height??200),'invalid visual evidence');
  requireOK(a.samples.every((x,i)=>x.x===s[i][0]&&x.y===s[i][1]&&same(x.expected,s[i][2])&&same(x.reference,s[i][2])),'native visual sentinel invalid');
  const valid=a.samples.every(x=>same(x.actual,x.expected))&&(t.afterVisual.exact===false||a.changed===0);
  requireOK(a.referenceValid===true&&a.actualValid===valid&&row.probeStatus===v.status,'visual oracle replay mismatch');
  if(status==='passed'&&!valid)status='failed';
  visual={samples:a.samples,exact:t.afterVisual.exact!==false,...(t.afterVisual.exact!==false?{changed:a.changed}:{})};
 }
 requireOK(status===row.status&&['passed','failed'].includes(status),'reported verdict differs from replay');
 // Absolute host placement may vary; compare accepted projected coordinates
 // by the logical native oracle, not by host origin. Failed observations remain raw.
 const actualValue=t.coordinatePolicy&&v.actualValid?t.expected:row.actual.value;
 return {status,actual:actualValue,reference:row.reference.value,targetDelivery:row.actual.trace.map(e=>e.targetOK),visual};
}
export function auditInteractions(baseline,full,selected,cases,expectedCommit){
 const issues=[],changes=[],rows=[],expected=index(cases.filter(t=>t.suite==='local-interaction'&&!t.skip)),prior=index(baseline.rows);
 const issue=(category,id,detail)=>issues.push({category,id,detail});
 requireOK(baseline.schema===1&&prior.size>0,'invalid baseline');
 const reports={full,selected};
 const maps={};
 for(const [mode,d] of Object.entries(reports)){
  const m=d.meta;
  if(!m?.commit||expectedCommit&&m.commit!==expectedCommit||m.dirty!==''||!m.ci||!m.network?.loopbackOnly)issue('provenance',mode,'clean isolated report required');
  for(const k of ['commit','ci','node','engineBase','externalRevisions'])if(!same(m?.[k],full.meta?.[k]))issue('provenance',mode,k+' differs');
  if(m?.node!==baseline.provenance.node||!same(m?.externalRevisions,baseline.provenance.externalRevisions))issue('environment-review',mode,'Node/upstream revision differs');
  if(!m?.watchdog?.timedOut||m.watchdog.signal!=='SIGKILL'||!m.watchdog.profileRootRemoved)issue('control',mode,'watchdog missing');
  maps[mode]=index(d.results);
  const c=maps[mode].get('control-wrong-oracle');
  if(!(c?.executed&&c.status==='failed'&&c.actual?.value===2&&c.reference?.value===2&&c.expected===3&&c.process?.profileRootRemoved))issue('control',mode,'wrong oracle missing');
  const ids=['control-wrong-oracle',...[...expected.keys()].sort()];
  if(mode==='full'&&m?.selection)issue('selection',mode,'full report required');
  if(mode==='selected'&&(m?.selection?.category!=='local-interaction'||!same(m.selection.ids,ids)||d.selectedExecution?.planned!==expected.size||d.selectedExecution?.fresh!==expected.size||d.selectedExecution?.executed!==expected.size||d.selectedExecution?.recovered!==0||d.results.some(r=>r.executed&&!ids.includes(r.id))))issue('selection',mode,'fresh exact interaction selection required');
  const relevant=d.results.filter(r=>r.suite==='local-interaction');
  if(relevant.length!==expected.size||relevant.some(r=>!expected.has(r.id)))issue('inventory',mode,'missing or extra interaction IDs');
 }
 for(const [id,b] of prior){
  const t=expected.get(id);
  if(!t||sha(t)!==b.fingerprint)issue('fixture-review',id,'protected interaction fixture missing or changed');
  if(!['passed','failed'].includes(b.status))issue('baseline',id,'invalid baseline status');
 }
 for(const [id,t] of expected){
  const observed={};
  for(const mode of ['full','selected']){
   const r=maps[mode].get(id);
   try{requireOK(r?.chrome===baseline.provenance.chrome,'Chromium differs');observed[mode]=replay(t,r);}
   catch(e){issue('evidence',id,{mode,error:String(e)});}
  }
  if(observed.full&&observed.selected){
   if(!same(observed.full,observed.selected))issue('repeat-disagreement',id,'full vs selected semantics differ');
   const b=prior.get(id);
   if(b&&b.status!==observed.full.status)changes.push({id,before:b.status,after:observed.full.status});
   if(b?.status==='passed'&&(observed.full.status!=='passed'||observed.selected.status!=='passed'))issue('regression',id,'previous pass lost');
  }
  rows.push({id,baseline:prior.get(id)?.status??null,...observed});
 }
 return {schema:1,commit:full.meta.commit,ci:full.meta.ci,baseline:baseline.provenance,protected:prior.size,active:expected.size,compared:rows.filter(r=>r.full&&r.selected).length,passed:issues.length===0,issues,changes,rows};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [baseline,full,selected,out]=process.argv.slice(2);requireOK(out,'usage: interaction-audit.mjs BASELINE FULL SELECTED OUT');
 const {interactionCases}=await import('./interaction-cases.mjs');
 const read=p=>JSON.parse(readFileSync(p,'utf8'));
 const result=auditInteractions(read(baseline),read(full),read(selected),interactionCases,process.env.GITHUB_SHA);
 writeFileSync(out,JSON.stringify(result,null,2));
 console.log(JSON.stringify({protected:result.protected,active:result.active,compared:result.compared,passed:result.passed,issues:result.issues,changes:result.changes}));
 if(!result.passed)process.exitCode=1;
}
