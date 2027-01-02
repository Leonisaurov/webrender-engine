import assert from 'node:assert/strict';
import { Document } from '../src/engine/dom/nodes';
import * as current from '../src/engine/css/matcher';
import * as original from '../src/engine/css/matcher-legacy';
const d=new Document(),root=d.createElement('main');d.appendChild(root);
const nodes=[];
for(let i=0;i<160;i++){
  root.appendChild(d.createTextNode(' '));
  const e=d.createElement(i%2?'span':'div');e.setAttribute('class',i%2?'b':'a');root.appendChild(e);nodes.push(e);
  if(i%5===0)root.appendChild(d.createComment('ignored'));
}
function evaluate(m,el,sel,limit,outer){
  const parent=m.createSelectorMatchBudget(outer);
  const budget=m.createSelectorMatchBudget(limit,parent);
  let result;
  try{result=m.matchesSelector(el,sel,undefined,root,undefined,budget)}catch(e){result=e.constructor.name+':'+e.message;}
  return [result,budget.remaining,budget.exceeded,parent.remaining,parent.exceeded];
}
let count=0;
for(let phase=0;phase<2;phase++){
 for(const e of [nodes[0],nodes[1],nodes[75],nodes[158],nodes[159]]){
  for(const sel of ['.a + .b','.a ~ .b','.b + .a','.a:has(+ .b)','.a:has(~ .b)','.x + .b',':nth-child(3n+1)',':nth-last-child(2n)',':nth-of-type(odd)',':nth-last-of-type(even)',':first-of-type',':last-of-type']) {
   for(const lim of [0,1,2,4,8,16,31,63,127,256,350,511,1000,20000])for(const outer of [7,100,350,20000]){
    assert.deepEqual(evaluate(current,e,sel,lim,outer),evaluate(original,e,sel,lim,outer),JSON.stringify({phase,sel,lim,outer}));
    count++;
   }
  }
 }
 root.insertBefore(nodes[159],nodes[0]);root.removeChild(nodes[3]);root.appendChild(nodes[3]);
}
let styleCount=0;
for(const e of [nodes[0],nodes[1],nodes[75],nodes[158],nodes[159]]){
 for(const selector of ['.a','.a::before','.b::after','.a + .b','.a + .b::before','.a:has(+ .b)','main > .b:nth-child(even)::after','::before']){
  for(const lim of [0,1,2,4,8,16,64,256,511,20000]){
   for(const parent of [5,100,20000]){
    const ev=(m)=>{const ast=m.parseSelectorList(selector);assert(ast?.length===1);
      const outer=m.createSelectorMatchBudget(parent),budget=m.createSelectorMatchBudget(lim,outer);
      let result;try{result=m.matchForStyle(e,ast[0],root,false,undefined,budget)}catch(e){result=e.constructor.name+':'+e.message;}
      return [result,budget.remaining,budget.exceeded,outer.remaining,outer.exceeded];};
    assert.deepEqual(ev(current),ev(original),JSON.stringify({selector,lim,parent}));styleCount++;
   }
  }
 }
}
console.log('SELECTOR_BUDGET_PARITY',count,'STYLE_PSEUDO_PARITY',styleCount);
