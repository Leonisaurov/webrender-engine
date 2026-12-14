import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {PNG} from 'pngjs';
const dir=process.argv[2]??'lab-endurance';
const reports=[1,2,3].map(i=>JSON.parse(readFileSync(join(dir,'round-'+i,'report.json'))));
const ids=['endurance-grid-aurora','endurance-grid-chromium','endurance-flex-aurora','endurance-flex-chromium'];
const results=ids.map(id=>{
 const rows=reports.map(r=>r.results.find(x=>x.id===id));
 const complete=rows.every(r=>r?.executed&&r.status!=='blocked'&&r.batches?.length===24&&r.captures?.length===6&&new Set(r.captures.map(c=>c.width+':'+c.color.join(','))).size===6&&r.process?.memory?.completePssSamples>0);
 return {id,complete,statuses:rows.map(r=>r?.status),geometry:rows.map(r=>r?.geometry??null),captures:rows.map(r=>r?.captures?.map(c=>({step:c.step,width:c.width,color:c.color,changed:c.changed}))??[]),memory:rows.map(r=>{const m=r?.process?.memory;return {peakSampledRssKiB:m?.peakSampledRssKiB??null,peakSampledPssKiB:m?.peakSampledPssKiB??null,completePssSamples:m?.completePssSamples??0,peakProcesses:m?.peakProcesses??null}})};
});
const comparisons=[];
for(let round=1;round<=3;round++)for(const layout of ['grid','flex']){
 const a=reports[round-1].results.find(r=>r.id==='endurance-'+layout+'-aurora'),b=reports[round-1].results.find(r=>r.id==='endurance-'+layout+'-chromium');
 for(const c of a?.captures??[]){
  const other=b?.captures?.find(x=>x.step===c.step);if(!other)continue;
  const p=PNG.sync.read(readFileSync(join(dir,'round-'+round,c.path))),q=PNG.sync.read(readFileSync(join(dir,'round-'+round,other.path)));
  let changed=0;if(p.width!==q.width||p.height!==q.height)throw Error('mismatched dimensions');
  for(let i=0;i<p.data.length;i+=4)if([0,1,2,3].some(j=>p.data[i+j]!==q.data[i+j]))changed++;
  comparisons.push({round,layout,step:c.step,changed,pixels:p.width*p.height});
 }
}
const summary={meta:reports[0].meta,method:'Three fresh processes per engine and layout, 600 mutations each, 24 batches, six distinct width/color captures independently checked against analytic color oracle. PSS/RSS covers worker plus single browser and its processes, not engine-internal memory. Browser host UI differs for Aurora; no claim of pure engine memory or leak freedom.',results,comparisons};
writeFileSync(join(dir,'endurance.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify({results:results.map(r=>({id:r.id,complete:r.complete,statuses:r.statuses,geometry:r.geometry,memory:r.memory})),comparisons:comparisons.length,identical:comparisons.filter(c=>c.changed===0).length}));
if(results.some(r=>!r.complete)||comparisons.length!==36)process.exitCode=1;
