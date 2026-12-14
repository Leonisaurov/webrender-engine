// An existing failed WPT file can still regress on individual passing assertions.
// Keep assertion identities and native oracle separate from guest improvements.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const invariant=(ok,msg)=>{if(!ok)throw Error(msg)};
const order=(a,b)=>a.name<b.name?-1:a.name>b.name?1:0;
export function assertionRows(row){
 invariant(row?.executed===true&&row.suite==='wpt'&&row.process?.profileRootRemoved===true&&!row.process?.timedOut&&!row.cleanupError,'missing execution/cleanup');
 const sides=['reference','actual'].map(side=>{
  const v=row[side]?.value;
  invariant(v?.status===0&&Array.isArray(v.tests)&&v.tests.length>0,'incomplete '+side+' harness');
  invariant(v.tests.every(t=>typeof t.name==='string'&&Number.isInteger(t.status)&&t.status>=0&&t.status<=4)&&new Set(v.tests.map(t=>t.name)).size===v.tests.length,'invalid '+side+' assertion identities');
  return [...v.tests].sort(order);
 });
 const [reference,actual]=sides;
 invariant(reference.length===actual.length&&reference.every((r,i)=>r.name===actual[i].name),'guest/reference identities disagree');
 return reference.map((r,i)=>({name:r.name,reference:r.status,actual:actual[i].status}));
}
const oracleHash=rows=>hash(rows.map(r=>[r.name,r.reference]));
export function freezeSubtests(report,provenance){
 invariant(report.meta?.commit===provenance.commit&&report.meta?.ci===provenance.ci&&!report.meta.selection&&report.meta.dirty===''&&report.meta.network?.loopbackOnly,'freeze needs a verified full isolated report');
 const rows=report.results.filter(r=>r.suite==='wpt'&&Array.isArray(r.subtestComparisons)&&r.subtestComparisons.length).map(r=>{
  const a=assertionRows(r);
  return {id:r.id,fingerprint:r.fingerprint,count:a.length,oracleSha256:oracleHash(a),passingIndices:a.flatMap((t,i)=>t.reference===0&&t.actual===0?[i]:[])};
 });
 invariant(rows.length>0,'no valid assertions');
 invariant(rows.length===report.wptSubtests.files&&rows.reduce((n,r)=>n+r.count,0)===report.wptSubtests.oracleComparison.compared,'freeze projection differs from report totals');
 invariant(rows.reduce((n,r)=>n+r.passingIndices.length,0)===report.wptSubtests.oracleComparison.agreedPass,'freeze passing totals differ');
 return {schema:1,provenance,rows};
}
export function compareSubtests(baseline,report,expectedCommit){
 invariant(baseline.schema===1&&Array.isArray(baseline.rows)&&baseline.rows.length&&Array.isArray(report.results),'invalid input');
 const issues=[],rows=[],map=new Map();
 const issue=(category,id,detail)=>issues.push({category,id,detail});
 for(const r of report.results){invariant(r.id&&!map.has(r.id),'duplicate report ID');map.set(r.id,r);}
 const m=report.meta;
 if(!m?.commit||expectedCommit&&m.commit!==expectedCommit||m.dirty!==''||m.selection||!m.network?.loopbackOnly)issue('provenance',null,'full clean isolated report required');
 if(m?.node!==baseline.provenance.node||JSON.stringify(m?.externalRevisions)!==JSON.stringify(baseline.provenance.externalRevisions))issue('environment-review',null,'Node/upstream differs');
 const seen=new Set();let protectedPassing=0,retained=0,compared=0,newPassing=0;
 for(const b of baseline.rows){
  invariant(b.id&&!seen.has(b.id)&&Number.isSafeInteger(b.count)&&b.count>0&&Array.isArray(b.passingIndices)&&new Set(b.passingIndices).size===b.passingIndices.length&&b.passingIndices.every(i=>Number.isSafeInteger(i)&&i>=0&&i<b.count)&&/^[a-f0-9]{64}$/.test(b.oracleSha256),'invalid baseline row');seen.add(b.id);
  protectedPassing+=b.passingIndices.length;
  const r=map.get(b.id);
  if(!r||r.fingerprint!==b.fingerprint){issue('fixture-review',b.id,'missing or changed fixture');continue;}
  if(r.chrome!==baseline.provenance.chrome){issue('environment-review',b.id,'Chromium differs');continue;}
  let a;try{a=assertionRows(r)}catch(e){issue('incomplete',b.id,String(e));continue;}
  if(a.length!==b.count||oracleHash(a)!==b.oracleSha256){issue('oracle-review',b.id,'assertion names/count/native status changed');continue;}
  compared+=a.length;
  const prior=new Set(b.passingIndices),regressions=[],improvements=[];
  for(const [i,t] of a.entries()){
   if(prior.has(i)){
    if(t.actual===0)retained++;
    else{regressions.push({name:t.name,status:t.actual});issue('subtest-regression',b.id,{name:t.name,actualStatus:t.actual});}
   }else if(t.reference===0&&t.actual===0){newPassing++;improvements.push(t.name);}
  }
  rows.push({id:b.id,count:a.length,protectedPassing:prior.size,regressions,improvements});
 }
 return {schema:1,commit:m?.commit,ci:m?.ci,baseline:baseline.provenance,files:seen.size,compared,protectedPassing,retained,newPassing,passed:issues.length===0,issues,rows};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [baseline,report,out]=process.argv.slice(2);invariant(out,'usage: subtest-gate.mjs BASELINE REPORT OUTPUT');
 const read=p=>JSON.parse(readFileSync(p,'utf8'));
 const d=compareSubtests(read(baseline),read(report),process.env.GITHUB_SHA);writeFileSync(out,JSON.stringify(d,null,2));console.log(JSON.stringify({files:d.files,compared:d.compared,protectedPassing:d.protectedPassing,retained:d.retained,newPassing:d.newPassing,passed:d.passed,issues:d.issues}));if(!d.passed)process.exitCode=1;
}
