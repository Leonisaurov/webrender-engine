import assert from 'node:assert/strict';
import { StyleEngine } from '../src/engine/css/cascade';
import { StyleEngine as Before } from '../src/engine/css/cascade-legacy';
import { parseStylesheet } from '../src/engine/css/parser';
import { createSelectorMatchBudget, matchesSimple } from '../src/engine/css/matcher';
import { Document } from '../src/engine/dom/nodes';
import { RenderEngine } from '../src/engine/engine';
import { CanvasRecorder } from '../android/engine/canvas-recorder';

const authored=Array.from({length:70},(_,i)=>`[data-name-${i}="x"]{margin-left:${i%5}px}`).join('')+
 Array.from({length:200},(_,i)=>`[data-index="${i%17}"][data-kind="k${i%7}"],[data-kind="k${i%7}"]{color:rgb(${i%255},3,33);padding-left:${i%4}px}`).join('');
const controls=String.raw`
@namespace f url("urn:test");
[data-kind="k1"],[data-kind="k1"]{width:25px}
[data-kind="K1" i]{height:17px}
[data-kind="k1" s]{border-left:2px solid}
[DATA-KIND="k1"]{border-right:3px solid}
[data-kind^="k"]{padding-top:4px}
[data-kind]{padding-right:5px}
[data-empty=""]{margin-top:6px}
[data-\69ndex="7"]{margin-right:7px}
[data-index="\37"]{margin-bottom:8px}
[f|data-kind="k1"]{outline-color:green}
[*|data-kind="k1"]{outline-width:2px}
[data-kind="k1"]::before{content:"q";color:blue}
[data-kind="k1"]:not([data-forbidden])::after{content:"x"}
[data-kind="k1"] + [data-kind="k2"]{background-color:cyan}
`;
const css=controls+authored;
function tree(){
 const doc=new Document(),html=doc.createElement('html'),body=doc.createElement('body');doc.appendChild(html);html.appendChild(body);doc.documentElement=html;doc.body=body;const targets=[];
 for(let i=0;i<24;i++){
  const el=doc.createElement(i%5===0?'rect':'div',i%5===0?'svg':'html');el.setAttribute('data-index',String(i%17));el.setAttribute('data-kind','k'+String(i%7));el.setAttribute('data-name-'+String(i%70),'x');if(i%3===0)el.setAttribute('data-empty','');if(i%4===0)el.setAttributeNS('urn:test','f:data-kind','k1');body.appendChild(el);targets.push(el)
 }
 return {doc,html,body,targets};
}
function make(E:any,s=css){
 const context={viewport:{width:640,height:400},rootFontSize:16,sheets:[parseStylesheet(s,null)],uaSheet:parseStylesheet('',null),mediaActive:()=>true,containerActive:()=>true,selectorMatchBudget:createSelectorMatchBudget(1000000)};
 const engine=new E(context);return {engine,context};
}
const key=(e:any)=>[e.origin,e.rule.cascadeOrder,e.sel,e.rule.selectorText];
function selectAttr(entry:any){
 const selector=entry.rule.selectors[entry.sel],last=selector.compounds[selector.compounds.length-1];
 return last?.simples.find((s:any)=>s.kind==='attr'&&(s.namespacePrefix===undefined||s.namespacePrefix===null||s.namespacePrefix==='')&&/^data-[a-z0-9_-]+$/.test(s.name)&&s.op==='='&&typeof s.value==='string'&&s.value.length<=128&&(s.flag===undefined||s.flag===null||s.flag==='s'))??null;
}
const old=make(Before),now=make(StyleEngine),a=tree(),b=tree();let checks=0;
function compareCandidates(){
 old.engine.withRuleIndexPass(()=>now.engine.withRuleIndexPass(()=>{
  const generic=old.engine.ruleIndex().get('*')??[],genericSet=new Set(generic),names=new Set<string>(),indexed=new Map<any,any>();
  for(const entry of generic){const attr=selectAttr(entry);if(attr&&(names.has(attr.name)||names.size<64)){names.add(attr.name);indexed.set(entry,attr)}}
  for(let i=0;i<a.targets.length;i++){
   const el=a.targets[i],other=b.targets[i];const before=old.engine.candidatesFor(el),after=now.engine.candidatesFor(other);
   const expected=before.filter((entry:any)=>{
    if(!genericSet.has(entry)||!indexed.has(entry))return true;const attr=indexed.get(entry);
    const exact=el.getAttributeNS(null,attr.name)===attr.value;
    assert.equal(matchesSimple(el,attr,a.doc.documentElement!,entry.rule.namespaces),exact);return exact;
   });
   assert.deepEqual(after.map(key),expected.map(key),'candidate order and duplicate entries');
   checks+=after.length;
  }
  assert.equal(names.size,64,'bounded indexed names and fallback exercised');
 }));
}
const kinds=['before','after','marker','placeholder','selection'] as const;
function styles(x:any,t:any){
 x.context.selectorMatchBudget=createSelectorMatchBudget(1000000);
 const result=x.engine.withRuleIndexPass(()=>{const root=x.engine.computeStyle(t.html,null),body=x.engine.computeStyle(t.body,root);return t.targets.map((el:any)=>{el._usedRules=[];const style=x.engine.computeStyle(el,body);return {longhands:[...style.longhands],custom:[...style.customProps],rules:(el._usedRules??[]).map((r:any)=>r.rule.selectorText),pseudo:kinds.map(k=>x.engine.hasPseudoRules(el,k))}})});
 return {result,remaining:x.context.selectorMatchBudget.remaining};
}
compareCandidates();
let before=styles(old,a),after=styles(now,b);assert.deepEqual(after.result,before.result);assert(after.remaining>=before.remaining&&after.remaining<=1000000);
const originalBudget={before:before.remaining,after:after.remaining};
for(const t of [a,b]){t.targets[1].setAttribute('data-kind','K1');t.targets[2].removeAttribute('data-index');t.targets[3].setAttribute('data-name-63','x');t.targets[4].setAttribute('data-empty','')}
compareCandidates();before=styles(old,a);after=styles(now,b);assert.deepEqual(after.result,before.result);assert(after.remaining>=before.remaining);
const mutationBudget={before:before.remaining,after:after.remaining};
now.engine.withRuleIndexPass(()=>{
 now.engine.candidatesFor(b.targets[1]);now.engine.withoutRuleIndexPass(()=>{
   now.context.sheets[0]=parseStylesheet('[data-kind="K1"]{color:magenta}'+authored,null);now.engine.invalidateRuleIndex();
 });
 assert.equal(now.engine.computeStyle(b.targets[1],null).get('color'),'rgb(255, 0, 255)');
});
assert.equal(now.engine.ruleIndexPass,null);
function callbackMutation(usePrior:boolean){
 const rec=new CanvasRecorder(640,400);
 const render=new RenderEngine({canvas:rec.canvas,viewport:{width:640,height:400},dpr:1,pageScripting:{javascript:false,lua:false},scheduler:{now:()=>0,requestFrame:()=>0,cancelFrame:()=>{},setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{}}});
 if(usePrior)(render as any).styleEngine=new Before(render.styleEngine.ctx);
 const actual=tree();render.document=actual.doc;actual.doc._engine=render;
 // Existing authored compound attributes have specificity two; use the same
 // specificity and a later declaration, not an accidentally losing rule.
 const sheet=parseStylesheet(authored+'[data-index="4"][data-kind="k0"]{color:red}',null);render.styleSheets.push(sheet);
 render.computeAllStyles();render.invalidate('style');let callbacks=0;
 render.computeAllStyles((_v,n)=>{if(n===16){assert(render.replaceStyleSheetRules(sheet,authored+'[data-index="4"][data-kind="k0"]{color:blue}'));actual.targets[21].setAttribute('data-kind','k0');callbacks++}});
 const color=(actual.targets[21]._computedStyle as any).get('color');
 assert.equal(callbacks,1);assert.equal(color,'rgb(0, 0, 255)');
 return {callbacks,color};
}
assert.deepEqual(callbackMutation(false),callbackMutation(true));
console.log('GENERIC_DATA_ATTRIBUTE_PARITY',JSON.stringify({checks,originalBudget,mutationBudget,orderDuplicates:true,namespaceCaseEscapes:true,boundedFallback:true,liveAttributeMutation:true,reentrantCSSOM:true}));
