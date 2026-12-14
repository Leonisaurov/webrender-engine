import {cases} from './cases.mjs';
import {lifecycleCases,lifecycleHTML} from './lifecycle-policy.mjs';
import {selectCases} from './selection.mjs';
import {reusable,sealEvidence,restoreEvidence,buildIdentity} from './resume-policy.mjs';
import {manifest,harnessResources} from './upstream.mjs';
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync,openSync,closeSync,renameSync,unlinkSync,mkdtempSync,rmSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {performance} from 'node:perf_hooks';
import {tmpdir,release,arch,cpus} from 'node:os';
import {createHash} from 'node:crypto';
import {reportHTML} from './report.mjs';
import {sampleTree,summarizeMemory} from './memory.mjs';
const base='http://127.0.0.1:3000';
const legacy=process.argv.includes('--legacy');
const smoke=process.argv.includes('--smoke');
const perf=process.argv.includes('--perf');
const graph=process.argv.includes('--graph');
const infra=process.argv.includes('--infra');
const endurance=process.argv.includes('--endurance');
const lifecycle=process.argv.includes('--lifecycle');
const stress=process.argv.includes('--stress');
const selectionArgs=process.argv.slice(2).filter(a=>!['--legacy','--smoke','--perf','--graph','--infra','--endurance','--stress','--lifecycle'].includes(a));
const selection=selectCases(cases,selectionArgs);
if(selection&&(legacy||smoke||perf||graph||infra||endurance||stress||lifecycle))throw Error('Selection cannot be combined with legacy/special modes');
const selectionIds=selection?new Set(selection.ids):null;
const resumeFrom=process.env.LAB_RESUME_FROM;
const maxNew=process.env.LAB_MAX_NEW===undefined?null:Number(process.env.LAB_MAX_NEW);
if((resumeFrom||maxNew!==null)&&selection?.category!=='test262')throw Error('Recovery and bounded batches currently require --category=test262');
if(maxNew!==null&&(!/^\d+$/.test(process.env.LAB_MAX_NEW)||!Number.isSafeInteger(maxNew)||maxNew<1))throw Error('Invalid LAB_MAX_NEW');
const infraIds=new Set(['control-wrong-oracle',...cases.filter(c=>c.kind==='wpt-infra').map(c=>c.id)]);
const stressIds=new Set(['control-wrong-oracle','stress-relayout-grid','stress-relayout-flex']);
const graphIds=new Set(['control-wrong-oracle','wpt-list-grid-fuzzy','wpt-list-position-match-mismatch','lab-recursive-reference']);
const perfIds=new Set(['es-map','css-selector','layout-grid','control-wrong-oracle']);
const smokeIds=new Set(['html-entities','dom-reorder','es-map','css-selector','layout-box','sticky-horizontal-reference','paint-block','paint-svg','event-bubble','async-promise','control-wrong-oracle','test262-0-sloppy','test262-0-strict','wpt-body-background-propagation','wpt-selector-nth-last-of-type','test262-module-eval-this','wpt-timer-cross-clear','wpt-grid-fractional-fr','wpt-list-grid-fuzzy','wpt-list-position-match-mismatch','stress-relayout-grid','test262-module-early-strict-mode','wpt-grid-dynamic-display-001','lab-recursive-reference','wpt-flex-vertical-003','wpt-grid-safe-overflow']);
const out=resolve(process.env.LAB_OUT||(legacy?'lab-baseline':'lab-results'));
if(selection&&existsSync(out)&&readdirSync(out).length)throw Error('Use an empty LAB_OUT for selected execution');
mkdirSync(out,{recursive:true});
const git=(...args)=>{try{return execFileSync('git',args,{encoding:'utf8'}).trim()}catch{return null}};
const suites=legacy?[
 {id:'legacy-unit',spec:'Mixed',module:'tests/unit-tests.mjs',command:'test',report:'tests/unit-results.json'},
 {id:'legacy-features',spec:'Mixed',module:'tests/features.mjs',command:'test:features',report:'tests/feature-results.json'},
 {id:'legacy-interactions',spec:'Mixed',module:'tests/interactions.mjs',command:'test:interactions',report:'tests/interaction-results.json'}
]:lifecycle?[cases.find(c=>c.control),...lifecycleCases]:endurance?[cases.find(c=>c.control),...['grid','flex'].flatMap(layout=>['aurora','chromium'].map(side=>({id:'endurance-'+layout+'-'+side,spec:'LAB',module:'stability/'+layout,kind:'endurance',layout,side})))]:cases;
const results=suites.map(t=>({id:t.id,spec:t.spec,module:t.module,control:!!t.control,suite:t.suite||'local',source:t.source,status:t.skip||'not-executed',reason:t.reason,executed:false,fingerprint:createHash('sha256').update(JSON.stringify(t)).digest('hex')}));
const interfaces=process.platform==='linux'?readFileSync('/proc/net/dev','utf8').split('\n').slice(2).filter(l=>l.includes(':')).map(l=>l.split(':')[0].trim()).sort():[];
const isolated=interfaces.length===1&&interfaces[0]==='lo';
const meta={schema:1,...(selection?{selection}:{}),engineBase:'a08db2cf246e96a9b46f7dce81d098df64317be2',environment:{arch:arch(),kernel:release(),cpu:cpus()[0]?.model,cores:cpus().length},network:{interfaces,loopbackOnly:isolated},filesystem:{landlock:!!process.env.LAB_FS_GUARD,privateTmp:process.env.LAB_PRIVATE_TMP==='1'},commit:git('rev-parse','HEAD'),dirty:git('status','--porcelain','--untracked-files=no'),node:process.version,generated:new Date().toISOString(),suite:legacy?'legacy assertion reports':infra?'D6 WPT infrastructure controls':lifecycle?'D9 in-instance navigation lifecycle':endurance?'D5 single-engine endurance':stress?'D4 stress selection':graph?'D3.3 graph repeat selection':perf?'D3 performance selection':smoke?'D6 smoke selection':'D8 full selection',externalRevisions:legacy?{}:manifest.revisions,platform:process.platform,ci:process.env.GITHUB_RUN_ID||null};
function save(){
 const regular=results.filter(r=>!r.control&&r.spec!=='LAB'&&!['WPT','Test262'].includes(r.spec));
 const counts=Object.fromEntries(['passed','failed','unsupported','omitted','blocked','not-executed'].map(s=>[s,regular.filter(r=>r.status===s).length]));
 const external={};for(const suite of ['wpt','test262']){const selected=results.filter(r=>r.suite===suite);external[suite]={denominator:selected.length,executed:selected.filter(r=>r.executed).length,counts:Object.fromEntries(Object.keys(counts).map(s=>[s,selected.filter(r=>r.status===s).length]))}};
 const harnessCases=results.filter(r=>r.suite==='wpt'&&Array.isArray(r.actual?.value?.tests)&&Array.isArray(r.reference?.value?.tests));
 const subtests={files:harnessCases.length,actual:{},reference:{}};
 for(const side of ['actual','reference'])for(const r of harnessCases)for(const t of r[side].value.tests){const label=({0:'passed',1:'failed',2:'timeout',3:'not-run',4:'precondition-failed'})[t.status]??'unknown';subtests[side][label]=(subtests[side][label]??0)+1}
 const comparisons=results.flatMap(r=>r.subtestComparisons??[]);
 subtests.oracleComparison={compared:comparisons.length,agreedPass:comparisons.filter(t=>t.category==='agreed-pass').length,auroraNonpass:comparisons.filter(t=>t.category==='aurora-nonpass').length,referenceDisagreement:comparisons.filter(t=>t.category==='reference-disagreement').length};
 const blockKinds={};for(const r of results.filter(r=>r.executed&&r.status==='blocked')){const kind=r.blockKind??'unclassified';blockKinds[kind]=(blockKinds[kind]??0)+1;}
 const selected=selection?results.filter(r=>!r.control&&selectionIds.has(r.id)):null;
 const selectedExecution=selected?{planned:selected.length,executed:selected.filter(r=>r.executed).length,fresh:selected.filter(r=>r.executed&&!r.recovered).length,recovered:selected.filter(r=>r.recovered).length,counts:Object.fromEntries(Object.keys(counts).map(s=>[s,selected.filter(r=>r.status===s).length]))}:undefined;
 const data={meta,counts,denominator:regular.length,executed:regular.filter(r=>r.executed).length,external,wptSubtests:subtests,blockKinds,selectedExecution,results};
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
const realChrome=process.env.CHROMIUM_PATH||['/usr/bin/chromium-headless-shell','/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome'].find(p=>existsSync(p));
function killRecorded(path){
 const killed=[];if(!existsSync(path))return killed;
 for(const pid of new Set(readFileSync(path,'utf8').split(/\s+/).map(Number).filter(n=>Number.isInteger(n)&&n>1))){
  try{process.kill(-pid,'SIGKILL');killed.push(pid)}catch(e){if(e.code!=='ESRCH')console.error('group cleanup',pid,e.message)}
 }return killed;
}
function run(cmd,args,id,ms){
 return new Promise(finish=>{
  const fd=openSync(join(out,id+'.log'),'w');const start=performance.now();
  const profileRoot=mkdtempSync(join(tmpdir(),'aurora-lab-case-'));
  const pidfile=join(out,id+'.chrome-pids');writeFileSync(pidfile,'');
  const guard=process.env.LAB_FS_GUARD;
  const launch=guard&&!legacy?guard:cmd;
  const launchArgs=guard&&!legacy?[resolve('.'),out,profileRoot,cmd,...args]:args;
  const proc=spawn(launch,launchArgs,{stdio:['ignore',fd,fd],env:{PATH:process.env.PATH,LANG:'C.UTF-8',HOME:profileRoot,XDG_CONFIG_HOME:join(profileRoot,'config'),XDG_CACHE_HOME:join(profileRoot,'cache'),XDG_DATA_HOME:join(profileRoot,'data'),LAB_MEASURE:perf?'1':'0',BASE_URL:base,LAB_ISOLATED:isolated?'1':'0',CHROMIUM_PATH:resolve('conformance-lab/chrome-wrapper.sh'),LAB_REAL_CHROMIUM:realChrome,LAB_CHROME_PIDS:pidfile,TMPDIR:profileRoot},detached:true});closeSync(fd);
  const memorySamples=[];
  const track=id.startsWith('stress-relayout-')||id.startsWith('endurance-')||id.startsWith('lifecycle-');
  const takeSample=()=>{try{if(proc.pid)memorySamples.push({atMs:Math.round(performance.now()-start),...sampleTree(proc.pid)})}catch(e){console.error('memory sample',String(e))}};
  const sampler=track?setInterval(takeSample,250):null;
  if(track)takeSample();
  let timedOut=false; const timer=setTimeout(()=>{timedOut=true;killRecorded(pidfile);try{killTree(proc.pid)}catch{proc.kill('SIGKILL')}},ms);
  let spawnError;
  proc.on('error',e=>{spawnError=String(e)});
  proc.on('close',(code,signal)=>{
   clearTimeout(timer);if(sampler)clearInterval(sampler);
   const remainingGroupsKilled=killRecorded(pidfile);
   let profileCleanupError;
   try{rmSync(profileRoot,{recursive:true,force:true,maxRetries:12,retryDelay:100})}catch(e){profileCleanupError=String(e)}
   finish({code,signal,timedOut,error:spawnError,remainingGroupsKilled,profileCleanupError,profileRootRemoved:!existsSync(profileRoot),...(track?{memory:summarizeMemory(memorySamples)}:{}),durationMs:Math.round(performance.now()-start)});
  });
 });
}
if(process.platform!=='linux')throw Error('D1 process-tree supervisor is Linux only');
if(process.env.LAB_REQUIRE_ISOLATION==='1'&&!isolated)throw Error('Expected loopback-only network namespace; found '+interfaces.join(','));
if(!realChrome)throw Error('Chromium executable missing');
if(!existsSync('dist/index.html'))throw Error('Run npm run build first');
if(selection?.category==='test262'){
 meta.executionIdentity={buildSha256:buildIdentity('dist'),chromium:execFileSync(realChrome,['--version'],{encoding:'utf8'}).trim()};
 if(resumeFrom)meta.recovery=restoreEvidence(resolve(resumeFrom),out,meta,results);
}
save();
if(!(await fetch(base+'/').then(r=>r.ok).catch(()=>false)))throw Error('Start npm run serve on port 3000');
if(!legacy){
 mkdirSync('dist/resources',{recursive:true});
 for(const [name,code] of Object.entries(harnessResources))writeFileSync(join('dist/resources',name),code);
 mkdirSync('dist/lab-fixtures',{recursive:true});
 if(lifecycle)for(const n of [0,100,1000,3000])writeFileSync(join('dist/lab-fixtures','lifecycle-'+n+'.html'),lifecycleHTML(n));
 // Only the explicitly reviewed official reftest helper paths may be staged
 // at the HTTP root; never copy arbitrary fixture-controlled root paths.
 const roots=new Map(),allowedRoots=new Set(['common/rendering-utils.js','common/reftest-wait.js']);
 for(const t of cases.filter(c=>!selectionIds||selectionIds.has(c.id)))for(const [name,content] of Object.entries(t.rootResources??{})){
  if(!allowedRoots.has(name)||typeof content!=='string')throw Error('Unreviewed root resource '+name);
  if(roots.has(name)&&roots.get(name)!==content)throw Error('Conflicting root resource '+name);
  roots.set(name,content);
 }
 for(const [name,content] of roots){const p=join('dist',name);mkdirSync(dirname(p),{recursive:true});if(existsSync(p)&&readFileSync(p,'utf8')!==content)throw Error('Root resource collides with build '+name);writeFileSync(p,content)}
 const staged=new Map();
 for(const t of cases)for(const [name,content] of Object.entries(t.resources??{})){
  if(!name.startsWith('upstream/')||name.split('/').some(p=>p==='..'||p===''))throw Error('Unsafe fixture path '+name);
  if(staged.has(name)&&staged.get(name)!==content)throw Error('Conflicting fixture '+name);
  staged.set(name,content);
 }
 for(const [name,content] of staged){const p=join('dist/lab-fixtures',name);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,content)}
 for(const t of cases)if(t.html){for(const [name,html] of [[t.fixture||t.id+'.html',t.html],[t.referenceFixture,t.referenceHTML]])if(name&&html){const p=join('dist/lab-fixtures',name);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,html)}}
}
const watchdog=await run(process.execPath,['-e','setInterval(()=>{},1000)'],'watchdog-control',250);
meta.watchdog=watchdog;save();
if(!watchdog.timedOut||watchdog.signal!=='SIGKILL'||!watchdog.profileRootRemoved)throw Error('Watchdog control failed');
let freshCases=0,budgetStopped=false;
for(const [i,t] of suites.entries()){
 if(t.skip)continue;
 if(selectionIds&&!selectionIds.has(t.id))continue;
 if(results[i].recovered)continue;
 if(!t.control&&maxNew!==null&&freshCases>=maxNew){budgetStopped=true;break;}
 if(smoke&&!smokeIds.has(t.id))continue;
 if(perf&&!perfIds.has(t.id))continue;
 if(graph&&!graphIds.has(t.id))continue;
 if(infra&&!infraIds.has(t.id))continue;
 if(stress&&!stressIds.has(t.id))continue;
 if(t.suite&&!isolated){results[i]={...results[i],status:'blocked',reason:'Upstream execution requires a verified loopback-only network namespace'};save();continue;}
 const path=join(out,t.id+'.json');
 // stale reports must never become evidence of this run.
 if(existsSync(path))throw Error('Use a fresh LAB_OUT directory: '+path);
 if(legacy&&existsSync(t.report))unlinkSync(t.report);
 const r=await run(legacy?'npm':process.execPath,legacy?['run',t.command]:[t.kind==='lifecycle'?'conformance-lab/lifecycle-worker.mjs':t.kind==='endurance'?'conformance-lab/endurance-worker.mjs':'conformance-lab/worker.mjs',t.id,out,base],t.id,legacy?150000:t.kind==='lifecycle'?180000:['reftest-graph','reftest-recursive','mutation-stress','endurance','wpt-infra','reftest-wait-reviewed'].includes(t.kind)?90000:45000);
 if(!r||typeof r!=='object'||!Number.isFinite(r.durationMs))throw Error('Invalid subprocess supervisor result for '+t.id);
 let observed={status:'blocked'};
 const progress=join(out,t.id+'-progress.json');
 if(existsSync(progress)){try{observed.progress=JSON.parse(readFileSync(progress,'utf8'))}catch{}}
 if(!legacy&&existsSync(path))observed={...observed,...JSON.parse(readFileSync(path,'utf8'))};
 if(legacy){
  observed={status:'blocked',reason:'no newly written assertion report'};
  if(existsSync(t.report)){
   const raw=readFileSync(t.report,'utf8');writeFileSync(path,raw);
   try{const d=JSON.parse(raw);const list=d.cases??d.casos??d.results;
    if(!Array.isArray(list)||d.total!==list.length||!Number.isInteger(d.passed)||d.passed!==list.filter(x=>!!x.ok).length)throw Error('invalid legacy assertion report');
    observed={status:d.passed!==d.total?'failed':r.code===0?'passed':'blocked',assertionStatus:d.passed===d.total?'passed':'failed',infrastructure:r.code!==0&&d.passed===d.total?'nonzero exit after all assertions passed':undefined,assertions:{passed:d.passed,total:d.total,failed:d.total-d.passed},reason:'fresh assertion report',rawReport:t.id+'.json'};
   }catch(e){observed={status:'blocked',reason:String(e),rawReport:t.id+'.json'}}
  }
 }
 if(r.timedOut||r.error||(!legacy&&r.code!==0))observed={...observed,status:'blocked',blockKind:'infrastructure',reason:r.timedOut?'wall-clock timeout':r.error||'worker nonzero exit'};
 results[i]={...results[i],...observed,executed:true,process:r,log:t.id+'.log'};
 if(selection?.category==='test262'&&reusable(results[i]))results[i].evidence=sealEvidence(out,results[i]);
 if(!t.control)freshCases++;
 console.log(t.id,results[i].status,r.durationMs+'ms',observed.error??observed.reason??'');
 save();
 if(!legacy&&i===0&&observed.status==='blocked'&&observed.phase&&observed.phase!=='probe'){console.error('Boot preflight failed; remaining cases not executed');break;}
}
if(selection){meta.execution={freshCases,recovered:results.filter(r=>r.recovered).length,budgetStopped};save();}
if(!legacy){
 const control=results.find(r=>r.control);
 const genuine=control?.status==='failed'&&control.actual?.value===2&&control.reference?.value===2&&control.expected===3;
 if(!genuine||(!selection&&!results.some(r=>!r.control&&r.status==='passed'))||results.some(r=>r.executed&&!r.process?.profileRootRemoved))process.exitCode=1;
 if(selection&&results.filter(r=>selectionIds.has(r.id)).some(r=>r.executed&&(r.status==='blocked'&&r.blockKind!=='capability')))process.exitCode=1;
 if(selection&&results.filter(r=>selectionIds.has(r.id)).some(r=>!r.executed))process.exitCode=budgetStopped&&genuine&&!process.exitCode?75:1;
 if(infra&&results.filter(r=>r.suite==='wpt-infra').some(r=>!r.executed||r.status==='blocked'))process.exitCode=1;
 if(lifecycle&&results.filter(r=>r.id.startsWith('lifecycle-')).some(r=>!r.executed||r.status==='blocked'||r.cycles?.length!==12||!r.process?.memory?.completePssSamples))process.exitCode=1;
 if(lifecycle&&results.find(r=>r.id==='lifecycle-chromium')?.status!=='passed')process.exitCode=1;
 if(endurance&&results.filter(r=>r.id.startsWith('endurance-')).some(r=>!r.executed||r.status==='blocked'||!r.process?.memory?.completePssSamples))process.exitCode=1;
 if(stress&&results.filter(r=>stressIds.has(r.id)).some(r=>!r.executed||r.status==='blocked'||(r.id.startsWith('stress-')&&!r.process?.memory?.completeRssSamples)))process.exitCode=1;
 if(graph&&results.filter(r=>graphIds.has(r.id)).some(r=>!r.executed||r.status==='blocked'))process.exitCode=1;
}
