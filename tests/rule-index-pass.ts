import assert from 'node:assert/strict';
import { StyleEngine } from '../src/engine/css/cascade';
import { StyleEngine as LegacyStyleEngine } from '../src/engine/css/cascade-legacy';
import { parseStylesheet } from '../src/engine/css/parser';
import { createSelectorMatchBudget } from '../src/engine/css/matcher';
import { Document } from '../src/engine/dom/nodes';
import { RenderEngine } from '../src/engine/engine';
import { CanvasRecorder } from '../android/engine/canvas-recorder';

function document(count=24) {
  const doc=new Document(),html=doc.createElement('html'),body=doc.createElement('body');
  doc.appendChild(html);html.appendChild(body);doc.documentElement=html;doc.body=body;
  const targets=[];
  for(let i=0;i<count;i++){const el=doc.createElement(i%5===0?'rect':'div',i%5===0?'svg':'html');el.setAttribute('class','target row');el.setAttribute('id','target'+i);body.appendChild(el);targets.push(el)}
  return {doc,html,body,targets};
}
const first='@namespace v url("http://www.w3.org/2000/svg"); @layer first, second; @layer first { .row {color:red} } @layer second { .target {color:blue} } v|rect { background-color:green; } .row + .row {width:31px} .row::before {content:"x";color:purple} @property --metric {syntax:"<length>";inherits:false;initial-value:2px;}';
const second='@layer first { .target {color:green} } .row:nth-child(2n) {margin-left:4px} .target {padding-left:var(--metric)}';
function context(sources=[first,second]){
 return {viewport:{width:640,height:400},rootFontSize:16,sheets:sources.map(s=>parseStylesheet(s,null)),uaSheet:parseStylesheet('',null),mediaActive:()=>true,containerActive:()=>false,selectorMatchBudget:createSelectorMatchBudget(1000000)};
}
function read(eng,tree){
 const out=[];
 const unit=(el,parent)=>{el._usedRules=[];const cs=eng.computeStyle(el,parent);out.push({longhands:[...cs.longhands].sort(),custom:[...cs.customProps].sort(),rules:(el._usedRules??[]).map(x=>x.rule.selectorText),before:eng.hasPseudoRules(el,'before'),after:eng.hasPseudoRules(el,'after')});return cs};
 const root=unit(tree.html,null),body=unit(tree.body,root);
 for(const child of tree.targets)unit(child,body);
 return {out,budget:eng.ctx.selectorMatchBudget.remaining};
}
let candidate=new StyleEngine(context()),prior=new LegacyStyleEngine(context());
const tree=document(),tree2=document();
let result=candidate.withRuleIndexPass(()=>read(candidate,tree));
assert.deepEqual(result,read(prior,tree2),'style values, candidate order, pseudos and exact work budget preserved');
assert.equal((candidate as any).ruleIndexPass,null);
const id=(eng)=>eng.computeStyle(tree.targets[1],null).get('color');
const original=id(candidate);
const changed=' .target { color: rgb(9,99,199); } ';
candidate.withRuleIndexPass(()=>{
 const before=id(candidate);
 const firstIndex=(candidate as any).ruleIndex();
 assert.equal((candidate as any).ruleIndex(),firstIndex);
 candidate.withoutRuleIndexPass(()=>{
  candidate.ctx.sheets.length=0;candidate.ctx.sheets.push(parseStylesheet(changed,null));
  candidate.invalidateRuleIndex();
  assert.notEqual(id(candidate),before);
 });
 assert.notEqual(id(candidate),before);
 assert.notEqual((candidate as any).ruleIndex(),firstIndex);
});
const fresh=new StyleEngine(context([changed]));
assert.equal(id(candidate),id(fresh),'sheet replacement inside suspended callback reindexes');
assert.notEqual(id(candidate),original);
assert.throws(()=>candidate.withRuleIndexPass(()=>{id(candidate);throw Error('sentinel pass')}),/sentinel pass/);
assert.equal((candidate as any).ruleIndexPass,null);
candidate.ctx.sheets[0].disabled=true;
assert.notEqual(id(candidate),id(fresh),'disabled sheet must be observed at next pass');
candidate.ctx.sheets[0].disabled=false;
assert.equal(id(candidate),id(fresh));
candidate.withRuleIndexPass(()=>{
 id(candidate);
 assert(candidate.registerCustomProperty({type:'property',name:'--registered',syntax:'<length>',inherits:false,initialValue:'7px',media:null}));
 assert.equal(candidate.computeStyle(tree.targets[1],null).customProps.get('--registered'),'7px');
});
// Real RenderEngine CSSOM sheet replacement inside a batching callback must
// be visible to later siblings. No page scripts or network involved.
const recorder=new CanvasRecorder(640,400);
const engine=new RenderEngine({canvas:recorder.canvas,viewport:{width:640,height:400},dpr:1,pageScripting:{javascript:false,lua:false},scheduler:{now:()=>0,requestFrame:()=>0,cancelFrame:()=>{},setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{}}});
const actual=document(48);engine.document=actual.doc;actual.doc._engine=engine;
const sheet=parseStylesheet('.target {color:red}',null);engine.styleSheets.push(sheet);
engine.computeAllStyles();
const oldColor=(actual.targets[47]._computedStyle as any).get('color');
engine.invalidate('style');
let mutations=0;
engine.computeAllStyles((_visited,computed)=>{
 if(computed===16){assert(engine.replaceStyleSheetRules(sheet,'.target {color:blue}'));mutations++}
});
assert.equal(mutations,1);
assert.notEqual((actual.targets[47]._computedStyle as any).get('color'),oldColor,'later nodes see same-selector replacement inside callback');
assert.equal((engine.styleEngine as any).ruleIndexPass,null);
engine.invalidate('style');
assert.throws(()=>engine.computeAllStyles((_visited,computed)=>{if(computed===16)throw Error('batch interrupted')}),/batch interrupted/);
assert.equal((engine.styleEngine as any).ruleIndexPass,null,'exception cannot retain a style snapshot');
assert(engine.replaceStyleSheetRules(sheet,'.target {color:green}'));engine.computeAllStyles();
const green=(actual.targets[47]._computedStyle as any).get('color');assert.notEqual(green,oldColor);
assert(engine.setStyleSheetDisabled(sheet,true));engine.computeAllStyles();assert.notEqual((actual.targets[47]._computedStyle as any).get('color'),green);
assert(engine.setStyleSheetDisabled(sheet,false));engine.computeAllStyles();assert.equal((actual.targets[47]._computedStyle as any).get('color'),green);
assert(engine.setStyleSheetMedia(sheet,'(min-width: 1000px)'));engine.computeAllStyles();assert.notEqual((actual.targets[47]._computedStyle as any).get('color'),green);
assert(engine.setStyleSheetMedia(sheet,'all'));engine.computeAllStyles();assert.equal((actual.targets[47]._computedStyle as any).get('color'),green);
// Ordering/namespace/property rule changes between passes must obtain the
// same result as a fresh index; no persistent pass snapshot survives.
const ordered=new StyleEngine(context(['.target{color:red}','.target{color:blue}']));
const orderOld=ordered.withRuleIndexPass(()=>id(ordered));
ordered.ctx.sheets.reverse();ordered.invalidateRuleIndex();
assert.notEqual(ordered.withRuleIndexPass(()=>id(ordered)),orderOld);
const orderedFresh=new StyleEngine(context(['.target{color:blue}','.target{color:red}']));
assert.equal(ordered.withRuleIndexPass(()=>id(ordered)),id(orderedFresh));
const namespaced=new StyleEngine(context(['@namespace v url("http://www.w3.org/2000/svg"); v|rect{color:red}']));
const nsOld=namespaced.withRuleIndexPass(()=>namespaced.computeStyle(tree.targets[0],null).get('color'));
namespaced.ctx.sheets[0]=parseStylesheet('@namespace v url("http://www.w3.org/1999/xhtml"); v|rect{color:red}',null);
namespaced.invalidateRuleIndex();
const nsFresh=new StyleEngine(context(['@namespace v url("http://www.w3.org/1999/xhtml"); v|rect{color:red}']));
assert.notEqual(namespaced.withRuleIndexPass(()=>namespaced.computeStyle(tree.targets[0],null).get('color')),nsOld);
assert.equal(namespaced.computeStyle(tree.targets[0],null).get('color'),nsFresh.computeStyle(tree.targets[0],null).get('color'));
console.log('RULE_INDEX_PASS_PARITY_OK',JSON.stringify({elements:result.out.length,remainingBudget:result.budget,callbackMutation:mutations,exceptionCleanup:true}));
