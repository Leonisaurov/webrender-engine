import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const dir=process.argv[2]??'lab-performance';
const reports=[1,2,3].map(i=>JSON.parse(readFileSync(join(dir,'round-'+i,'report.json'))));
const ids=['es-map','css-selector','layout-grid'];
const sorted=a=>[...a].sort((a,b)=>a-b);
const stats=a=>{const s=sorted(a);return {n:s.length,min:s[0],median:s[Math.floor(s.length/2)],max:s.at(-1),p90:s[Math.ceil(.9*s.length)-1],samples:a}};
const results=ids.map(id=>{
 const rows=reports.map(d=>d.results.find(r=>r.id===id));
 if(rows.some(r=>r?.status!=='passed'||!r.measurement?.valid||r.measurement.actual.length!==5||r.measurement.reference.length!==5))return {id,status:'blocked',reason:'one or more workload validations failed',rows};
 const iter=rows[0].measurement.iterations;
 return {id,status:'measured',iterations:iter,actualBatchMs:stats(rows.flatMap(r=>r.measurement.actual.map(s=>s.ms))),referenceBatchMs:stats(rows.flatMap(r=>r.measurement.reference.map(s=>s.ms))),coldProbeMs:stats(rows.map(r=>r.probeDurationMs))};
});
const summary={meta:reports[0].meta,method:'three independent Chromium processes per workload; one excluded warm-up per side, five alternating batches per process; elapsed host timer, not direct engine speed ratio; cached read workload, not full layout benchmark',results};
writeFileSync(join(dir,'performance.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify(results.map(r=>({id:r.id,status:r.status,actualMedian:r.actualBatchMs?.median,referenceMedian:r.referenceBatchMs?.median}))));
if(results.some(r=>r.status!=='measured'))process.exitCode=1;
