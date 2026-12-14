import {readFileSync,writeFileSync,mkdirSync,renameSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const invariant=(ok,msg)=>{if(!ok)throw Error(msg)};
const unique=(rows)=>{const map=new Map();for(const row of rows){invariant(!map.has(row.id),'duplicate row '+row.id);map.set(row.id,row)}return map};
const genuine=r=>r?.executed===true&&r.control===true&&r.status==='failed'&&r.actual?.value===2&&r.reference?.value===2&&r.expected===3&&r.process?.profileRootRemoved===true;
const terminal=r=>r?.executed===true&&['passed','failed','blocked'].includes(r.status)&&r.process?.profileRootRemoved===true;
export function aggregateShards(full,shards){
 invariant(full.meta?.commit&&full.meta?.ci&&full.meta?.network?.loopbackOnly===true,'invalid full provenance');
 const all=unique(full.results);
 const expected=full.results.filter(r=>r.suite==='test262').map(r=>r.id).sort();
 invariant(expected.length>0,'no full Test262 rows');
 invariant(genuine(all.get('control-wrong-oracle')),'full wrong-oracle control failed');
 invariant(shards.length===3,'expected three shards');
 const results=[],controls=[],seen=new Set(),disagreements=[],infra=[];
 for(const [index,report] of shards.entries()){
  const m=report.meta,s=m?.selection;
  for(const key of ['commit','ci','engineBase','externalRevisions','node'])invariant(JSON.stringify(m?.[key])===JSON.stringify(full.meta[key]),'provenance mismatch '+key+' shard '+index);
  invariant(m.network?.loopbackOnly===true,'non-isolated shard '+index);
  const ids=expected.filter((_,i)=>i%3===index);
  invariant(s?.category==='test262'&&s.shard?.index===index&&s.shard?.total===3&&s.limit===null&&s.eligible===expected.length,'invalid shard selection '+index);
  invariant(JSON.stringify(s.ids)===JSON.stringify(['control-wrong-oracle',...ids]),'selection differs from expected partition '+index);
  const map=unique(report.results);
  const control=map.get('control-wrong-oracle');
  invariant(genuine(control),'wrong-oracle control failed in shard '+index);
  controls.push({shard:index,row:control});
  invariant(report.results.every(r=>!r.executed||s.ids.includes(r.id)),'unexpected execution in shard '+index);
  for(const id of ids){
   const row=map.get(id),prior=all.get(id);
   invariant(terminal(row)&&terminal(prior),'missing or incomplete execution '+id);
   invariant(!seen.has(id),'duplicate executed ID '+id);seen.add(id);
   invariant(row.suite==='test262'&&row.fingerprint&&row.fingerprint===prior.fingerprint,'fingerprint mismatch '+id);
   if(row.status==='blocked'&&row.blockKind!=='capability'||prior.status==='blocked'&&prior.blockKind!=='capability')infra.push(id);
   if(row.status!==prior.status||row.blockKind!==prior.blockKind)disagreements.push({id,full:prior.status,shard:row.status,fullBlock:prior.blockKind,shardBlock:row.blockKind});
   results.push({...row,shard:index,sourceReport:'shards/conformance-scale-'+index+'/lab-results/index.html'});
  }
 }
 invariant(seen.size===expected.length,'incomplete shard union');
 results.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 const counts={passed:0,failed:0,blocked:0};for(const r of results)counts[r.status]++;
 return {schema:1,commit:full.meta.commit,ci:full.meta.ci,engineBase:full.meta.engineBase,externalRevisions:full.meta.externalRevisions,denominator:expected.length,executed:results.length,counts,controls,infra,disagreements,results};
}
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function aggregateHTML(data){
 return '<!doctype html><html lang="en"><meta charset="utf-8"><title>Aurora Test262 shards</title><style>body{font:16px system-ui;margin:2rem;max-width:1100px}table{border-collapse:collapse;width:100%}th,td{padding:.5rem;text-align:left;border-bottom:1px solid #ccc;overflow-wrap:anywhere}code{font-size:.85em}</style><h1>Aurora Test262 shard aggregate</h1><p>Commit <code>'+esc(data.commit)+'</code> · CI '+esc(data.ci)+'</p><p>'+data.executed+'/'+data.denominator+' executed · '+data.counts.passed+' passed · '+data.counts.failed+' failed · '+data.counts.blocked+' blocked · '+data.disagreements.length+' full/shard disagreements · '+data.infra.length+' infrastructure blocks.</p><p>Selected tests only. No universal compatibility or performance claim. <a href="report.json">Structured report</a></p><table><thead><tr><th>Test ID</th><th>Status</th><th>Evidence</th></tr></thead><tbody>'+data.results.map(r=>'<tr><td><code>'+esc(r.id)+'</code></td><td>'+esc(r.status)+'</td><td><a href="'+esc(r.sourceReport)+'">Shard '+r.shard+'</a></td></tr>').join('')+'</tbody></table></html>';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const root=process.argv[2],fullPath=process.argv[3];
 invariant(root&&fullPath,'usage: aggregate.mjs OUTPUT FULL_REPORT');
 const read=p=>JSON.parse(readFileSync(p,'utf8'));
 const d=aggregateShards(read(fullPath),[0,1,2].map(i=>read(join(root,'shards','conformance-scale-'+i,'lab-results','report.json'))));
 mkdirSync(root,{recursive:true});
 for(const [name,content] of [['report.json',JSON.stringify(d,null,2)],['index.html',aggregateHTML(d)]]){writeFileSync(join(root,name+'.tmp'),content);renameSync(join(root,name+'.tmp'),join(root,name));}
 console.log(JSON.stringify({executed:d.executed,counts:d.counts,infra:d.infra,disagreements:d.disagreements}));
 if(d.infra.length||d.disagreements.length)process.exitCode=1;
}
