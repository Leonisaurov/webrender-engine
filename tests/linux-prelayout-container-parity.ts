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
];
const pure=queries.filter(q=>!/(?:style|scroll-state)\s*\(/i.test(q));
const conditions=['near','outer','scroll','missing',null].flatMap(name=>queries.map(query=>({kind:'query',name,query})));
function make(E:any){
 const e=Object.create(E.prototype); e.viewport={width:640,height:400};e.containerResultCache=new WeakMap();e.containerConditionIds=new WeakMap();e.nextContainerConditionId=1;e.documentGeneration=1;e.lastLayoutAttemptGeneration=-1;
 const doc:any={documentElement:null};let parent:any=null;const nodes:any[]=[];
 for(let i=0;i<10;i++){let node:any={uid:i+1,ownerDocument:doc,parentElement:parent,_computedStyle:style(i===0?'size':i===3?'inline-size':i===6?'scroll-state':'normal',i===0?'outer':i===3?'near':i===6?'scroll':'other',i%2?'vertical-rl':'horizontal-tb'),children:[]};if(parent)parent.children.push(node);else doc.documentElement=node;nodes.push(node);parent=node}
 const target={uid:11,parentElement:parent,ownerDocument:doc,children:[]};parent.children.push(target);e.document=doc;
 let lookups=0;const original=e.findContainerForQuery.bind(e);e.findContainerForQuery=(...args:any[])=>{lookups++;return original(...args)};
 e.containerQueryRules=()=>[{}];e.styleEngine={containerQueriesFor:(el:any)=>el===target?conditions:[],withRuleIndexPass:(fn:()=>unknown)=>fn()};
 return {e,doc,nodes,target,lookups:()=>lookups,markBoxes:()=>{for(const n of nodes)n._primaryBox={contentW:240,contentH:180,scroll:{contentW:440,contentH:360,x:5,y:3}}}};
}
const before=make(Before),after=make(After);
let checks=0;
function compare(label:string){
 for(const c of conditions){assert.equal(after.e.evaluateContainerCondition(c,after.target),before.e.evaluateContainerCondition(c,before.target),JSON.stringify({label,c}));checks++;}
 assert.equal(after.e.containerQuerySignature(),before.e.containerQuerySignature(),label);checks++;
}
let b=before.lookups(),a=after.lookups();
for(const q of pure)for(const name of ['near','outer',null]){
 const condition={kind:'query',name,query:q};
 assert.equal(before.e.evaluateContainerCondition(condition,before.target),false);
 assert.equal(after.e.evaluateContainerCondition(condition,after.target),false);checks+=2;
}
const prelayoutLookups={before:before.lookups()-b,after:after.lookups()-a};
assert.ok(prelayoutLookups.before>0&&prelayoutLookups.after===0,JSON.stringify(prelayoutLookups));
compare('fresh actual pure/style/scroll and mixed, no boxes');
before.markBoxes();after.markBoxes();
compare('adopted ancestor box even before current generation layout');
before.e.lastLayoutAttemptGeneration=1;after.e.lastLayoutAttemptGeneration=1;
compare('first layout established');
for(const item of [before,after]){
 item.nodes[0]._primaryBox.contentW=70;item.nodes[3]._primaryBox.contentW=500;item.nodes[6]._primaryBox.scroll.y=0;
 item.nodes[3]._computedStyle=style('size','near','vertical-rl','no');item.e.viewport.width=320;
}
compare('post-layout size/style/scroll/viewport invalidation');
before.e.documentGeneration++;after.e.documentGeneration++;
for(const item of [before,after])for(const node of item.nodes)delete node._primaryBox;
compare('new generation returns to unresolved size-only');
console.log('PRELAYOUT_CONTAINER_SEMANTICS',JSON.stringify({checks,prelayoutLookups,styleScrollMixed:true,adoptedBox:true,layoutInvalidation:true,newGeneration:true}));
