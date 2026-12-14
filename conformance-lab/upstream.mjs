import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {parseFuzzy,links} from './reftest-policy.mjs';
import {parseInfra} from './wpt-infra-policy.mjs';
export const manifest=JSON.parse(readFileSync(new URL('./upstream/manifest.json',import.meta.url),'utf8'));
function source(suite,path){
 const entry=manifest.files.find(x=>x.suite===suite&&x.path===path);
 if(!entry)throw Error('Not allowlisted: '+suite+'/'+path);
 const b=readFileSync(new URL('./upstream/'+suite+'/'+path,import.meta.url));
 const sha=createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
 if(sha!==entry.blob)throw Error('Upstream Git blob mismatch: '+path);
 return {text:b.toString('utf8'),entry};
}
const harness=['harness/sta.js','harness/assert.js'].map(path=>source('test262',path));
const tc=['test/built-ins/Array/isArray/15.4.3.2-1-1.js','test/built-ins/Map/prototype/get/returns-undefined.js'];
const blank='<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>';
export const upstreamCases=tc.flatMap((path,i)=>{
 const s=source('test262',path);
 // Explicit reviewed allowlist: positive, synchronous, no flags/includes or host hooks.
 const metadata=s.text.split('/*---')[1]?.split('---*/')[0];
 if(!metadata||/^(flags|includes|negative|features):/m.test(metadata))throw Error('Unsupported Test262 metadata: '+path);
 return [false,true].map(strict=>({id:'test262-'+i+'-'+(strict?'strict':'sloppy'),spec:'Test262',module:'js/QuickJS',suite:'test262',kind:'test262',html:blank,strict,source:s.entry,code:s.text,harness:harness.map(h=>h.text)}));
});
const p='css/css-backgrounds/background-color-body-propagation-001.html';
const ref='css/css-backgrounds/background-color-body-propagation-ref.html';
const a=source('wpt',p),b=source('wpt',ref);
upstreamCases.push({id:'wpt-body-background-propagation',spec:'WPT',module:'paint/painter',suite:'wpt',kind:'reftest',html:a.text,referenceHTML:b.text,fixture:'upstream/wpt/'+p,referenceFixture:'upstream/wpt/'+ref,source:a.entry,referenceSource:b.entry,viewport:{width:800,height:600}});

const extraCases=[
 ['test/built-ins/Array/isArray/not-a-constructor.js',{includes:['isConstructor.js'],features:['Reflect.construct','arrow-function']}],
 ['test/built-ins/Map/prototype/get/does-not-have-mapdata-internal-slot.js',{}],
 ['test/built-ins/Promise/prototype/then/rxn-handler-fulfilled-return-normal.js',{flags:['async']}],
 ['test/built-ins/Promise/prototype/then/prfm-fulfilled.js',{flags:['async']}],
 ['test/language/statements/const/syntax/block-scope-syntax-const-declarations-without-initialiser.js',{negative:{phase:'parse',type:'SyntaxError'}}],
 ['test/language/statements/const/global-use-before-initialization-in-prior-statement.js',{negative:{phase:'runtime',type:'ReferenceError'}}],
 ['test/language/expressions/delete/identifier-strict.js',{flags:['onlyStrict'],negative:{phase:'parse',type:'SyntaxError'}}]
];
for(const [i,[path,policy]] of extraCases.entries()){
 const s=source('test262',path),md=s.text.split('/*---')[1]?.split('---*/')[0];
 if(!md)throw Error('Missing metadata '+path);
 for(const field of ['flags','includes','features']){
  const line=md.match(new RegExp('^'+field+':\\s*\\[([^\\]]*)\\]','m'));
  const values=line?line[1].split(',').map(v=>v.trim()).filter(Boolean):[];
  if(JSON.stringify(values)!==JSON.stringify(policy[field]??[])||(!line&&new RegExp('^'+field+':','m').test(md)))throw Error('Unreviewed metadata '+field+' '+path);
 }
 const negative=md.match(/^negative:\s*\n\s+phase:\s*(\w+)\s*\n\s+type:\s*(\w+)/m);
 if(JSON.stringify(negative?{phase:negative[1],type:negative[2]}:null)!==JSON.stringify(policy.negative??null))throw Error('Unreviewed negative '+path);
 const async=policy.flags?.includes('async')??false;
 const extra=(policy.includes??[]).map(p=>source('test262','harness/'+p).text);
 if(async)extra.push(source('test262','harness/doneprintHandle.js').text);
 for(const strict of policy.flags?.includes('onlyStrict')?[true]:[false,true])upstreamCases.push({id:'test262-'+(i+2)+'-'+(strict?'strict':'sloppy'),spec:'Test262',module:'js/QuickJS',suite:'test262',kind:'test262',html:blank,strict,source:s.entry,code:s.text,harness:[...harness.map(h=>h.text),...extra],async,negative:policy.negative??null,features:policy.features??[]});
}
for(const [id,path,refPath,sentinel] of [
 ['wpt-body-nonpropagation','css/css-backgrounds/background-color-body-propagation-002.html','css/css-backgrounds/background-color-body-propagation-ref.html',{x:795,y:595,rgba:[0,128,0,255]}],
 ['wpt-root-display-none','css/css-backgrounds/background-color-root-propagation-001.html','css/reference/blank.html',{x:795,y:595,rgba:[255,255,255,255]}],
 ['wpt-background-clip-content','css/css-backgrounds/background-clip-content-box-002.html','css/reference/ref-filled-green-100px-square-only.html',{x:50,y:80,rgba:[0,128,0,255]}]
]){
 const a=source('wpt',path),b=source('wpt',refPath);
 upstreamCases.push({id,spec:'WPT',module:'paint/painter',suite:'wpt',kind:'reftest',html:a.text,referenceHTML:b.text,fixture:'upstream/wpt/'+path,referenceFixture:'upstream/wpt/'+refPath,source:a.entry,referenceSource:b.entry,viewport:{width:800,height:600},sentinel});
}
const domPath='dom/nodes/ParentNode-querySelector-dupe-id.html';
const domTest=source('wpt',domPath);
export const harnessResources={
 'testharness.js':source('wpt','resources/testharness.js').text,
 'testharnessreport.js':source('wpt','resources/testharnessreport.js').text+'\n;setup({output:false}); add_completion_callback(function(tests,status){globalThis.__labWptResult=JSON.stringify({status:status.status,message:status.message,tests:tests.map(function(t){return {name:t.name,status:t.status,message:t.message};})});});\n'
};
upstreamCases.push({id:'wpt-dom-duplicate-id',spec:'WPT',module:'dom/nodes',suite:'wpt',kind:'testharness',html:domTest.text,fixture:'upstream/wpt/'+domPath,source:domTest.entry,expectedSubtests:2});

for(const [id,path,count,module] of [
 ['wpt-selector-nth-last-of-type','dom/nodes/Element-matches-complex-nth-last-of-type.html',1,'css/matcher'],
 ['wpt-document-getelementbyid','dom/nodes/Document-getElementById.html',18,'dom/nodes']
]){
 const s=source('wpt',path);
 upstreamCases.push({id,spec:'WPT',module,suite:'wpt',kind:'testharness',html:s.text,fixture:'upstream/wpt/'+path,source:s.entry,expectedSubtests:count});
}

const moduleDir='test/language/module-code/';
for(const [name,deps,includes,features] of [
 ['eval-this.js',[],[],[]],
 ['eval-gtbndng-indirect-update.js',['eval-gtbndng-indirect-update_FIXTURE.js'],['fnGlobalObject.js'],[]],
 ['eval-rqstd-once.js',['eval-rqstd-once_FIXTURE.js'],['fnGlobalObject.js'],['export-star-as-namespace-from-module']]
]){
 const s=source('test262',moduleDir+name);
 const md=s.text.split('/*---')[1]?.split('---*/')[0];
 if(!md||!/^flags: \[module\]$/m.test(md)||/^negative:/m.test(md))throw Error('Unreviewed module metadata '+name);
 for(const [k,v] of [['includes',includes],['features',features]]){
  const m=md.match(new RegExp('^'+k+':\\s*\\[([^\\]]*)\\]','m'));
  if(JSON.stringify(m?m[1].split(',').map(x=>x.trim()):[])!==JSON.stringify(v))throw Error('Unexpected module metadata '+name+' '+k);
 }
 const prefix='upstream/test262/'+moduleDir;
 const html='<!doctype html><meta charset="utf-8"><script src="harness-sta.js"></script><script src="harness-assert.js"></script>'+includes.map(n=>'<script src="harness-'+n+'"></script>').join('')+'<script>globalThis.__labModuleResult="pending";</script><script type="module" src="'+name+'"></script>';
 // Keep original sources pristine in upstream/. A served copy appends an
 // unreachable-on-error completion marker; no source transformation/import rewrite.
 const resources=Object.fromEntries([
 [prefix+name,s.text+'\n;globalThis.__labModuleResult="complete";\n'],
 ...deps.map(n=>[prefix+n,source('test262',moduleDir+n).text]),
 [prefix+'harness-sta.js',harness[0].text],
 [prefix+'harness-assert.js',harness[1].text],
 ...includes.map(n=>[prefix+'harness-'+n,source('test262','harness/'+n).text])
 ]);
 upstreamCases.push({id:'test262-module-'+name.slice(0,-3),spec:'Test262',module:'js/modules',suite:'test262',kind:'module262',html,fixture:prefix+name+'.html',source:s.entry,resources,features});
}
for(const [id,path,count] of [
 ['wpt-timer-arguments','html/webappapis/timers/arguments.html',2],
 ['wpt-timer-cross-clear','html/webappapis/timers/cleartimeout-clearinterval.any.js',2],
 ['wpt-event-defaultprevented','dom/events/Event-defaultPrevented.html',8]
]){
 const s=source('wpt',path),fixture='upstream/wpt/'+path;
 const any=path.endsWith('.any.js');
 const html=any?'<!doctype html><meta charset="utf-8"><title>WPT window variant</title><script src="/resources/testharness.js"></script><script src="/resources/testharnessreport.js"></script><script src="'+path.split('/').pop()+'"></script>':s.text;
 upstreamCases.push({id,spec:'WPT',module:id.includes('timer')?'js/timers':'dom/events',suite:'wpt',kind:'testharness',html,fixture:fixture+(any?'.html':''),source:s.entry,expectedSubtests:count,...(any?{variant:'window',resources:{[fixture]:s.text}}:{})});
}
const gridPath='css/css-grid/grid-flexible-track-fractional-flex-factor.html',gridRef='css/css-grid/grid-flexible-track-fractional-flex-factor-ref.html';
const grid=source('wpt',gridPath),gridReference=source('wpt',gridRef);
upstreamCases.push({id:'wpt-grid-fractional-fr',spec:'WPT',module:'layout/grid',suite:'wpt',kind:'reftest',html:grid.text,referenceHTML:gridReference.text,fixture:'upstream/wpt/'+gridPath,referenceFixture:'upstream/wpt/'+gridRef,source:grid.entry,referenceSource:gridReference.entry,viewport:{width:800,height:600},sentinel:{x:300,y:50,rgba:[0,128,0,255]}});

for(const [id,path,reviewed] of [
 ['wpt-list-grid-fuzzy','css/css-lists/list-and-grid-001.html',[{rel:'match',href:'list-and-grid-001-ref.html'}]],
 ['wpt-list-position-match-mismatch','css/css-lists/list-style-position-001.html',[{rel:'match',href:'list-style-position-001-ref.html'},{rel:'mismatch',href:'list-style-position-001-notref.html'}]]
]){
 const s=source('wpt',path),actualLinks=links(s.text);
 if(JSON.stringify(actualLinks)!==JSON.stringify(reviewed))throw Error('Unreviewed reference list '+path);
 const prefix='upstream/wpt/'+path.slice(0,path.lastIndexOf('/')+1);
 const refs=reviewed.map(e=>{
  const entry=source('wpt',path.slice(0,path.lastIndexOf('/')+1)+e.href);
  if(/<link\b[^>]*\brel\s*=\s*["']?(?:match|mismatch)\b/i.test(entry.text))throw Error('Nested reference graph not supported');
  return {...e,fixture:prefix+e.href,source:entry.entry,html:entry.text};
 });
 upstreamCases.push({id,spec:'WPT',module:'layout/lists',suite:'wpt',kind:'reftest-graph',html:s.text,fixture:'upstream/wpt/'+path,source:s.entry,refs,resources:Object.fromEntries(refs.map(r=>[r.fixture,r.html])),tolerance:parseFuzzy(s.text),minInk:20,viewport:{width:800,height:600}});
}

const localLet=source('test262',moduleDir+'eval-gtbndng-local-bndng-let.js');
if(!/^flags: \[module\]$/m.test(localLet.text)||/^(negative|includes|features):/m.test(localLet.text))throw Error('Unreviewed local let module');
const modulePrefix='upstream/test262/'+moduleDir;
upstreamCases.push({id:'test262-module-local-let',spec:'Test262',module:'js/modules',suite:'test262',kind:'module262',html:'<!doctype html><meta charset="utf-8"><script src="harness-sta.js"></script><script src="harness-assert.js"></script><script>globalThis.__labModuleResult="pending";</script><script type="module" src="eval-gtbndng-local-bndng-let.js"></script>',fixture:modulePrefix+'eval-gtbndng-local-bndng-let.html',source:localLet.entry,resources:{[modulePrefix+'eval-gtbndng-local-bndng-let.js']:localLet.text+'\n;globalThis.__labModuleResult="complete";\n',[modulePrefix+'harness-sta.js']:harness[0].text,[modulePrefix+'harness-assert.js']:harness[1].text},features:[]});
const moduleControls={
 'early-strict-mode.js':'export const labExport=19; globalThis.__labModuleControl=(this===undefined&&labExport===19);',
 'early-dup-export-dflt.js':'export default 19; globalThis.__labModuleControl=(this===undefined);',
 'early-export-unresolvable.js':'const labNamed=19; export {labNamed}; globalThis.__labModuleControl=(this===undefined&&labNamed===19);'
};
for(const name of ['early-strict-mode.js','early-dup-export-dflt.js','early-export-unresolvable.js']){
 const s=source('test262',moduleDir+name),md=s.text.split('/*---')[1]?.split('---*/')[0];
 const moduleControl=moduleControls[name],controlPath=modulePrefix+'lab-negative-control-'+name;
 if(!md||!/^flags: \[module\]$/m.test(md)||!/^negative:\s*\n\s+phase: parse\s*\n\s+type: SyntaxError/m.test(md)||/^(includes|features):/m.test(md))throw Error('Unreviewed module negative '+name);
 upstreamCases.push({id:'test262-module-'+name.slice(0,-3),spec:'Test262',module:'js/modules',suite:'test262',kind:'module-negative',html:'<!doctype html><meta charset="utf-8"><script src="harness-sta.js"></script><script src="harness-assert.js"></script>',fixture:modulePrefix+name+'.html',source:s.entry,negative:{phase:'parse',type:'SyntaxError'},moduleSource:s.text,controlSource:moduleControl,moduleFixture:modulePrefix+name,controlFixture:controlPath,resources:{[modulePrefix+name]:s.text,[controlPath]:moduleControl,[modulePrefix+'harness-sta.js']:harness[0].text,[modulePrefix+'harness-assert.js']:harness[1].text}});
}
for(const suffix of ['001','002']){
 const path='css/css-grid/grid-with-content-dynamic-display-'+suffix+'.html',refPath='css/reference/ref-filled-green-100px-square-only.html';
 const a=source('wpt',path),b=source('wpt',refPath);
 upstreamCases.push({id:'wpt-grid-dynamic-display-'+suffix,spec:'WPT',module:'layout/grid',suite:'wpt',kind:'reftest',html:a.text,referenceHTML:b.text,fixture:'upstream/wpt/'+path,referenceFixture:'upstream/wpt/'+refPath,source:a.entry,referenceSource:b.entry,viewport:{width:800,height:600},sentinel:{x:50,y:80,rgba:[0,128,0,255]},foreground:true});
}

for(const suffix of ['003','005']){
 const path='css/css-flexbox/flexbox-writing-mode-'+suffix+'.html',refPath='css/css-flexbox/flexbox-writing-mode-'+suffix+'-ref.html';
 const a=source('wpt',path),b=source('wpt',refPath);
 upstreamCases.push({id:'wpt-flex-vertical-'+suffix,spec:'WPT',module:'layout/flexbox',suite:'wpt',kind:'reftest',html:a.text,referenceHTML:b.text,fixture:'upstream/wpt/'+path,referenceFixture:'upstream/wpt/'+refPath,source:a.entry,referenceSource:b.entry,viewport:{width:800,height:600},sentinel:{x:15,y:15,rgba:suffix==='003'?[0,255,255,255]:[0,0,0,255]},foreground:true});
}
const safeGrid=source('wpt','css/css-grid/alignment/grid-self-alignment-safe-overflow.html');
upstreamCases.push({id:'wpt-grid-safe-overflow',spec:'WPT',module:'layout/grid',suite:'wpt',kind:'testharness',html:safeGrid.text,fixture:'upstream/wpt/'+safeGrid.entry.path,source:safeGrid.entry,expectedSubtests:6});

const infraPrefix='infrastructure/reftest/';
const infraCases=[
 ...Array.from({length:8},(_,i)=>['reftest_match_and_mismatch-'+i+'.html',[2,3].includes(i)]),
 ['green-ref.html',true],['reftest_fuzzy_1.html',true],['reftest_fuzzy_no_differences.html',true],['reftest_fuzzy_no_differences_1.html',true],
 ['reftest_wait_0.html',true],['reftest_wait_TestRendered.html',true],
 // Legacy chaining semantics are deliberately NOT applied by current WPT.
 ['legacy/reftest_and_fail.html',true],['legacy/reftest_and_fail_0-ref.html',false]
];
for(const [name,expected] of infraCases){
 const path=infraPrefix+name,s=source('wpt',path),refs=parseInfra(path,s.text);
 if(!refs.length)throw Error('missing reviewed infra reference');
 const entries=refs.map(e=>({...e,source:source('wpt',e.path).entry}));
 const resources=Object.fromEntries([[path,s.text],...refs.map(e=>[e.path,source('wpt',e.path).text])].map(([p,h])=>['upstream/wpt/'+p,h]));
 upstreamCases.push({id:'wpt-infra-'+name.replaceAll('/','-').replace(/\.html$/,''),spec:'LAB',module:'wpt/infrastructure',suite:'wpt-infra',kind:'wpt-infra',html:s.text,fixture:'upstream/wpt/'+path,source:s.entry,refs:entries,resources,expectedVerdict:expected,wait:name.startsWith('reftest_wait_'),viewport:{width:800,height:600}});
}
const phases=[
 ['instn-named-err-not-found.js','resolution','SyntaxError',['instn-named-err-not-found-empty_FIXTURE.js'],"import { labValue } from './lab-phase-export.js'; globalThis.__labPhaseControl=(labValue===19&&this===undefined);"],
 ['eval-export-dflt-expr-err-get-value.js','runtime','ReferenceError',[],'export default 19; globalThis.__labPhaseControl=(this===undefined);'],
 ['eval-export-dflt-expr-err-eval.js','runtime','Test262Error',[],'export default 19; globalThis.__labPhaseControl=(this===undefined);']
];
for(const [name,phase,type,deps,control] of phases){
 const s=source('test262',moduleDir+name),md=s.text.split('/*---')[1]?.split('---*/')[0];
 if(!md||!/^flags: \[module\]$/m.test(md)||!md.includes('phase: '+phase)||!md.includes('type: '+type)||/^(features|includes):/m.test(md))throw Error('unreviewed module phase '+name);
 const testPath=modulePrefix+'lab-phase-'+name,controlPath=modulePrefix+'lab-phase-control-'+name;
 const instrumented='globalThis.__labBodyEntered=true;\n'+s.text;
 const resources=Object.fromEntries([[testPath,instrumented],[controlPath,control],[modulePrefix+'lab-phase-export.js','export const labValue=19;'],...deps.map(n=>[modulePrefix+n,source('test262',moduleDir+n).text]),[modulePrefix+'harness-sta.js',harness[0].text],[modulePrefix+'harness-assert.js',harness[1].text]]);
 upstreamCases.push({id:'test262-phase-'+name.slice(0,-3),spec:'Test262',module:'js/modules',suite:'test262',kind:'module-phase',html:'<!doctype html><meta charset="utf-8"><script src="harness-sta.js"></script><script src="harness-assert.js"></script>',fixture:modulePrefix+'phase-'+name+'.html',source:s.entry,negative:{phase,type},moduleSource:instrumented,controlSource:control,moduleFixture:testPath,controlFixture:controlPath,resources});
}

/* D7: reviewed files discovered from pinned directory listings. Original bytes,
   original harness and unique path-based IDs. Refuse unreviewed metadata. */
const d7Reviewed=[
  {
    "path": "test/built-ins/Array/isArray/15.4.3.2-1-2.js",
    "flags": [],
    "features": []
  },
  {
    "path": "test/built-ins/Array/isArray/15.4.3.2-1-3.js",
    "flags": [],
    "features": []
  },
  {
    "path": "test/built-ins/Array/isArray/15.4.3.2-1-4.js",
    "flags": [],
    "features": []
  },
  {
    "path": "test/built-ins/Array/isArray/15.4.3.2-1-5.js",
    "flags": [],
    "features": []
  },
  {
    "path": "test/built-ins/Map/prototype/get/returns-value-different-key-types.js",
    "flags": [],
    "features": [
      "Symbol"
    ]
  },
  {
    "path": "test/built-ins/Map/prototype/get/returns-value-normalized-zero-key.js",
    "flags": [],
    "features": []
  },
  {
    "path": "test/built-ins/Promise/prototype/then/rxn-handler-fulfilled-next.js",
    "flags": [
      "async"
    ],
    "features": []
  },
  {
    "path": "test/built-ins/Promise/prototype/then/rxn-handler-thrower.js",
    "flags": [
      "async"
    ],
    "features": []
  },
  {
    "path": "test/built-ins/Array/isArray/15.4.3.2-1-6.js",
    "flags": [],
    "features": []
  },
  {
    "path": "test/built-ins/Array/isArray/15.4.3.2-1-7.js",
    "flags": [],
    "features": []
  },
  {
    "path": "test/built-ins/Array/isArray/15.4.3.2-1-8.js",
    "flags": [],
    "features": []
  },
  {
    "path": "test/built-ins/Array/isArray/15.4.3.2-1-9.js",
    "flags": [],
    "features": []
  },
  {
    "path": "test/built-ins/Map/prototype/get/this-not-object-throw.js",
    "flags": [],
    "features": [
      "Symbol"
    ]
  },
  {
    "path": "test/built-ins/Promise/prototype/then/rxn-handler-identity.js",
    "flags": [
      "async"
    ],
    "features": []
  },
  {
    "path": "test/built-ins/Promise/prototype/then/prfm-rejected.js",
    "flags": [
      "async"
    ],
    "features": []
  }
];
for(const policy of d7Reviewed){
 const s=source('test262',policy.path);
 const md=s.text.split('/*---')[1]?.split('---*/')[0];
 if(!md)throw Error('Missing D7 metadata '+policy.path);
 const fields=[...md.matchAll(/^([A-Za-z][\w-]*):/gm)].map(m=>m[1]);
 const allowed=new Set(['esid','es5id','es6id','description','info','author','flags','features']);
 if(fields.some(k=>!allowed.has(k))||new Set(fields).size!==fields.length)throw Error('Unreviewed D7 metadata '+policy.path);
 for(const key of ['flags','features']){
  const line=md.match(new RegExp('^'+key+':\\s*\\[([^\\]]*)\\]\\s*$','m'));
  const value=line?line[1].split(',').map(v=>v.trim()).filter(Boolean):[];
  if((fields.includes(key)&&!line)||JSON.stringify(value)!==JSON.stringify(policy[key]))throw Error('D7 metadata mismatch '+policy.path+' '+key);
 }
 const async=policy.flags.includes('async');
 for(const strict of [false,true])upstreamCases.push({id:'test262-d7-'+policy.path.slice(5,-3).replaceAll('/','-')+'-'+(strict?'strict':'sloppy'),spec:'Test262',module:'js/QuickJS',suite:'test262',kind:'test262',html:blank,strict,source:s.entry,code:s.text,harness:[...harness.map(h=>h.text),...(async?[source('test262','harness/doneprintHandle.js').text]:[])],async,negative:null,features:policy.features});
}

/* D7 WPT: reviewed, original single-window HTML; two pinned harness resources. */
for(const [id,path,count,module] of [
  [
    "wpt-event-type",
    "dom/events/Event-type.html",
    3,
    "dom/events"
  ],
  [
    "wpt-event-type-empty",
    "dom/events/Event-type-empty.html",
    2,
    "dom/events"
  ],
  [
    "wpt-closest-null",
    "dom/nodes/Element-closest-null-selectors.html",
    2,
    "dom/nodes"
  ],
  [
    "wpt-node-same",
    "dom/nodes/Node-isSameNode.html",
    9,
    "dom/nodes"
  ]
]){
 const s=source('wpt',path);
 const scripts=[...s.text.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)].map(m=>m[1]);
 if(JSON.stringify(scripts)!==JSON.stringify(['/resources/testharness.js','/resources/testharnessreport.js']))throw Error('Unreviewed WPT dependencies '+path);
 upstreamCases.push({id,spec:'WPT',module,suite:'wpt',kind:'testharness',html:s.text,fixture:'upstream/wpt/'+path,source:s.entry,expectedSubtests:count});
}

import {reviewedWindowCase} from './wpt-window-policy.mjs';
// D8a: reviewed original sources, including generated single-window harness wrappers.
for(const row of [
  [
    "wpt-mutation-sanity",
    "dom/nodes/MutationObserver-sanity.html",
    16,
    "dom/mutation"
  ],
  [
    "wpt-mutation-callback-args",
    "dom/nodes/MutationObserver-callback-arguments.html",
    1,
    "dom/mutation"
  ],
  [
    "wpt-mutation-callback-order",
    "dom/nodes/MutationObserver-callback-order.window.js",
    3,
    "dom/mutation"
  ],
  [
    "wpt-event-order-target",
    "dom/events/Event-dispatch-order-at-target.html",
    5,
    "dom/events"
  ],
  [
    "wpt-storage-clear",
    "webstorage/storage_clear.window.js",
    2,
    "web/storage"
  ],
  [
    "wpt-cssom-delimiter",
    "css/cssom/cssstyledeclaration-csstext-final-delimiter.html",
    3,
    "css/cssom"
  ],
  [
    "wpt-timer-handles",
    "html/webappapis/timers/settimeout-setinterval-handles.html",
    2,
    "js/timers"
  ]
])upstreamCases.push(reviewedWindowCase(row,source('wpt',row[1])));

import {reviewedRegistryCases} from './reviewed-registry.mjs';
const reviewedRegistry=JSON.parse(readFileSync(new URL('./upstream/reviewed-extra.json',import.meta.url),'utf8'));
const registryCases=reviewedRegistryCases(reviewedRegistry,source,manifest.revisions);
const existingSources=new Set(upstreamCases.map(c=>c.source?.suite+'/'+c.source?.path));
for(const c of registryCases)if(existingSources.has(c.source.suite+'/'+c.source.path))throw Error('Registry duplicates earlier upstream test '+c.source.path);
upstreamCases.push(...registryCases);

/* D8d: reviewed static WPT reftests, original test/reference pair,
   same 800x600 viewport, exact RGB; nonblank guard in both engines. */
for(const [id,path,refPath,module] of [
  [
    "wpt-flex-nested-center",
    "css/css-flexbox/flexbox-align-items-center-nested-001.html",
    "css/css-flexbox/flexbox-align-items-center-nested-001-ref.html",
    "layout/flexbox"
  ],
  [
    "wpt-flex-gap-absolute",
    "css/css-flexbox/flexbox-gap-position-absolute.html",
    "css/css-flexbox/flexbox-gap-position-absolute-ref.html",
    "layout/flexbox"
  ],
  [
    "wpt-grid-auto-fill-orthogonal",
    "css/css-grid/grid-container-auto-fill-max-width-stretch-orthogonal-002.html",
    "css/css-grid/grid-container-auto-fill-max-width-stretch-orthogonal-002-ref.html",
    "layout/grid"
  ]
]){
 const s=source('wpt',path),b=source('wpt',refPath),refs=links(s.text);
 if(JSON.stringify(refs)!==JSON.stringify([{rel:'match',href:refPath.split('/').pop()}]))throw Error('Unreviewed visual reference '+path);
 if(/<script\b|<link\b[^>]*\brel\s*=\s*["']?stylesheet|\burl\s*\(/i.test(s.text+b.text)||/<link\b[^>]*\brel\s*=\s*["']?(match|mismatch)\b/i.test(b.text))throw Error('Unreviewed visual dependencies '+path);
 const fixture='upstream/wpt/'+refPath;
 upstreamCases.push({id,spec:'WPT',module,suite:'wpt',kind:'reftest-graph',html:s.text,fixture:'upstream/wpt/'+path,source:s.entry,refs:[{...refs[0],fixture,source:b.entry,html:b.text}],resources:{[fixture]:b.text},tolerance:parseFuzzy(s.text),minInk:20,viewport:{width:800,height:600}});
}


// D13a: original window storage tests, independently checked native count.
for(const row of [
 ['wpt-storage-length','webstorage/storage_length.window.js',4,'web/storage'],
 ['wpt-storage-removeitem','webstorage/storage_removeitem.window.js',8,'web/storage'],
 ['wpt-storage-getitem','webstorage/storage_getitem.window.js',8,'web/storage'],
 ['wpt-storage-key','webstorage/storage_key.window.js',22,'web/storage']
])upstreamCases.push(reviewedWindowCase(row,source('wpt',row[1])));

// Original dynamic reftest and its exact pinned dependencies. No guest mutation
// from the runner; the official page is responsible for signalling readiness.
{
 const path='svg/painting/svg-percent-stroke-width-viewbox-update.html';
 const refPath='svg/painting/svg-percent-stroke-width-viewbox-update-ref.html';
 const a=source('wpt',path),b=source('wpt',refPath);
 const dependencies=['common/rendering-utils.js','common/reftest-wait.js'];
 const scripts=[...a.text.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map(m=>m[1]);
 if(JSON.stringify(scripts)!==JSON.stringify(dependencies.map(p=>'/'+p))||JSON.stringify(links(a.text))!==JSON.stringify([{rel:'match',href:refPath.split('/').pop()}]))throw Error('Unreviewed dynamic dependencies');
 const deps=dependencies.map(p=>source('wpt',p));
 const rootResources=Object.fromEntries(deps.map(d=>[d.entry.path,d.text]));
 upstreamCases.push({id:'wpt-svg-viewbox-dynamic-stroke',spec:'WPT',module:'svg/dynamic',suite:'wpt',kind:'reftest-wait-reviewed',html:a.text,fixture:'upstream/wpt/'+path,source:a.entry,referenceHTML:b.text,referenceFixture:'upstream/wpt/'+refPath,referenceSource:b.entry,rootResources,dependencySources:deps.map(d=>d.entry),waitState:{ids:['svgPolyRoot','svgPolyWithCalcStrokeWidthRoot','svgCircleRoot','svgRectRoot'],viewBox:'40 40 20 20'},viewport:{width:800,height:600},foreground:true});
}

// D14a original forms, event and window microtask tests. Worker variant not executed.
for(const row of [
  [
    "wpt-input-checkvalidity",
    "html/semantics/forms/the-input-element/input-checkvalidity.html",
    1,
    "html/forms"
  ],
  [
    "wpt-input-customvalidity",
    "html/semantics/forms/the-input-element/input-setcustomvalidity.html",
    1,
    "html/forms"
  ],
  [
    "wpt-input-dirty-flag",
    "html/semantics/forms/the-input-element/input-value-dirty-flag.html",
    5,
    "html/forms"
  ],
  [
    "wpt-event-dispatch-returnvalue",
    "dom/events/EventTarget-dispatchEvent-returnvalue.html",
    2,
    "dom/events"
  ],
  [
    "wpt-event-shadow-order",
    "dom/events/Event-dispatch-listener-order.window.js",
    1,
    "dom/events"
  ],
  [
    "wpt-queue-microtask-window",
    "html/webappapis/microtask-queuing/queue-microtask.any.js",
    5,
    "js/jobs"
  ]
])upstreamCases.push(reviewedWindowCase(row,source('wpt',row[1])));
