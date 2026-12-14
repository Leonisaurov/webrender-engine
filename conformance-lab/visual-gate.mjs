import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const key=p=>p.id+'::'+p.pair;
function unique(rows){const map=new Map();for(const p of rows){if(!p.id||!p.pair||map.has(key(p)))throw Error('Duplicate or invalid visual pair '+key(p));map.set(key(p),p)}return map;}
export function compareVisualBaseline(baseline,report){
 if(baseline.schema!==1||report.schema!==1||!Array.isArray(baseline.pairs)||!baseline.pairs.length||!Array.isArray(report.pairs))throw Error('Invalid visual baseline or report');
 const prior=unique(baseline.pairs),current=unique(report.pairs),issues=[],rows=[];
 for(const [id,p] of prior){
  const r=current.get(id);let category='exact-retained';
  if(!r)category='missing-evidence';
  else if(r.control||r.width!==p.width||r.height!==p.height)category='incomparable';
  else if(r.referencePixelSha256!==p.referencePixelSha256)category='reference-review';
  else if(r.changed!==0||r.actualPixelSha256!==p.referencePixelSha256)category='visual-regression';
  else if(r.status!=='passed')category='conformance-review';
  const row={id:p.id,pair:p.pair,category,previousReference:p.referencePixelSha256,currentReference:r?.referencePixelSha256??null,changed:r?.changed??null};
  rows.push(row);if(category!=='exact-retained')issues.push(row);
 }
 if(report.issues?.length)issues.push({category:'audit-issues',issues:report.issues});
 return {schema:1,commit:report.commit,ci:report.ci,baseline:baseline.provenance,protectedPairs:prior.size,retained:rows.filter(r=>r.category==='exact-retained').length,passed:issues.length===0,rows,issues};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [baseline,report,out]=process.argv.slice(2);if(!out)throw Error('usage: visual-gate.mjs BASELINE REPORT OUTPUT');
 const read=p=>JSON.parse(readFileSync(p,'utf8'));
 const d=compareVisualBaseline(read(baseline),read(report));writeFileSync(out,JSON.stringify(d,null,2));console.log(JSON.stringify({protectedPairs:d.protectedPairs,retained:d.retained,passed:d.passed,issues:d.issues}));if(!d.passed)process.exitCode=1;
}
