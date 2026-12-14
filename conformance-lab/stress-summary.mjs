import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const dir=process.argv[2]??'lab-stress';
const reports=[1,2,3].map(i=>JSON.parse(readFileSync(join(dir,'round-'+i,'report.json'))));
function stats(a){const s=a.filter(Number.isFinite).sort((a,b)=>a-b);return {n:s.length,min:s[0]??null,median:s.length?s[Math.floor(s.length/2)]:null,max:s.at(-1)??null,p90:s.length?s[Math.ceil(.9*s.length)-1]:null}}
const results=['stress-relayout-grid','stress-relayout-flex'].map(id=>{
 const rows=reports.map(r=>r.results.find(x=>x.id===id));
 const complete=rows.every(r=>r?.executed&&r.status!=='blocked'&&r.frames?.length===24&&r.frames.filter(f=>f.visual).length===4&&r.process?.memory?.completeRssSamples>0);
 return {id,complete,statuses:rows.map(r=>r?.status),frames:rows.map(r=>({total:r?.frames?.length??0,geometryActual:r?.frames?.filter(f=>f.geometryActual).length??0,geometryReference:r?.frames?.filter(f=>f.geometryReference).length??0,captureActual:r?.frames?.filter(f=>f.visual?.actualValid).length??0,captureReference:r?.frames?.filter(f=>f.visual?.referenceValid).length??0})),actualMutationLayoutPaintMs:stats(rows.flatMap(r=>r?.stress?.actualTimes??[])),referenceMutationForcedGeometryMs:stats(rows.flatMap(r=>r?.stress?.referenceTimes??[])),memory:rows.map(r=>{const m=r?.process?.memory;return {peakSampledRssKiB:m?.peakSampledRssKiB??null,peakSampledPssKiB:m?.peakSampledPssKiB??null,completeRssSamples:m?.completeRssSamples??0,completePssSamples:m?.completePssSamples??0,peakProcesses:m?.peakProcesses??null}})};
});
const summary={meta:reports[0].meta,method:'3 fresh sessions per layout; 24 sequential width and color mutations each; 4 paired pixel captures per session. Timings intentionally different scopes; memory samples cover worker + shared Chromium process tree, not isolated engines; sampled peaks are not true maxima.',results};
writeFileSync(join(dir,'stress.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify(summary.results));
if(results.some(r=>!r.complete))process.exitCode=1;
