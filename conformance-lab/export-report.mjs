import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join,basename} from 'node:path';
import {reportHTML} from './report.mjs';
const [dir='lab-results']=process.argv.slice(2);
const data=JSON.parse(readFileSync(join(dir,'report.json'),'utf8'));
const safeName=n=>typeof n==='string'&&n===basename(n)&&!n.includes('..');
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let html=reportHTML(data);
const countsBySpec={};
for(const r of data.results){const k=r.spec;(countsBySpec[k]??={});countsBySpec[k][r.status]=(countsBySpec[k][r.status]??0)+1}
const group='<h2>Coverage by specification (selected inventory)</h2><table><thead><tr><th>Specification</th><th>Passed</th><th>Failed</th><th>Blocked</th><th>Unsupported</th><th>Omitted</th><th>Not executed</th></tr></thead><tbody>'+Object.entries(countsBySpec).map(([k,v])=>'<tr><td>'+escape(k)+'</td>'+['passed','failed','blocked','unsupported','omitted','not-executed'].map(s=>'<td>'+(v[s]??0)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
let regression='';
if(existsSync(join(dir,'regressions.json'))){
 const reg=JSON.parse(readFileSync(join(dir,'regressions.json')));
 regression='<h2>Baseline comparison</h2><p>'+escape(reg.before.commit)+' → '+escape(reg.after.commit)+'</p><p>'+escape(JSON.stringify(reg.counts))+'</p><details><summary>Comparison rows</summary><pre>'+escape(JSON.stringify(reg.rows,null,2))+'</pre></details>';
}
const measured=data.results.filter(r=>r.executed&&Number.isFinite(r.probeDurationMs)).sort((a,b)=>b.probeDurationMs-a.probeDurationMs);
const perf='<h2>Runtime and infrastructure</h2><p>Probe duration includes browser startup and is not an engine-only benchmark. '+measured.length+' measured cases. '+data.results.filter(r=>r.cleanupError).length+' CDP cleanup warnings; '+data.results.filter(r=>r.executed&&r.process?.profileRootRemoved===false).length+' residual temp roots.</p><p>Watchdog: '+escape(JSON.stringify(data.meta.watchdog??null))+'</p><details><summary>Ten slowest probes</summary><pre>'+escape(JSON.stringify(measured.slice(0,10).map(r=>({id:r.id,ms:r.probeDurationMs})),null,2))+'</pre></details>';
html=html.replace('<p><a href="report.json">Raw JSON',group+regression+perf+'<p><a href="report.json">Raw JSON');
for(const r of data.results){
 for(const p of Object.values(r.paths??{})){
  if(!safeName(p)||!existsSync(join(dir,p)))throw Error('Missing/unsafe image evidence '+p);
  const uri='data:image/png;base64,'+readFileSync(join(dir,p)).toString('base64');
  html=html.replaceAll('href="'+escape(p)+'"','href="'+uri+'"').replaceAll('src="'+escape(p)+'"','src="'+uri+'"');
 }
 for(const p of [r.log,r.rawReport]){
  if(!p||!safeName(p)||!existsSync(join(dir,p)))continue;
  const uri='data:text/plain;charset=utf-8;base64,'+readFileSync(join(dir,p)).toString('base64');
  html=html.replaceAll('href="'+escape(p)+'"','href="'+uri+'"');
 }
}
html=html.replace('href="report.json"','download="report.json" href="data:application/json;base64,'+Buffer.from(JSON.stringify(data,null,2)).toString('base64')+'"');
writeFileSync(join(dir,'standalone.html'),html);
console.log('Standalone report generated from actual evidence:',join(dir,'standalone.html'));
