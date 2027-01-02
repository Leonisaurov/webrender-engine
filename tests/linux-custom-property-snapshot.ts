import assert from 'node:assert/strict';
import { StyleEngine, ComputedStyle } from '../src/engine/css/cascade';
import { StyleEngine as LegacyStyleEngine } from '../src/engine/css/cascade-baseline-ci';
import { parseStylesheet } from '../src/engine/css/parser';
import { createSelectorMatchBudget } from '../src/engine/css/matcher';
import { Document, Element } from '../src/engine/dom/nodes';
import { RenderEngine } from '../src/engine/engine';
import { CanvasRecorder } from '../android/engine/canvas-recorder';

function tree() {
 const doc=new Document(),html=doc.createElement('html'),body=doc.createElement('body');
 doc.appendChild(html);html.appendChild(body);doc.documentElement=html;doc.body=body;
 const a=doc.createElement('div'),b=doc.createElement('div'),leaf=doc.createElement('span'),c=doc.createElement('div');
 a.setAttribute('class','branch'); b.setAttribute('class','sibling');leaf.setAttribute('class','leaf');c.setAttribute('class','reset');
 body.appendChild(a);body.appendChild(b);body.appendChild(c);a.appendChild(leaf);
 return {doc,html,body,a,b,leaf,c};
}
const styles=[
 ':root{--x:10px;--y:var(--x);--color:red;--cycle-a:var(--cycle-b);--cycle-b:var(--cycle-a);--fallback:var(--missing,3px);--env:env(safe-area-inset-top,5px)} div{padding-left:var(--y);color:var(--color)} .branch{--x:20px;--custom:var(--y)} .leaf{margin-left:var(--custom,4px)} .reset{--x:initial;--color:unset} .sibling::before{content:"test";color:var(--color)}',
 ':root{--x:7px;--y:var(--x);--p:9px} .branch{--x:inherit;--y:unset;--p:initial} .leaf{width:var(--x);height:var(--y)} .sibling{--p:var(--missing,21px)}',
 '@property --registered {syntax:"<length>";inherits:false;initial-value:2px;} @property --inherited {syntax:"<length>";inherits:true;initial-value:3px;} :root{--registered:7px;--inherited:9px;--ordinary:red} .branch{--registered:inherit;--inherited:initial} .leaf{width:var(--registered);height:var(--inherited);color:var(--ordinary)}',
 '@layer a,b; @layer a {:root{--x:2px}} @layer b {:root{--x:revert-layer}} .branch{--x:revert} .leaf{margin-left:var(--x,1px)} @starting-style{.sibling{--x:5px;padding-left:var(--x)}}',
];
function context(css:string){
 return {viewport:{width:640,height:400},rootFontSize:16,sheets:[parseStylesheet(css,null)],uaSheet:parseStylesheet('',null),mediaActive:()=>true,containerActive:()=>false,selectorMatchBudget:createSelectorMatchBudget(1000000),environmentValue:(name:string)=>name==='safe-area-inset-top'?'11px':null};
}
function compute(Engine:any,css:string){
 const t=tree(), engine=new Engine(context(css));
 const r=engine.withRuleIndexPass(()=>{
  const h=engine.computeStyle(t.html,null),body=engine.computeStyle(t.body,h),a=engine.computeStyle(t.a,body),b=engine.computeStyle(t.b,body),leaf=engine.computeStyle(t.leaf,a),c=engine.computeStyle(t.c,body);
  const pseudo=engine.computePseudoStyle(t.b,b,'before');
  return {h,body,a,b,leaf,c,pseudo};
 });
 const vals=Object.entries(r).map(([k,s]:[string,any])=>[k,s?{longhands:[...s.longhands].sort(),custom:[...s.customProps],starting:[...s._startingValues]}:null]);
 return {t,engine,r,vals,budget:engine.ctx.selectorMatchBudget.remaining};
}
for(const css of styles){
 const old=compute(LegacyStyleEngine,css),now=compute(StyleEngine,css);
 assert.deepEqual(now.vals,old.vals,css);assert.equal(now.budget,old.budget);
}
// Public Map mutations remain independent, including a previously exposed
// parent, child iterators and a map assigned through the public property.
const t=tree(),eng=new StyleEngine(context(':root{--x:1px;--y:var(--x)} div{width:var(--x)}'));
const h=eng.computeStyle(t.html,null),body=eng.computeStyle(t.body,h),a=eng.computeStyle(t.a,body),b=eng.computeStyle(t.b,body);
assert.equal(a.customPropertyValue('--x'),'1px');
assert.equal(b.customPropertyValue('--y'),'1px');
const pm=h.customProps;
assert(pm instanceof Map);pm.set('--x','22px');
assert.equal(h.customPropertyValue('--x'),'22px');
assert.equal(body.customPropertyValue('--x'),'1px');
assert.equal(b.customPropertyValue('--x'),'1px');
const am=a.customProps;assert.equal(a.customProps,am);am.set('--x','2px');
assert.equal(a.customPropertyValue('--x'),'2px');assert.equal(b.customPropertyValue('--x'),'1px');
const iter=am.entries();iter.next();am.set('--new','3px');assert([...iter].some(([k])=>k==='--new'));
const exposedChild=eng.computeStyle(t.leaf,a);assert.equal(exposedChild.customPropertyValue('--x'),'2px');
am.set('--x','4px');assert.equal(exposedChild.customPropertyValue('--x'),'2px');
const replacement=new Map([['--x','8px']]);b.customProps=replacement;assert.equal(b.customProps,replacement);
replacement.set('--x','9px');assert.equal(b.customPropertyValue('--x'),'9px');assert.equal(body.customPropertyValue('--x'),'1px');
const external=new Map([['--x','16px']]);const externalParent=new ComputedStyle(t.html,new Map(),external);
const externalChild=eng.computeStyle(t.a,externalParent);external.set('--x','17px');assert.equal(externalChild.customPropertyValue('--x'),'16px');
// Real engine invalidation and CSSOM changes when old children still have
// shared snapshots. Compare calculated values and public snapshots before/after.
const rec=new CanvasRecorder(640,400);
const engine=new RenderEngine({canvas:rec.canvas,viewport:{width:640,height:400},dpr:1,pageScripting:{javascript:false,lua:false},scheduler:{now:()=>0,requestFrame:()=>0,cancelFrame:()=>{},setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{}}});
const live=tree();engine.document=live.doc;live.doc._engine=engine;
const sheet=parseStylesheet(':root{--x:12px}div,span{width:var(--x)}',null);engine.styleSheets.push(sheet);engine.computeAllStyles();
const original=live.leaf._computedStyle as ComputedStyle;assert.equal(original.customPropertyValue('--x'),'12px');
assert(engine.replaceStyleSheetRules(sheet,':root{--x:31px}div,span{width:var(--x)}'));engine.computeAllStyles();
assert.equal(live.leaf._computedStyle.customPropertyValue('--x'),'31px');assert.equal(original.customPropertyValue('--x'),'12px');
live.a.setAttribute('style','--x:44px');engine.computeAllStyles();
assert.equal(live.leaf._computedStyle.customPropertyValue('--x'),'44px');assert.equal(live.b._computedStyle.customPropertyValue('--x'),'31px');
live.a.removeAttribute('style');engine.computeAllStyles();assert.equal(live.leaf._computedStyle.customPropertyValue('--x'),'31px');
assert(engine.styleEngine.registerCustomProperty({type:'property',name:'--x',syntax:'<length>',inherits:false,initialValue:'5px',media:null}));engine.invalidate('style');engine.computeAllStyles();
assert.equal(live.leaf._computedStyle.customPropertyValue('--x'),'5px');
console.log('CUSTOM_PROPERTY_SNAPSHOT_PARITY',JSON.stringify({cases:styles.length,mutationIsolation:true,iterators:true,cssomInvalidation:true,registration:true,selectorBudgetParity:true}));

// Web's InspectorCascadeTrace is a separately qualified feature not present in
// the native donor. It must still report exact winner/rollback/inherited
// statuses after the ordinary rendering path shares inherited snapshots.
function traced(Engine:any) {
 const t=tree();
 const contextValue=context(':root{--x:4px} .branch{--x:7px;--x:inherit;color:red;color:green} .branch span{--y:var(--x);padding-left:var(--y)}');
 const engine=new Engine(contextValue);
 const h=engine.computeStyle(t.html,null),body=engine.computeStyle(t.body,h),a=engine.computeStyle(t.a,body),leaf=engine.computeStyle(t.leaf,a);
 const before=[...a.customProps];
 const rule=t.a._usedRules.filter((r:any)=>r.rule?.declarations.some((d:any)=>d.prop==='--x'));
 const trace=engine.inspectCascade(t.a,body);
 const statuses=rule.flatMap((r:any)=>r.rule.declarations.map((decl:any)=>[decl.prop,decl.value,trace.status(decl,r.specificity)]));
 assert(statuses.some((d:any)=>d[0]==='--x'&&d[2]==='inherited'));
 assert(statuses.some((d:any)=>d[0]==='color'&&d[2]==='winning'));
 assert.deepEqual([...a.customProps],before);
 assert.equal(leaf.customProps.get('--y'),'4px');
 return statuses;
}
assert.deepEqual(traced(StyleEngine),traced(LegacyStyleEngine));
console.log('WEB_CUSTOM_PROPERTY_INSPECTOR_TRACE_PARITY');
