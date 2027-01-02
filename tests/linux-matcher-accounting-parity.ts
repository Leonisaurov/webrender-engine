import assert from 'node:assert/strict';
import { Document } from '../src/engine/dom/nodes';
import {parseSelectorList} from '../src/engine/css/selector';
import * as baseline from '../src/engine/css/matcher-baseline-ci';
import * as optimized from '../src/engine/css/matcher';

const doc = new Document();
const html = doc.createElement('html');
doc.appendChild(html); doc.documentElement = html;
const root = doc.createElement('main');
html.appendChild(root); root.setAttribute('class','group');
const first = doc.createElement('div');
first.setAttribute('class','item row'); first.setAttribute('data-k','0');
first.setAttribute('id','first'); root.appendChild(first);
const second = doc.createElement('div');
second.setAttribute('class','item row skip'); second.setAttribute('data-k','1'); root.appendChild(second);
const third = doc.createElement('div');
third.setAttribute('class','item row'); third.setAttribute('data-k','2'); root.appendChild(third);
const span=doc.createElement('span'); span.setAttribute('class','inner'); third.appendChild(span);
root.appendChild(doc.createTextNode('gap'));
const selectors=[
 '*','div','.item','#first','.item.row[data-k="0"]',
 '.item.row[data-k="1"]::before','.item::after','::before',
 '.group > .item[data-k="2"]:not(.skip)',
 '.item:is([data-k="0"],.never)', '.group .item.row[data-k="2"]::after',
 '.row + .row','.row ~ .row','.group:has(> .item.skip)',
 '.item:nth-child(2 of .row)', '.item:nth-last-child(2 of .row)',
 ':scope > .row', ':scope .inner', 'main > .row > span',
 '.item:not(.skip)::before','[data-k^=""]','[data-k="2" i]',
 '.group:not([unknown])', 'div:first-child','div:last-child','div:nth-of-type(3)',
 'main > div.row + div.skip ~ div.row::after'
];
function snapshot(b:any):any { return b?{remaining:b.remaining,exceeded:b.exceeded,maxWork:b.maxWork,parent:snapshot(b.parent)}:null; }
function makeBudget(api:any,limits:number[],preExhausted=-1){
 let b:any;
 for(let i=limits.length-1;i>=0;i--){
   b=api.createSelectorMatchBudget(limits[i],b);
   if(i===preExhausted)b.exceeded=true;
 }
 return b;
}
function invoke(api:any, limits:number[]|null, el:any, ast:any, scope:any, boundary:boolean, preExhausted=-1){
 const b=limits?makeBudget(api,limits,preExhausted):undefined;
 let result:any;
 try {result={value:api.matchForStyle(el,ast,scope,boundary,undefined,b)};}
 catch(e:any){ result={error:e.constructor.name,message:e.message}; }
 return {result,budget:snapshot(b)};
}
let checks=0;
for(const source of selectors){
 const list=parseSelectorList(source);
 assert.ok(list?.length,source);
 for(const ast of list!) for(const el of [root,first,second,third,span]) for(const boundary of [false,true]){
   const scope=root;
   for(let i=0;i<=32;i++){
     for(const limits of [[i],[i,8],[8,i],[i,9,13],[64,i,128]]){
       assert.deepEqual(invoke(optimized,limits,el,ast,scope,boundary),invoke(baseline,limits,el,ast,scope,boundary),JSON.stringify({source,limits,boundary,tag:el.tagName}));
       checks++;
     }
   }
   for(const exhausted of [0,1,2]){
     assert.deepEqual(invoke(optimized,[100,100,100],el,ast,scope,boundary,exhausted),invoke(baseline,[100,100,100],el,ast,scope,boundary,exhausted),source);checks++;
   }
   assert.deepEqual(invoke(optimized,null,el,ast,scope,boundary),invoke(baseline,null,el,ast,scope,boundary),source);checks++;
 }
}
for(const limits of [[0],[1],[9],[8,9],[9,8],[3,6,2]]) for(const cost of [undefined,0,1,2,0.8,1.1,-3,Infinity,NaN]){
 function charge(api:any){
   const b=makeBudget(api,limits);
   let error:string|null=null;
   try {api.chargeSelectorMatchBudget(b,cost)} catch(e:any){error=e.constructor.name+':'+e.message}
   return {error,budget:snapshot(b)};
 }
 assert.deepEqual(charge(optimized),charge(baseline),JSON.stringify([limits,cost]));checks++;
}
// Mutable DOM reused between calls: no stale matcher cache.
third.setAttribute('class','item skip');
third.setAttribute('data-k','0');
const complex=parseSelectorList('.item:not(.skip)[data-k="0"]::after')![0];
assert.deepEqual(invoke(optimized,[150],third,complex,root,false),invoke(baseline,[150],third,complex,root,false));
console.log('MATCHER_ACCOUNTING_PARITY',JSON.stringify({checks,selectors:selectors.length,parentAndFailureBoundaries:true,explicitCosts:true,mutation:true}));
