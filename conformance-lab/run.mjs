import {cases} from './cases.mjs';
import {manifest} from './upstream.mjs';
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync,openSync,closeSync,renameSync,unlinkSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {performance} from 'node:perf_hooks';
import {reportHTML} from './report.mjs';
const base='http://127.0.0.1:3000';
const legacy=process.argv.includes('--legacy');
const out=resolve(process.env.LAB_OUT||(legacy?'lab-baseline':'lab-results'));
mkdirSync(out,{recursive:true});
const git=(...args)=>{try{return execFileSync('git',args,{encoding:'utf8'}).trim()}catch{return null}};
const suites=legacy?[
 {id:'legacy-unit',spec:'Mixed',module:'tests/unit-tests.mjs',command:'test',report:'tests/unit-results.json'},
 {id:'legacy-features',spec:'Mixed',module:'tests/features.mjs',command:'test:features',report:'tests/feature-results.json'},
 {id:'legacy-interactions',spec:'Mixed',module:'tests/interactions.mjs',command:'test:interactions',report:'tests/interaction-results.json'}
]:cases;
const results=suites.map(({id,spec,module,control,skip,reason,suite,source})=>({id,spec,module,control:!!control,suite:suite||'local',source,status:skip||'not-executed',reason,executed:false}));
const meta={schema:1,commit:git('rev-parse','HEAD'),dirty:git('status','--porcelain','--untracked-files=no'),node:process.version,generated:new Date().toISOString(),suite:legacy?'legacy process exit only':'authored D1',externalRevisions:legacy?{}:manifest.revisions,platform:process.platform,ci:process.env.GITHUB_RUN_ID||null};
function save(){
 const regular=results.filter(r=>!r.control&&r.spec!=='LAB'&&!['WPT','Test262'].includes(r.spec));
 const counts=Object.fromEntries(['passed','failed','unsupported','omitted','blocked','not-executed'].map(s=>[s,regular.filter(r=>r.status===s).length]));
 const external={};for(const suite of ['wpt','test262']){const selected=results.filter(r=>r.suite===suite);external[suite]={denominator:selected.length,executed:selected.filter(r=>r.executed).length,counts:Object.fromEntries(Object.keys(counts).map(s=>[s,selected.filter(r=>r.status===s).length]))}};
 const data={meta,counts,denominator:regular.length,executed:regular.filter(r=>r.executed).length,external,results};
 writeFileSync(join(out,'report.json.tmp'),JSON.stringify(data,null,2));renameSync(join(out,'report.json.tmp'),join(out,'report.json'));
 writeFileSync(join(out,'index.html.tmp'),reportHTML(data));renameSync(join(out,'index.html.tmp'),join(out,'index.html'));
}
function killTree(root){
 // CDP launches detached Chromium. On Linux discover descendant groups before killing.
 const parents=new Map();
 for(const n of readdirSync('/proc').filter(n=>/^\d+$/.test(n))){
  try{const s=readFileSync('/proc/'+n+'/stat','utf8');const a=s.slice(s.lastIndexOf(')')+2).split(' ');parents.set(+n,{parent:+a[1],group:+a[2]});}catch{}
 }
 const ids=[root];for(let i=0;i<ids.length;i++)for(const [pid,p] of parents)if(p.parent===ids[i]&&!ids.includes(pid))ids.push(pid);
 for(const pid of ids.reverse()){try{if(parents.get(pid)?.group===pid)process.kill(-pid,'SIGKILL');else process.kill(pid,'SIGKILL')}catch{}}
}
function run(cmd,args,id,ms){
 return new Promise(resolve=>{
  const fd=openSync(join(out,id+'.log'),'w');const start=performance.now();
  const proc=spawn(cmd,args,{stdio:['ignore',fd,fd],env:{...process.env,BASE_URL:base},detached:true});closeSync(fd);
  let timedOut=false; const timer=setTimeout(()=>{timedOut=true;try{killTree(proc.pid)}catch{proc.kill('SIGKILL')}},ms);
  proc.on('error',e=>{clearTimeout(timer);resolve({error:String(e),durationMs:performance.now()-start})});
  proc.on('close',(code,signal)=>{clearTimeout(timer);resolve({code,signal,timedOut,durationMs:Math.round(performance.now()-start)})});
 });
}
save();
if(process.platform!=='linux')throw Error('D1 process-tree supervisor is Linux only');
if(!existsSync('dist/index.html'))throw Error('Run npm run build first');
if(!(await fetch(base+'/').then(r=>r.ok).catch(()=>false)))throw Error('Start npm run serve on port 3000');
if(!legacy){
 mkdirSync('dist/lab-fixtures',{recursive:true});
 for(const t of cases)if(t.html){for(const [name,html] of [[t.fixture||t.id+'.html',t.html],[t.referenceFixture,t.referenceHTML]])if(name&&html){const p=join('dist/lab-fixtures',name);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,html)}}
}
for(const [i,t] of suites.entries()){
 if(t.skip)continue;
 const path=join(out,t.id+'.json');
 // stale reports must never become evidence of this run.
 if(existsSync(path))throw Error('Use a fresh LAB_OUT directory: '+path);
 if(legacy&&existsSync(t.report))unlinkSync(t.report);
 const r=await run(legacy?'npm':process.execPath,legacy?['run',t.command]:['conformance-lab/worker.mjs',t.id,out,base],t.id,legacy?90000:30000);
 let observed={status:'blocked'};
 if(!legacy&&existsSync(path))observed=JSON.parse(readFileSync(path,'utf8'));
 if(legacy){
  observed={status:'blocked',reason:'no newly written assertion report'};
  if(existsSync(t.report)){
   const raw=readFileSync(t.report,'utf8');writeFileSync(path,raw);
   try{const d=JSON.parse(raw);const list=d.cases??d.casos??d.results;
    if(!Array.isArray(list)||d.total!==list.length||!Number.isInteger(d.passed)||d.passed!==list.filter(x=>!!x.ok).length)throw Error('invalid legacy assertion report');
    observed={status:d.passed===d.total&&r.code===0?'passed':'failed',assertions:{passed:d.passed,total:d.total,failed:d.total-d.passed},reason:'fresh assertion report',rawReport:t.id+'.json'};
   }catch(e){observed={status:'blocked',reason:String(e),rawReport:t.id+'.json'}}
  }
 }
 if(r.timedOut||r.error||(!legacy&&r.code!==0))observed={...observed,status:'blocked',reason:r.timedOut?'wall-clock timeout':r.error||'worker nonzero exit'};
 results[i]={...results[i],...observed,executed:true,process:r,log:t.id+'.log'};
 console.log(t.id,results[i].status,r.durationMs+'ms');
 save();
}
if(!legacy){
 const control=results.find(r=>r.control);
 const genuine=control?.status==='failed'&&control.actual?.value===2&&control.reference?.value===2&&control.expected===3;
 if(!genuine||!results.some(r=>!r.control&&r.status==='passed'))process.exitCode=1;
}
