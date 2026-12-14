import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compare} from './compare.mjs';
import {cases} from './cases.mjs';
import {manifest} from './upstream.mjs';
const meta={node:'v22',suite:'D2 full selection',environment:{cpu:'test',arch:'x64',kernel:'test',cores:4},network:{loopbackOnly:true}};
const row=(id,status,extra={})=>({id,status,fingerprint:id,chrome:'Chrome/158',probeDurationMs:100,...extra});
test('regressions, improvements, blocks, changed fixtures and performance',()=>{
 const before={meta,results:[row('r','passed'),row('i','failed'),row('b','passed'),row('c','passed'),row('p','passed'),row('e','passed')]};
 const after={meta,results:[row('r','failed'),row('i','passed'),row('b','blocked'),row('c','failed',{fingerprint:'new'}),row('p','passed',{probeDurationMs:800}),row('e','failed',{chrome:'Chrome/159'}),row('new','passed')]};
 const result=compare(before,after);
 assert.deepEqual(result.map(r=>r.category),['regression','improvement','infrastructure-blocked','incomparable','unchanged','environment-changed','incomparable']);
 assert.equal(result[4].performanceCandidate,true);
});
test('unique ids and pinned upstream variants',()=>{
 assert.equal(new Set(cases.map(c=>c.id)).size,cases.length);
 assert.equal(cases.filter(c=>c.suite==='test262').length,86);
 assert.equal(cases.filter(c=>c.suite==='wpt').length,43);
 assert.equal(manifest.files.length,141);
 assert.equal(cases.filter(c=>c.negative?.phase==='parse').length,6);
 assert.equal(cases.filter(c=>c.negative?.phase==='runtime').length,4);
 assert.equal(cases.filter(c=>c.kind==='test262'&&c.async).length,24);
});

test('no performance claim without hardware match; omitted and removed cases separate',()=>{
 const before={meta,results:[row('a','passed'),row('b','passed'),row('c','failed')]};
 const after={meta:{...meta,environment:undefined},results:[row('a','passed',{probeDurationMs:9999}),row('b','not-executed')]};
 const r=compare(before,after);
 assert.equal(r[0].timingComparable,false);
 assert.equal(r[0].performanceCandidate,false);
 assert.equal(r[1].category,'not-compared');
 assert.equal(r[2].category,'removed');
 assert.throws(()=>compare({meta,results:[row('x','passed'),row('x','passed')]},after),/duplicate/);
});

test('Chromium supervisor drains surviving children before returning',async()=>{
 const {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,chmodSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {spawn}=await import('node:child_process');
 const dir=mkdtempSync(join(tmpdir(),'aurora-supervisor-test-'));
 try{
  const fake=join(dir,'chrome.sh'),childFile=join(dir,'child'),groups=join(dir,'groups');
  writeFileSync(fake,'#!/bin/sh\nsleep 60 &\nprintf "%s\\n" "$!" > "$MOCK_CHILD_PID"\nexit 0\n');chmodSync(fake,0o755);
  const proc=spawn(process.execPath,['conformance-lab/chromium-supervisor.mjs'],{detached:true,env:{...process.env,LAB_REAL_CHROMIUM:fake,LAB_CHROME_PIDS:groups,MOCK_CHILD_PID:childFile},stdio:'ignore'});
  const code=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{try{process.kill(-proc.pid,'SIGKILL')}catch{};reject(Error('supervisor test timed out'))},5000);proc.once('error',e=>{clearTimeout(timer);reject(e)});proc.once('close',c=>{clearTimeout(timer);resolve(c)})});
  assert.equal(code,0);
  const pid=+readFileSync(childFile,'utf8'),stat='/proc/'+pid+'/stat';
  if(existsSync(stat))assert.equal(readFileSync(stat,'utf8').split(') ').pop().split(' ')[0],'Z');
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('module variants have exact dependencies and never use classic probe',()=>{
 const modules=cases.filter(c=>c.kind==='module262');
 assert.equal(modules.length,4);
 for(const c of modules){
  assert.match(c.html,/<script type="module"/);
  assert.equal(Object.values(c.resources).filter(v=>v.includes('globalThis.__labModuleResult="complete"')).length,1);
 }
 assert.equal(cases.filter(c=>c.variant==='window').length,9);
});

test('permanent baseline records all original fingerprints',async()=>{
 const {readFileSync}=await import('node:fs');const {createHash}=await import('node:crypto');
 const b=JSON.parse(readFileSync(new URL('./baselines/D2.2.json',import.meta.url)));
 assert.equal(b.results.length,48);
 assert.equal(b.results.filter(r=>r.status==='passed').length,34);
 assert.equal(b.results.filter(r=>r.status==='failed'&&!r.control).length,10);
 for(const row of b.results){const c=cases.find(c=>c.id===row.id);assert.ok(c,row.id);assert.equal(createHash('sha256').update(JSON.stringify(c)).digest('hex'),row.fingerprint,row.id)}
});

test('WPT exact/fuzzy bounds, positive alternatives and negative references',async()=>{
 const {pixelMetrics,within,parseFuzzy,graphSatisfied}=await import('./reftest-policy.mjs');
 const a={width:2,height:1,data:Uint8Array.from([10,20,30,255,255,255,255,255])};
 const b={width:2,height:1,data:Uint8Array.from([18,20,30,255,255,255,255,255])};
 const m=pixelMetrics(a,b);
 assert.equal(m.maxDifference,8);assert.equal(m.totalPixels,1);
 assert.equal(within(m,parseFuzzy('<meta name=fuzzy content="maxDifference=0-8; totalPixels=0-10">')),true);
 assert.equal(within(m,parseFuzzy('<meta name=fuzzy content="maxDifference=0-7; totalPixels=0-10">')),false);
 assert.equal(within(m,parseFuzzy('<meta name=fuzzy content="maxDifference=0-8; totalPixels=2-10">')),false);
 assert.equal(graphSatisfied([{rel:'match',equal:false},{rel:'match',equal:true},{rel:'mismatch',equal:false}]),true);
 assert.equal(graphSatisfied([{rel:'match',equal:true},{rel:'mismatch',equal:true}]),false);
 assert.equal(graphSatisfied([{rel:'match',equal:false},{rel:'match',equal:false}]),false);
 assert.equal(graphSatisfied([{rel:'mismatch',equal:false}]),true);
 assert.throws(()=>parseFuzzy('<meta name=fuzzy content="ref.html:maxDifference=0-8; totalPixels=0-10">'),/Unreviewed/);
 assert.equal(cases.filter(c=>c.kind==='reftest-graph').length,5);
});

test('module negatives are pristine and gated on positive module semantics; stress has multiple state changes',()=>{
 const negatives=cases.filter(c=>c.kind==='module-negative');
 assert.equal(negatives.length,3);
 for(const c of negatives){assert.equal(c.resources[c.moduleFixture],c.moduleSource);assert.match(c.controlSource,/export /);assert.match(c.controlSource,/this===undefined/);assert.match(c.moduleSource,/\$DONOTEVALUATE/)}
 const stress=cases.filter(c=>c.kind==='mutation-stress');
 assert.equal(stress.length,2);
 for(const c of stress){assert.equal(c.steps,24);assert.equal(c.captureSteps.length,4)}
});

test('memory accounting follows descendants and never fabricates unreadable PSS',async()=>{
 const {treeMembers,summarizeMemory,sampleTree}=await import('./memory.mjs');
 assert.deepEqual(treeMembers(1,new Map([[5,3],[3,1],[6,2],[2,0]])),[1,3,5]);
 const a=summarizeMemory([{processes:2,rssRead:2,pssRead:1,rssKiB:100,pssKiB:null},{processes:3,rssRead:2,pssRead:2,rssKiB:400,pssKiB:null},{processes:2,rssRead:2,pssRead:2,rssKiB:120,pssKiB:90}]);
 assert.equal(a.peakSampledRssKiB,120);assert.equal(a.peakSampledPssKiB,90);assert.equal(a.completePssSamples,1);
 const own=sampleTree(process.pid);assert.ok(own.processes>=1&&own.rssRead>=1&&own.rssKiB>0);
});

test('module negatives reject generic unsupported syntax and require corresponding positive grammar',async()=>{
 const {moduleNegativeVerdict}=await import('./module-negative-policy.mjs');
 const expected={phase:'parse',type:'SyntaxError'};
 const ref={value:{control:{completed:true},controlMarker:true,test:{error:{name:'SyntaxError'}}}};
 const guest=(message,name='SyntaxError',controlMarker=true)=>({value:{control:{errors:[]},controlMarker,test:{errors:[{name,message}]}}});
 assert.equal(moduleNegativeVerdict(ref,guest('duplicate export'),expected).status,'passed');
 assert.equal(moduleNegativeVerdict(ref,guest('unsupported keyword: export'),expected).blockKind,'capability');
 assert.equal(moduleNegativeVerdict(ref,guest('duplicate export','SyntaxError',false),expected).status,'blocked');
 assert.equal(moduleNegativeVerdict(ref,guest('Test262: This statement should not be evaluated.','QuickJSUnwrapError'),expected).status,'failed');
 assert.equal(moduleNegativeVerdict({},guest('duplicate export'),expected).blockKind,'infrastructure');
 const negativeCases=cases.filter(c=>c.kind==='module-negative');
 assert.equal(new Set(negativeCases.map(c=>c.controlFixture)).size,3);
 assert.ok(negativeCases.some(c=>c.controlSource.includes('export default')));
 assert.ok(negativeCases.some(c=>c.controlSource.includes('export {labNamed}')));
});

test('D4.1 permanent status projection matches every retained fixture',async()=>{
 const {readFileSync}=await import('node:fs');const {createHash}=await import('node:crypto');
 const b=JSON.parse(readFileSync(new URL('./baselines/D4.1.json',import.meta.url)));
 assert.equal(b.results.length,65);assert.equal(b.results.filter(x=>x.status==='passed').length,43);
 for(const row of b.results){const c=cases.find(c=>c.id===row.id);assert.ok(c,row.id);assert.equal(createHash('sha256').update(JSON.stringify(c)).digest('hex'),row.fingerprint,row.id)}
});
test('recursive references require a complete passing path and negative constraints',async()=>{
 const {graphOrder,evaluateGraph}=await import('./recursive-policy.mjs');
 const t=cases.find(c=>c.id==='lab-recursive-reference');
 const rows=Object.entries(t.nodes).flatMap(([from,node])=>node.links.map(e=>({from,...e,equal:t.nodes[from].color===t.nodes[e.to].color})));
 assert.equal(graphOrder(t.root,t.nodes).length,5);
 assert.equal(evaluateGraph(t.root,t.nodes,rows).passed,true);
 const bad=rows.map(e=>e.to==='leaf'?{...e,equal:false}:e);
 assert.equal(evaluateGraph(t.root,t.nodes,bad).passed,false);
 assert.equal(evaluateGraph(t.root,t.nodes,rows.map(e=>e.to==='red'?{...e,equal:true}:e)).passed,false);
 assert.throws(()=>evaluateGraph(t.root,t.nodes,rows.slice(1)),/missing comparison/);
 assert.throws(()=>graphOrder('a',{a:{links:[{rel:'match',to:'b'}]},b:{links:[{rel:'match',to:'a'}]}}),/cyclic/);
});

test('official infrastructure references preserve query identity, relative paths and fuzzy special cases',async()=>{
 const {parseInfra,infraWithin,infraVerdict}=await import('./wpt-infra-policy.mjs');
 const edges=parseInfra('infrastructure/reftest/legacy/test.html','<link rel=match href=../green.html><link rel=mismatch href=../green.html?2>');
 assert.equal(edges[0].url,'infrastructure/reftest/green.html');assert.equal(edges[1].url,'infrastructure/reftest/green.html?2');
 assert.throws(()=>parseInfra('infrastructure/reftest/test.html','<link rel=match href=../../outside.html>'),/escape/);
 const fuzzy=parseInfra('infrastructure/reftest/test.html','<link rel=match href=green.html><meta name=fuzzy content="green.html:128;0-100">')[0].tolerance;
 assert.equal(infraWithin({maxDifference:0,totalPixels:0},fuzzy),true);
 assert.equal(infraWithin({maxDifference:128,totalPixels:100},fuzzy),true);
 assert.equal(infraWithin({maxDifference:127,totalPixels:100},fuzzy),false);
 assert.equal(infraVerdict([{rel:'match',equal:true},{rel:'mismatch',equal:true}]),false);
 assert.equal(cases.filter(c=>c.suite==='wpt-infra').length,16);
 assert.equal(cases.filter(c=>c.kind==='module-phase').length,3);
});

import {selectCases} from './selection.mjs';
test('D7 shards partition selected cases, retain control, and do not modify fixtures',()=>{
 const all=selectCases(cases,['--category=test262']);
 const shards=[0,1,2].map(i=>selectCases(cases,['--category=test262','--shard='+i+'/3']));
 const ids=shards.flatMap(s=>s.ids.slice(1));
 assert.equal(ids.length,86);
 assert.equal(new Set(ids).size,86);
 assert.deepEqual(ids.sort(),all.ids.slice(1).sort());
 assert.ok(shards.every(s=>s.ids[0]==='control-wrong-oracle'));
 assert.equal(selectCases(cases,['--category=test262','--limit=2']).ids.length,3);
 assert.throws(()=>selectCases(cases,['--shard=3/3']),/Invalid shard/);
 assert.throws(()=>selectCases(cases,['--category=missing']),/No eligible/);
 assert.throws(()=>selectCases(cases,['--limit=0']),/Invalid limit/);
 assert.throws(()=>selectCases(cases,['--typo']),/Unknown/);
 assert.throws(()=>selectCases(cases,['--limit=1','--limit=2']),/Duplicate/);
});

import {aggregateShards,aggregateHTML} from './aggregate.mjs';
test('D7 aggregation verifies complete partition, provenance and fingerprints',()=>{
 const meta={commit:'commit',ci:'run',engineBase:'base',externalRevisions:{test262:'rev'},node:'v22',network:{loopbackOnly:true}};
 const control={id:'control-wrong-oracle',executed:true,control:true,status:'failed',actual:{value:2},reference:{value:2},expected:3,process:{profileRootRemoved:true}};
 const row=id=>({id,suite:'test262',executed:true,status:'passed',fingerprint:id,process:{profileRootRemoved:true}});
 const full={meta,results:[control,...['a','b','c','d'].map(row)]};
 const shards=[0,1,2].map(index=>{
  const rows=full.results.slice(1).filter((_,i)=>i%3===index);
  return {meta:{...meta,selection:{category:'test262',shard:{index,total:3},limit:null,eligible:4,ids:[control.id,...rows.map(r=>r.id)]}},results:[control,...rows]};
 });
 const d=aggregateShards(full,shards);
 assert.equal(d.executed,4);assert.equal(d.counts.passed,4);assert.equal(d.controls.length,3);
 assert.match(aggregateHTML(d),/4\/4 executed/);
 const broken=structuredClone(shards);broken[0].results[1].fingerprint='stale';
 assert.throws(()=>aggregateShards(full,broken),/fingerprint mismatch/);
 const missing=structuredClone(shards);missing[1].results.pop();
 assert.throws(()=>aggregateShards(full,missing),/missing or incomplete/);
 const drift=structuredClone(shards);drift[2].results[1].status='failed';
 assert.equal(aggregateShards(full,drift).disagreements.length,1);
 const wrong=structuredClone(shards);wrong[0].meta.commit='other';
 assert.throws(()=>aggregateShards(full,wrong),/provenance mismatch/);
});

import {restoreEvidence,sealEvidence,reusable,buildIdentity} from './resume-policy.mjs';
test('D7 recovery reuses only sealed terminal results, rejects changed bytes and provenance',async()=>{
 const {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const dir=mkdtempSync(join(tmpdir(),'aurora-resume-'));
 try{
  const source=join(dir,'source'),target=join(dir,'target'),bad=join(dir,'bad');for(const d of [source,target,bad])mkdirSync(d);
  const meta={commit:'commit',ci:'run',dirty:'',engineBase:'base',node:'v22',platform:'linux',environment:{},network:{loopbackOnly:true},filesystem:{},externalRevisions:{},selection:{category:'test262',ids:['control','one','two']},executionIdentity:{buildSha256:'abc',chromium:'Chrome'},generated:'date',watchdog:{timedOut:true,signal:'SIGKILL',profileRootRemoved:true}};
  const raw={id:'one',status:'passed',actual:{value:7}};
  const one={...raw,suite:'test262',fingerprint:'one',executed:true,process:{code:0,profileRootRemoved:true}};
  writeFileSync(join(source,'one.json'),JSON.stringify(raw));writeFileSync(join(source,'one.log'),'log');
  one.evidence=sealEvidence(source,one);
  const rows=[{id:'control',control:true,fingerprint:'c',executed:false},{id:'one',suite:'test262',fingerprint:'one',executed:false},{id:'two',suite:'test262',fingerprint:'two',executed:false}];
  writeFileSync(join(source,'report.json'),JSON.stringify({meta,results:[{...rows[0],executed:true},one,{...rows[2],executed:true,status:'blocked',blockKind:'infrastructure'}]}));
  const restored=structuredClone(rows);assert.equal(restoreEvidence(source,target,meta,restored).recovered,1);
  assert.equal(restored[0].executed,false);assert.equal(restored[1].recovered,true);assert.equal(restored[2].executed,false);
  assert.equal(readFileSync(join(target,'one.log'),'utf8'),'log');
  assert.equal(reusable({...one,process:{code:1,profileRootRemoved:true}}),false);
  assert.throws(()=>restoreEvidence(source,bad,{...meta,commit:'other'},structuredClone(rows)),/provenance mismatch/);
  writeFileSync(join(source,'one.log'),'changed');
  assert.throws(()=>restoreEvidence(source,bad,meta,structuredClone(rows)),/digest mismatch/);
  assert.notEqual(buildIdentity(source),buildIdentity(target));
 }finally{rmSync(dir,{recursive:true,force:true})}
});

import {reviewedWindowCase} from './wpt-window-policy.mjs';
test('reviewed WPT HTML and window adapters preserve originals and reject new dependencies',()=>{
 const entry={path:'a/t.window.js'};
 const text='// META: title=Name <test>\n test(()=>{});';
 const row=reviewedWindowCase(['wpt-fixture',entry.path,1,'dom/test'],{text,entry});
 assert.equal(row.variant,'window');assert.equal(row.resources['upstream/wpt/a/t.window.js'],text);
 assert.match(row.html,/Name &lt;test&gt;/);
 assert.throws(()=>reviewedWindowCase(['wpt-fixture',entry.path,1,'dom/test'],{text:'// META: script=other.js',entry}),/Unreviewed WPT META/);
 assert.throws(()=>reviewedWindowCase(['wpt-fixture','a/t.html',1,'dom/test'],{text:'<script src="external.js"></script>',entry}),/Unreviewed WPT script/);
 const html='<script src=/resources/testharness.js></script><script src="/resources/testharnessreport.js"></script>';
 assert.equal(reviewedWindowCase(['wpt-fixture','a/t.html',1,'dom/test'],{text:html,entry}).html,html);
});

import {classicMetadata,reviewedRegistryCases,validPath} from './reviewed-registry.mjs';
test('reviewed registry classic metadata and harness dependency checks',()=>{
 const text='/*---\nflags: [onlyStrict]\nincludes:\n  - helper.js\nfeatures: [Symbol]\n---*/\nassert(true);';
 const meta=classicMetadata(text);
 assert.deepEqual(meta,{flags:['onlyStrict'],includes:['helper.js'],features:['Symbol']});
 assert.throws(()=>classicMetadata(text.replace('onlyStrict','module')),/unsupported Test262 flags/);
 assert.throws(()=>classicMetadata(text.replace('flags: [onlyStrict]','negative:\n  phase: parse\n  type: SyntaxError')),/unsupported Test262 metadata negative/);
 assert.throws(()=>classicMetadata(text+'\n$262.createRealm()'),/host hooks/);
 assert.equal(validPath('a/../b'),false);
 const rev='rev',blob='a'.repeat(40);
 const row={suite:'test262',path:'test/example.js',blob,module:'js/QuickJS',approved:true,...meta,dependencies:[{path:'harness/helper.js',blob}]};
 const source=(suite,path)=>({text:path===row.path?text:'// harness',entry:{blob,revision:rev,path}});
 const c=reviewedRegistryCases({schema:1,cases:[row]},source,{test262:rev});
 assert.equal(c.length,1);assert.equal(c[0].strict,true);assert.equal(c[0].harness.length,3);
 assert.throws(()=>reviewedRegistryCases({schema:1,cases:[{...row,approved:false}]},source,{test262:rev}),/invalid registry approval/);
 assert.throws(()=>reviewedRegistryCases({schema:1,cases:[{...row,dependencies:[]}]},source,{test262:rev}),/dependencies mismatch/);
 assert.throws(()=>reviewedRegistryCases({schema:1,cases:[{...row,blob:'b'.repeat(40)}]},source,{test262:rev}),/differs from review/);
});

import {discoverCandidates,stageReviewed} from './inventory.mjs';
test('offline discovery and staging use pinned Git bytes, explicit review and dependencies',async()=>{
 const {execFileSync}=await import('node:child_process');
 const {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join,dirname}=await import('node:path');
 const {createHash}=await import('node:crypto');
 const dir=mkdtempSync(join(tmpdir(),'aurora-inventory-'));
 try{
  const repo=join(dir,'repo'),base=join(dir,'upstream'),dest=join(dir,'staged');mkdirSync(repo);mkdirSync(base);
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
  git('init','-q');git('config','user.name','Lab test');git('config','user.email','lab@example.invalid');
  const input={'test/example/a.js':'/*---\nincludes: [helper.js]\n---*/\nassert(true);\n','test/example/b.js':'/*---\nflags: [module]\n---*/\nexport {};\n','test/example/a_FIXTURE.js':'// dependency not an entry\n','harness/helper.js':'// reviewed helper\n','harness/sta.js':'// sta\n','harness/assert.js':'// assert\n'};
  for(const [p,s] of Object.entries(input)){const dest=join(repo,p);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,s)}
  git('add','.');git('commit','-qm','pinned fixture');
  const rev=git('rev-parse','HEAD');
  const manifest={schema:1,revisions:{test262:rev},files:[]};
  for(const p of ['harness/sta.js','harness/assert.js']){
   const data=Buffer.from(input[p]),blob=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
   manifest.files.push({suite:'test262',repository:'tc39/test262',revision:rev,path:p,blob});
   const dest=join(base,'test262',p);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,data);
  }
  writeFileSync(join(base,'manifest.json'),JSON.stringify(manifest));writeFileSync(join(base,'reviewed-extra.json'),JSON.stringify({schema:1,cases:[]}));
  const found=discoverCandidates(repo,'test262',manifest,'test/example',20);
  assert.equal(found.treeTestPaths,2);assert.equal(found.cases.length,2);
  assert.equal(found.cases[0].classification,'classic-positive-candidate');
  assert.equal(found.cases[1].classification,'manual-review');
  assert.equal(found.cases[0].approved,false);
  assert.equal(discoverCandidates(repo,'test262',manifest,'test/example',1).truncated,true);
  const plan={...found,cases:[{...found.cases[0],approved:true}]};
  assert.throws(()=>stageReviewed(repo,'test262',base,{...plan,cases:[found.cases[0]]},dest),/explicit approval/);
  assert.throws(()=>stageReviewed(repo,'test262',base,{...plan,cases:[{...plan.cases[0],blob:'a'.repeat(40)}]},dest),/approved blob differs/);
  assert.equal(existsSync(dest),false);
  // Changing the worktree must not change bytes imported from the pinned commit.
  writeFileSync(join(repo,'test/example/a.js'),'modified worktree');
  const result=stageReviewed(repo,'test262',base,plan,dest);
  assert.equal(result.execution,'not-executed');assert.equal(result.newCases.length,2);assert.equal(result.newFiles.length,2);
  assert.equal(readFileSync(join(dest,'test262/test/example/a.js'),'utf8'),input['test/example/a.js']);
  assert.equal(readFileSync(join(dest,'test262/harness/helper.js'),'utf8'),input['harness/helper.js']);
  assert.throws(()=>stageReviewed(repo,'test262',base,plan,dest),/staging output must not exist/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});

import {harnessVerdict} from './wpt-harness-policy.mjs';
test('WPT reference disagreement is separated from guest and infrastructure failure',()=>{
 const wrap=states=>({value:{status:0,tests:states.map((status,i)=>({name:'t'+i,status,message:null}))}});
 assert.equal(harnessVerdict(wrap([0,0]),wrap([0,0]),2).status,'passed');
 assert.equal(harnessVerdict(wrap([0,0]),wrap([0,1]),2).status,'failed');
 const drift=harnessVerdict(wrap([0,1,1]),wrap([1,0,1]),3);
 assert.equal(drift.status,'blocked');assert.equal(drift.blockKind,'reference');
 assert.deepEqual(drift.subtestComparisons.map(t=>t.category),['aurora-nonpass','reference-disagreement','reference-disagreement']);
 assert.equal(harnessVerdict(wrap([0]),wrap([0,0]),2).blockKind,'infrastructure');
 const invalid=wrap([0,0]);invalid.value.tests[1].name='t0';
 assert.equal(harnessVerdict(wrap([0,0]),invalid,2).blockKind,'infrastructure');
});

import {lifecycleHTML,lifecycleSizes,distribution,trend} from './lifecycle-policy.mjs';
test('lifecycle fixtures and descriptive statistics',()=>{
 assert.equal(lifecycleSizes.length,12);
 for(const n of [0,100,1000,3000])assert.equal((lifecycleHTML(n).match(/data-index=/g)??[]).length,n);
 assert.throws(()=>lifecycleHTML(4),/unexpected/);
 assert.deepEqual(distribution([1,2,3,4]).p50,2.5);
 assert.deepEqual(distribution([]).p95,null);
 assert.deepEqual(trend([100,null,105,102]).delta,2);
 assert.equal(trend([100,null,105,102]).nondecreasing,false);
});

import {fixtureServer} from './fixture-server.mjs';
import {localAppCases} from './local-app-cases.mjs';
test('D10 fixture server only serves reviewed routes and validates bounded requests',async()=>{
 const server=fixtureServer();
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port;
 try{
  const catalog=await fetch(base+'/catalog');assert.equal(catalog.status,200);assert.equal((await catalog.json()).length,3);
  assert.equal(catalog.headers.get('access-control-allow-origin'),'http://127.0.0.1:3000');
  assert.equal((await fetch(base+'/deny')).headers.get('access-control-allow-origin'),null);
  assert.equal((await fetch(base+'/unknown')).status,404);
  assert.equal((await fetch(base+'/catalog?url=external')).status,400);
  assert.equal((await fetch(base+'/catalog',{headers:{origin:'http://invalid.example'}})).status,403);
  const echo=await fetch(base+'/echo',{method:'POST',headers:{'content-type':'application/json','x-lab-token':'fixture'},body:'{"qty":2}'});
  assert.equal(echo.status,201);assert.deepEqual(await echo.json(),{qty:2,accepted:true});
  assert.equal((await fetch(base+'/echo',{method:'POST',body:'x'.repeat(4097)})).status,413);
  assert.equal((await fetch(base+'/echo',{method:'GET'})).status,405);
  const redirect=await fetch(base+'/redirect');assert.equal(redirect.redirected,true);assert.equal(redirect.status,200);
  assert.equal(localAppCases.length,8);assert.equal(new Set(localAppCases.map(c=>c.id)).size,8);
 }finally{await new Promise(r=>server.close(r))}
});

import {evaluateGate,fingerprintDigest} from './gate.mjs';
test('D11 gate fails regressions, changed fixtures, missing execution and changed oracle',async()=>{
 const {createHash}=await import('node:crypto');
 const hash=t=>createHash('sha256').update(JSON.stringify(t)).digest('hex');
 const inventory=[{id:'control-wrong-oracle',control:true},{id:'pass'},{id:'known-failure'},{id:'new'}];
 const result=(t,status,extra={})=>({id:t.id,executed:true,status,fingerprint:hash(t),chrome:'Chrome/test',process:{profileRootRemoved:true},...extra});
 const rows=[result(inventory[0],'failed',{actual:{value:2},reference:{value:2},expected:3}),result(inventory[1],'passed'),result(inventory[2],'failed'),result(inventory[3],'failed')];
 const meta={commit:'commit',dirty:'',node:'node',externalRevisions:{},network:{loopbackOnly:true},watchdog:{timedOut:true,signal:'SIGKILL',profileRootRemoved:true}};
 const baseline={schema:1,provenance:{node:'node',chrome:'Chrome/test',externalRevisions:{}},groups:{passed:['pass'],failed:['known-failure']},fingerprintsSha256:fingerprintDigest(rows.slice(1,3))};
 const run=rows=>evaluateGate(baseline,{meta,results:rows},inventory,'commit');
 assert.equal(run(rows).passed,true);
 const mutate=(i,extra)=>rows.map((r,j)=>i===j?{...r,...extra}:r);
 assert.ok(run(mutate(1,{status:'failed'})).issues.some(i=>i.category==='regression'));
 assert.ok(run(mutate(1,{fingerprint:'other'})).issues.some(i=>i.category==='fixture-review'));
 assert.ok(run(mutate(3,{status:'blocked',blockKind:'infrastructure'})).issues.some(i=>i.category==='infrastructure'));
 assert.ok(run(mutate(2,{executed:false})).issues.some(i=>i.category==='coverage-loss'));
 assert.ok(run(mutate(1,{chrome:'Chrome/new'})).issues.some(i=>i.category==='environment-review'));
});
test('D8e gate inventory is pinned to all original evaluated case fingerprints',async()=>{
 const {readFileSync}=await import('node:fs');
 const {createHash}=await import('node:crypto');
 const b=JSON.parse(readFileSync(new URL('./baselines/D8e-gate.json',import.meta.url),'utf8'));
 const ids=new Set(Object.values(b.groups).flat());
 assert.equal(ids.size,134);
 const rows=cases.filter(t=>ids.has(t.id)).map(t=>({id:t.id,fingerprint:createHash('sha256').update(JSON.stringify(t)).digest('hex')}));
 assert.equal(rows.length,134);assert.equal(fingerprintDigest(rows),b.fingerprintsSha256);
});

import {platformCases} from './platform-cases.mjs';
test('platform probes have unique IDs, valid guest expressions and explicit independent visual samples',()=>{
 assert.equal(platformCases.length,11);
 assert.equal(new Set(platformCases.map(c=>c.id)).size,11);
 for(const c of platformCases){assert.equal(c.suite,'local-app');new Function('return ('+c.expression+')');assert.notEqual(c.expected,undefined);}
 const visual=platformCases.find(c=>c.afterVisual);assert.equal(visual.afterVisual.samples.length,3);
});

import {guestNavigationCases,navigationExpectation,navigationVerdict} from './guest-navigation-cases.mjs';
test('guest navigation oracle distinguishes same/cross origin state and host-only navigation',()=>{
 const [same,cross]=guestNavigationCases.map(t=>navigationExpectation(t,'http://127.0.0.1:3000'));
 assert.equal(same.values[2],'persisted');assert.equal(cross.values[2],null);
 assert.equal(cross.origin,'http://localhost:3000');
 const ref={targetObserved:true,url:cross.url,values:cross.values};
 assert.equal(navigationVerdict(ref,ref,cross).status,'passed');
 assert.equal(navigationVerdict(ref,{...ref,values:['string','A','persisted',same.origin,same.path]},cross).status,'failed');
 assert.equal(navigationVerdict(ref,{...ref,targetObserved:false},cross).status,'failed');
 assert.equal(navigationVerdict({...ref,values:null},ref,cross).blockKind,'infrastructure');
});

import {auditApps} from './app-audit.mjs';
test('app audit detects guard drift, missing canaries and guest result disagreement',async()=>{
 const {createHash}=await import('node:crypto');
 const c={id:'nav-guest-cross-origin',suite:'local-app',module:'web/navigation'};
 const control={id:'control',control:true,executed:true,status:'failed',actual:{value:2},reference:{value:2},expected:3,process:{profileRootRemoved:true}};
 const row={id:c.id,suite:c.suite,status:'failed',executed:true,chrome:'Chrome/test',networkIsolation:true,process:{profileRootRemoved:true},fingerprint:createHash('sha256').update(JSON.stringify(c)).digest('hex'),reference:{targetObserved:true,url:'next',values:['undefined','B',null]},actual:{targetObserved:true,url:'next',values:['string','A','secret']}};
 const report=mode=>({meta:{commit:'c',ci:'ci',dirty:'',network:{loopbackOnly:true},filesystem:{landlock:mode==='guarded',privateTmp:mode==='guarded'},watchdog:{timedOut:true,signal:'SIGKILL',profileRootRemoved:true},...(mode==='full'?{}:{selection:{category:'local-app'}})},...(mode==='full'?{}:{selectedExecution:{planned:1,executed:1,recovered:0}}),results:[control,structuredClone(row)]});
 const reports={full:report('full'),normal:report('normal'),guarded:report('guarded')};
 const ns={interfaces:['lo'],routes:[],noNewPrivs:true,tmpfs:' /tmp - tmpfs tmpfs ',loopbackFixture:true};
 const log='outside read/write denied; workspace write denied; designated output read/write permitted';
 const run=(r=reports,n=ns,l=log)=>auditApps(r,[c],n,l);
 assert.equal(run().passed,true);
 assert.equal(run().externalSiteReadiness.ready,false);
 assert.equal(run(reports,{...ns,noNewPrivs:false}).passed,false);
 assert.equal(run(reports,ns,'').passed,false);
 const altered=structuredClone(reports);altered.guarded.results[1].actual.values[0]='different';
 assert.ok(run(altered).issues.some(i=>i.category==='disagreement'));
 altered.guarded.meta.filesystem.landlock=false;
 assert.ok(run(altered).issues.some(i=>i.category==='isolation'));
});

test('D13 reviewed dynamic reftest retains original helpers, reference and readiness contract',()=>{
 const c=cases.find(t=>t.id==='wpt-svg-viewbox-dynamic-stroke');
 assert.equal(c.kind,'reftest-wait-reviewed');assert.equal(c.dependencySources.length,2);
 assert.deepEqual(Object.keys(c.rootResources),['common/rendering-utils.js','common/reftest-wait.js']);
 assert.equal(c.waitState.ids.length,4);assert.ok(c.html.includes('waitForAtLeastOneFrame().then(takeScreenshot)'));
 assert.equal(c.referenceSource.path,'svg/painting/svg-percent-stroke-width-viewbox-update-ref.html');
});

test('exact-ID selection rejects omitted, duplicate and mixed selectors',()=>{
 const ids=['wpt-storage-length','wpt-svg-viewbox-dynamic-stroke'];
 const s=selectCases(cases,['--id='+ids.join(',')]);
 assert.deepEqual(s.ids,['control-wrong-oracle',...ids]);
 assert.deepEqual(s.exactIds,ids);
 assert.throws(()=>selectCases(cases,['--id=unknown']),/Unknown or inactive/);
 assert.throws(()=>selectCases(cases,['--id='+ids[0]+','+ids[0]]),/duplicate/);
 assert.throws(()=>selectCases(cases,['--id='+ids[0],'--category=wpt']),/cannot be combined/);
 assert.throws(()=>selectCases(cases,['--id=control-wrong-oracle']),/Unknown or inactive/);
});

import {svgClipCases} from './svg-clip-cases.mjs';
test('SVG clipping probes use different independent sentinel expectations for hidden and visible',()=>{
 assert.equal(svgClipCases.length,3);
 assert.deepEqual(svgClipCases[0].samples,svgClipCases[1].samples);
 assert.notDeepEqual(svgClipCases[1].samples,svgClipCases[2].samples);
});

test('D13c expanded baseline preserves D8e cases and exact fixture fingerprints',async()=>{
 const {readFileSync}=await import('node:fs'),{createHash}=await import('node:crypto');
 const read=name=>JSON.parse(readFileSync(new URL('./baselines/'+name,import.meta.url),'utf8'));
 const old=read('D8e-gate.json'),b=read('D13c-gate.json');
 const ids=new Set(Object.values(b.groups).flat());assert.equal(ids.size,160);
 for(const [state,group] of Object.entries(old.groups))assert.ok(group.every(id=>b.groups[state].includes(id)));
 const rows=cases.filter(t=>ids.has(t.id)).map(t=>({id:t.id,fingerprint:createHash('sha256').update(JSON.stringify(t)).digest('hex')}));
 assert.equal(rows.length,160);assert.equal(fingerprintDigest(rows),b.fingerprintsSha256);
});

test('D14 window microtask metadata is explicitly reviewed, worker remains unexecuted',()=>{
 const path='html/webappapis/microtask-queuing/queue-microtask.any.js',c=cases.find(t=>t.id==='wpt-queue-microtask-window');
 assert.equal(c.variant,'window');assert.equal(c.expectedSubtests,5);assert.equal(c.source.path,path);
 const entry=c.source,text=c.resources['upstream/wpt/'+path];
 assert.match(text,/META: global=window,worker/);
 assert.throws(()=>reviewedWindowCase(['bad','other.any.js',5,'js/jobs'],{text,entry}),/Unreviewed WPT META/);
 assert.throws(()=>reviewedWindowCase(['bad',path,5,'js/jobs'],{text:text.replace('window,worker','worker'),entry}),/Unreviewed WPT META/);
 assert.equal(cases.filter(t=>t.source?.path===path).length,1);
});

test('D14 Test262 promises, fromEntries and flatMap preserve strict variants and official includes',()=>{
 const selected=cases.filter(c=>c.id.startsWith('test262-reviewed-')&&/built-ins-(Promise-(all|race)|Object-fromEntries|Array-prototype-flatMap)-/.test(c.id));
 assert.equal(selected.length,23);
 assert.equal(selected.filter(c=>c.async).length,12);
 const strict=selected.filter(c=>c.source.path.endsWith('thisArg-argument.js'));
 assert.equal(strict.length,1);assert.equal(strict[0].strict,true);
 assert.equal(selected.filter(c=>c.harness.length===3&&!c.async).length,7);
});

import {interactionCases} from './interaction-cases.mjs';
import {commands,deliveryExpected,inputVerdict,dragPlan} from './interaction-policy.mjs';
test('device input plans are bounded, genuine CDP commands and use no guest dispatch',()=>{
 assert.equal(interactionCases.length,22);
 for(const c of interactionCases){
  assert.equal(c.kind,'device-input');
  assert.ok(c.actions.every(a=>a.type==='key'||a.x>=0&&a.x<320&&a.y>=0&&a.y<200));
  assert.doesNotMatch(c.html,/dispatchEvent|\.value\s*=/);
  for(const a of c.actions)assert.ok((a.type==='drag'?dragPlan(a,(x,y)=>({x,y})).sent:commands(a,a)).every(c=>c.method.startsWith('Input.dispatch')));
 }
 assert.throws(()=>commands({type:'key',key:'unknown'}),/unreviewed/);
});
test('device input oracle separates trusted delivery from guest failures and native drift',()=>{
 const actions=[{type:'click',x:1,y:2},{type:'key',key:'a'}],expected=['a'];
 const trace=deliveryExpected(actions).map(([type,key])=>({type,key,trusted:true,targetOK:true,pointOK:true}));
 const r={transportComplete:true,trace,value:expected};
 assert.equal(inputVerdict(r,r,expected,actions).status,'passed');
 assert.equal(inputVerdict({...r,value:['wrong']},r,expected,actions).status,'failed');
 assert.equal(inputVerdict({...r,trace:trace.map(e=>({...e,targetOK:false}))},r,expected,actions).status,'failed');
 assert.equal(inputVerdict({...r,trace:trace.slice(1)},r,expected,actions).blockKind,'infrastructure');
 assert.equal(inputVerdict(r,{...r,value:['wrong']},expected,actions).blockKind,'infrastructure');
});

test('fractional canvas offset uses delivered coordinates, not intended point or broad tolerance',()=>{
 const actions=[{type:'click',x:60,y:50}],expected=[['target','target',60,50],['outer','target',60,50]];
 const native={transportComplete:true,value:expected,trace:deliveryExpected(actions).map(([type,key])=>({type,key,trusted:true,targetOK:true,pointOK:true,x:60,y:50}))};
 const actual={...native,mapping:{left:150,top:145.984375,width:320,height:200,canvasWidth:320,canvasHeight:200,dpr:1},trace:native.trace.map(e=>({...e,x:210,y:195})),value:expected.map(e=>[e[0],e[1],60,49.015625])};
 assert.equal(inputVerdict(actual,native,expected,actions,'single-click-bubble').status,'passed');
 assert.equal(inputVerdict({...actual,value:expected},native,expected,actions,'single-click-bubble').status,'failed');
 assert.equal(inputVerdict({...actual,value:[actual.value[0]]},native,expected,actions,'single-click-bubble').status,'failed');
});

test('trusted wheel delivery retains delta, order and explicit pixel mode',()=>{
 const actions=[{type:'wheel',x:60,y:60,dy:120},{type:'click',x:60,y:75}];
 assert.deepEqual(commands(actions[0],{x:60,y:60}),[{method:'Input.dispatchMouseEvent',params:{type:'mouseWheel',x:60,y:60,deltaX:0,deltaY:120}}]);
 assert.throws(()=>commands({...actions[0],dy:999},actions[0]),/invalid wheel/);
 const trace=deliveryExpected(actions).map(([type,key])=>({type,key,trusted:true,targetOK:true,pointOK:true,...(type==='wheel'?{deltaX:0,deltaY:120,deltaMode:0}:{})}));
 const r={trace,transportComplete:true,value:[120,1]};
 assert.equal(inputVerdict(r,r,[120,1],actions).status,'passed');
 const altered={...r,trace:[{...trace[0],deltaY:121},...trace.slice(1)]};
 assert.equal(inputVerdict(altered,r,[120,1],actions).blockKind,'infrastructure');
});

test('keyboard navigation modifiers cannot silently become character input',()=>{
 const a=commands({type:'key',key:'a',modifiers:2})[0];
 assert.equal(a.params.type,'rawKeyDown');assert.equal(a.params.modifiers,2);assert.equal(a.params.text,undefined);
 const b=commands({type:'key',key:'Tab',modifiers:8})[0];
 assert.equal(b.params.modifiers,8);assert.equal(b.params.key,'Tab');
 assert.throws(()=>commands({type:'key',key:'a',modifiers:4}),/unreviewed/);
 const actions=[{type:'key',key:'Tab',modifiers:8}],trace=deliveryExpected(actions).map(([type,key])=>({type,key,modifiers:8,trusted:true,targetOK:true,pointOK:true}));
 const r={transportComplete:true,trace,value:['one']};
 assert.equal(inputVerdict(r,r,['one'],actions).status,'passed');
 assert.equal(inputVerdict({...r,trace:trace.map(e=>({...e,modifiers:0}))},r,['one'],actions).blockKind,'infrastructure');
});

test('drag delivery preserves held button, bounded sequence and mouse release',()=>{
 const a={type:'drag',x:20,y:30,points:[[60,30],[90,30]]},p=dragPlan(a,(x,y)=>({x,y}));
 assert.deepEqual(p.sent.map(c=>[c.params.type,c.params.buttons]),[['mouseMoved',0],['mousePressed',1],['mouseMoved',1],['mouseMoved',1],['mouseReleased',0]]);
 assert.equal(p.points.length,4);
 assert.throws(()=>dragPlan({...a,points:[]},(x,y)=>({x,y})),/invalid drag/);
 const trace=deliveryExpected([a]).map(([type,key],i)=>({type,key,trusted:true,targetOK:true,pointOK:true,buttons:i===3?0:1}));
 const r={transportComplete:true,trace,value:['done']};
 assert.equal(inputVerdict(r,r,['done'],[a]).status,'passed');
 assert.equal(inputVerdict({...r,trace:trace.map(e=>({...e,buttons:0}))},r,['done'],[a]).blockKind,'infrastructure');
});

test('D16a reviewed baselines preserve previous protections and all historical fixture hashes',async()=>{
 const {readFileSync}=await import('node:fs'),{createHash}=await import('node:crypto');
 const read=n=>JSON.parse(readFileSync(new URL('./baselines/'+n,import.meta.url),'utf8'));
 const old=read('D13c-gate.json'),b=read('D16a-gate.json'),ids=new Set(Object.values(b.groups).flat());
 assert.equal(ids.size,211);
 for(const [state,group] of Object.entries(old.groups))assert.ok(group.every(id=>b.groups[state].includes(id)));
 const rows=cases.filter(t=>ids.has(t.id)).map(t=>({id:t.id,fingerprint:createHash('sha256').update(JSON.stringify(t)).digest('hex')}));
 assert.equal(rows.length,211);assert.equal(fingerprintDigest(rows),b.fingerprintsSha256);
 const oldSub=read('D13e-subtests.json'),sub=read('D16a-subtests.json');
 assert.equal(sub.rows.reduce((n,r)=>n+r.count,0),144);assert.equal(sub.rows.reduce((n,r)=>n+r.passingIndices.length,0),74);
 for(const row of oldSub.rows)assert.deepEqual(sub.rows.find(x=>x.id===row.id),row);
 const oldInput=read('D15c-interaction.json'),input=read('D16a-interaction.json');assert.equal(input.rows.length,19);
 for(const row of oldInput.rows)assert.deepEqual(input.rows.find(x=>x.id===row.id),row);
 for(const row of input.rows){assert.equal(rows.find(x=>x.id===row.id)?.fingerprint,row.fingerprint);assert.ok(b.groups[row.status].includes(row.id));}
});

import {compositionCases,imePlan,imeVerdict,validImeTrace} from './composition-policy.mjs';
test('IME oracle separates a missing host editable bridge from arbitrary protocol errors',()=>{
 const t=compositionCases[0],p=imePlan(t),trace=deliveryExpected(t.actions).map(([type,key])=>({type,key,trusted:true,targetOK:true,pointOK:true}));
 const initial={transportComplete:true,trace,value:['field','',[]]};
 const events=[['beforeinput',t.text,'insertText',false],['input',t.text,'insertText',false]],final=['field',t.text,events];
 const native={initial,focus:{editable:true,id:'field'},steps:p.map(cmd=>({cmd,error:null,value:final})),trace:events.map(event=>({event,trusted:true,targetTag:'INPUT'})),final};
 const canvas={initial,focus:{isCanvas:true,editable:false},steps:p.map(cmd=>({cmd,error:null,value:initial.value})),trace:[],final:initial.value};
 assert.equal(imeVerdict(t,native,native).status,'passed');
 assert.equal(imeVerdict(t,canvas,native).blockKind,'capability');
 assert.equal(imeVerdict(t,{...canvas,steps:[{cmd:p[0],error:'CDP closed'}]},native).blockKind,'infrastructure');
 assert.equal(imeVerdict(t,canvas,{...native,trace:[]}).blockKind,'infrastructure');
 assert.equal(imePlan(compositionCases[1]).length,3);
});

test('CDP commit exception is only the final matching compositionend, never other untrusted events',()=>{
 const t=compositionCases[1];
 const trace=[{trusted:true,event:['compositionstart','']},{trusted:true,event:['compositionupdate','に']},{trusted:true,event:['input','日本']},{trusted:false,event:['compositionend','日本']}];
 assert.equal(validImeTrace(t,trace),true);
 assert.equal(validImeTrace(t,trace.map((e,i)=>i===1?{...e,trusted:false}:e)),false);
 assert.equal(validImeTrace(t,[...trace,{trusted:true,event:['input','日本']}]),false);
 assert.equal(validImeTrace(t,[...trace.slice(0,-1),{trusted:false,event:['compositionend','wrong']}]),false);
 assert.equal(validImeTrace(compositionCases[0],trace),false);
});
