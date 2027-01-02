import assert from 'node:assert/strict';
import { RenderEngine as Before } from '../src/engine/engine-baseline-ci';
import { RenderEngine as After } from '../src/engine/engine-candidate-ci';

function style(type:string,name:string,writing='horizontal-tb',token='yes'){
 return {containerType:type,fontSizePx:16,rootFontSizeRef:16,get:(k:string)=>k==='container-name'?name:k==='writing-mode'?writing:k==='direction'?'ltr':k.startsWith('overflow')?'auto':'',customPropertyValue:(k:string)=>k==='--token'?token:undefined};
}
const queries=[
 '(width > 100px)','(height >= 150px)','(inline-size > 100px)','(block-size < 300px)','(orientation: landscape)','(aspect-ratio > 1)','(200px <= width < 300px)',
 'not (width > 100px)','(width > 1px) or (height > 1px)','(width > 1px) and (height > 1px)','((width > 0px) and (height > 0px))','(invalid)','',
 'style(--token: yes)','STYLE  (--token: width)','style(--token: "height (a)")','style(--token: nested(width(4)))',
 'style(--token: yes) and (width > 100px)','(style(--token: yes) or (inline-size > 80px))','not (style(--token: no))',
 'scroll-state(scrollable: y)','scroll-state(scrolled: none)','(width > 100px) and scroll-state(scrollable: y)',
 'not ((width > 500px) and (invalid))','not ((width > 100px) and (invalid))','(invalid) or (width > 100px)',
 '(width > 100px) and (invalid)','not ((invalid) or (width > 500px))','(width > 500px) and (width > 100px) and (height > 10px)',
 '((width > 500px) or (height > 10px)) and (width > 100px)','(width > 500px) OR (height > 10px) OR (invalid)',
 'not not (width > 200px)','((width > 100px))','(width > 100px) or','style(--token: "a and b")','(invalid) or (invalid)',
];
const pure=queries.filter(q=>!/(?:style|scroll-state)\s*\(/i.test(q));
const conditions=['near','outer','scroll','missing',null].flatMap(name=>queries.map(query=>({kind:'query',name,query})));
function make(E:any){
 const e=Object.create(E.prototype); e.viewport={width:640,height:400};e.containerResultCache=new WeakMap();e.containerSyntaxMemo=new Map();e.containerConditionIds=new WeakMap();e.nextContainerConditionId=1;e.documentGeneration=1;e.lastLayoutAttemptGeneration=-1;
 const doc:any={documentElement:null};let parent:any=null;const nodes:any[]=[];
 for(let i=0;i<10;i++){let node:any={uid:i+1,ownerDocument:doc,parentElement:parent,_computedStyle:style(i===0?'size':i===3?'inline-size':i===6?'scroll-state':'normal',i===0?'outer':i===3?'near':i===6?'scroll':'other',i%2?'vertical-rl':'horizontal-tb'),children:[]};if(parent)parent.children.push(node);else doc.documentElement=node;nodes.push(node);parent=node}
 const target={uid:11,parentElement:parent,ownerDocument:doc,children:[]};parent.children.push(target);e.document=doc;
 let lookups=0;const trace:string[]=[];const original=e.findContainerForQuery.bind(e);e.findContainerForQuery=(...args:any[])=>{lookups++;trace.push(String(args[2]??args[0].query));return original(...args)};
 e.containerQueryRules=()=>[{}];e.styleEngine={containerQueriesFor:(el:any)=>el===target?conditions:[],withRuleIndexPass:(fn:()=>unknown)=>fn()};
 return {e,doc,nodes,target,trace,lookups:()=>lookups,markBoxes:()=>{for(const n of nodes)n._primaryBox={contentW:240,contentH:180,scroll:{contentW:440,contentH:360,x:5,y:3}}}};
}
const before=make(Before),after=make(After);

let checks=0, orderChecks=0;
function evaluated(c:any,label:string){
 before.trace.length=after.trace.length=0;
 const a=before.e.evaluateContainerCondition(c,before.target),b=after.e.evaluateContainerCondition(c,after.target);
 assert.equal(b,a,JSON.stringify({label,c,a,b}));checks++;
 assert.deepEqual(after.trace,before.trace,JSON.stringify({label,c,old:before.trace,next:after.trace}));orderChecks++;
 return b;
}
function compare(label:string){
 for(const c of conditions)for(let repeat=0;repeat<2;repeat++)evaluated(c,label);
 assert.equal(evaluated(null,label),true);
 const nested={kind:'and',of:[{kind:'query',name:'outer',query:'(width > 100px) or (invalid)'},{kind:'query',name:'outer',query:'(height > 1px) and (width > 1px)'}]};
 evaluated(nested,label);
 assert.equal(after.e.containerQuerySignature(),before.e.containerQuerySignature(),label);checks++;
}
compare('fresh actual pure/style/scroll and mixed, no boxes');
before.markBoxes();after.markBoxes();
compare('adopted ancestor box even before current generation layout');
before.e.lastLayoutAttemptGeneration=1;after.e.lastLayoutAttemptGeneration=1;
compare('first layout established');
const known=[
 ['(width > 100px)',true],['(invalid)',false],
 ['(invalid) or (width > 100px)',true],['(width > 100px) and (invalid)',false],
 ['not ((width > 500px) and (invalid))',true],['not ((width > 100px) and (invalid))',false],
 ['not ((invalid) or (width > 500px))',false],['(width > 500px) OR (height > 10px) OR (invalid)',true],
] as const;
for(const [query,result] of known)assert.equal(evaluated({kind:'query',name:'outer',query},'three-valued positive controls'),result,query);
const eager={kind:'query',name:'outer',query:'(width > 10px) or (height > 10000px) or (invalid)'};
assert.equal(evaluated(eager,'eager ordered leaves'),true);
assert.deepEqual(after.trace,['width > 10px','height > 10000px','invalid']);
for(const item of [before,after]){
 item.nodes[0]._primaryBox.contentW=70;item.nodes[3]._primaryBox.contentW=500;item.nodes[6]._primaryBox.scroll.y=0;
 item.nodes[3]._computedStyle=style('size','near','vertical-rl','no');item.e.viewport.width=320;
}
compare('post-layout size/style/scroll/viewport invalidation');
const changed={kind:'query',name:'outer',query:'(width > 100px) and (height > 1px)'};
evaluated(changed,'mutable condition exact original');changed.query='(width > 1px) or (invalid)';
evaluated(changed,'same condition identity new raw syntax');
before.e.documentGeneration++;after.e.documentGeneration++;
for(const item of [before,after])for(const node of item.nodes)delete node._primaryBox;
compare('new generation returns to unresolved size-only');
const cache=after.e.containerSyntaxMemo;
assert(cache.size>0&&cache.size<=256);
const syntax=after.e.readQueryEvaluation(eager.query);assert(Array.isArray(syntax));
assert.equal(after.e.readQueryEvaluation(eager.query),syntax);
assert.equal(after.e.readQueryEvaluation(' '.repeat(1025)),undefined);
for(let i=0;i<300;i++)after.e.readQueryEvaluation('(width > '+(20000+i)+'px) or (invalid)');
assert.equal(cache.size,256);assert.equal(after.e.readQueryEvaluation('(width > 987654px) or (invalid)'),undefined);
console.log('COMPACT_BOOLEAN_SYNTAX_PARITY',JSON.stringify({checks,orderChecks,threeValuedControls:known.length,eagerLeaves:true,liveMutation:true,hardLimit:256}));
