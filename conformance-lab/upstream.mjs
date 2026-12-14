import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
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
