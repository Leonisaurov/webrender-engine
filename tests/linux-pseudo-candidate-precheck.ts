import assert from 'node:assert/strict';
import { StyleEngine } from '../src/engine/css/cascade';
import { StyleEngine as Before } from '../src/engine/css/cascade-legacy';
import { parseStylesheet } from '../src/engine/css/parser';
import { createSelectorMatchBudget } from '../src/engine/css/matcher';
import { Document } from '../src/engine/dom/nodes';
import { RenderEngine } from '../src/engine/engine';
import { CanvasRecorder } from '../android/engine/canvas-recorder';
const kinds=['before','after','first-letter','marker','placeholder','selection','backdrop'] as const;
function tree(){
 const doc=new Document(),html=doc.createElement('html'),body=doc.createElement('body');
 doc.appendChild(html);html.appendChild(body);doc.documentElement=html;doc.body=body;
 const elements=[];
 for(let i=0;i<24;i++){
   const tag=['div','input','li','p','dialog','rect'][i%6],el=doc.createElement(tag,tag==='rect'?'svg':'html');
   el.setAttribute('id',i===0?'special':'id'+i);el.setAttribute('class',i%2?'row selected':'row');el.setAttribute('data-k',String(i%5));body.appendChild(el);elements.push(el);
 }
 return {doc,elements};
}
function make(E:any,css:string){
 const context={viewport:{width:640,height:400},rootFontSize:16,sheets:[parseStylesheet(css,null)],uaSheet:parseStylesheet('',null),mediaActive:()=>true,containerActive:()=>false,selectorMatchBudget:createSelectorMatchBudget(1000000)};
 const engine=new E(context);let arrays=0,entries=0;const original=engine.candidatesFor.bind(engine);
 engine.candidatesFor=(...args:any[])=>{const out=original(...args);arrays++;entries+=out.length;return out};
 return {engine,context,counts:()=>({arrays,entries,budget:context.selectorMatchBudget.remaining})};
}
const generic=Array.from({length:300},(_,i)=>`[data-k="${i%5}"][data-x="${i}"]{color:red}`).join('');
const mixed=generic+` .selected::after{content:"a"} input::placeholder{color:blue} li::marker{color:green} p::first-letter{color:red} .selected::selection{color:orange} dialog::backdrop{background:red} #special::before{content:"b"} @scope (.row){:scope::before{content:"s"}} @starting-style {.row::before{content:"start"}}`;
let checks=0;const results=[];
for(const css of [generic,mixed]){
 const old=make(Before,css),candidate=make(StyleEngine,css),a=tree(),b=tree();
 const inspect=(e:any,t:any)=>e.withRuleIndexPass(()=>t.elements.flatMap((el:any)=>kinds.map(k=>e.hasPseudoRules(el,k))));
 const oldResult=inspect(old.engine,a),newResult=inspect(candidate.engine,b);assert.deepEqual(newResult,oldResult);checks+=oldResult.length;
 assert.equal(candidate.counts().budget,old.counts().budget);
 assert(candidate.counts().entries<old.counts().entries);
 if(css===generic){assert.equal(candidate.counts().arrays,0);assert(!newResult.some(Boolean))}
 results.push({kind:css===generic?'absent':'mixed',before:old.counts(),after:candidate.counts()});
}
const pass=make(StyleEngine,generic),t=tree(),el=t.elements[0];
pass.engine.withRuleIndexPass(()=>{
 assert.equal(pass.engine.hasPseudoRules(el,'before'),false);
 pass.engine.withoutRuleIndexPass(()=>{
   pass.context.sheets[0]=parseStylesheet('.row::before{content:"x"}',null);pass.engine.invalidateRuleIndex();
 });
 assert.equal(pass.engine.hasPseudoRules(el,'before'),true);
 pass.engine.withRuleIndexPass(()=>{
   pass.context.sheets[0]=parseStylesheet('.row::after{content:"y"}',null);pass.engine.invalidateRuleIndex();
   assert.equal(pass.engine.hasPseudoRules(el,'after'),true);
 });
 assert.equal(pass.engine.hasPseudoRules(el,'before'),false);
 assert.equal(pass.engine.hasPseudoRules(el,'after'),true);
});
pass.context.sheets[0].disabled=true;
assert.equal(pass.engine.withRuleIndexPass(()=>pass.engine.hasPseudoRules(el,'after')),false);
pass.context.sheets[0].disabled=false;
assert.equal(pass.engine.withRuleIndexPass(()=>pass.engine.hasPseudoRules(el,'after')),true);
assert.equal(pass.engine.ruleIndexPass,null);
const recorder=new CanvasRecorder(640,400);
const engine=new RenderEngine({canvas:recorder.canvas,viewport:{width:640,height:400},dpr:1,pageScripting:{javascript:false,lua:false},scheduler:{now:()=>0,requestFrame:()=>0,cancelFrame:()=>{},setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{}}});
const actual=tree();engine.document=actual.doc;actual.doc._engine=engine;
const sheet=parseStylesheet('.row{color:red}',null);engine.styleSheets.push(sheet);
engine.computeAllStyles();assert.equal((actual.elements[23] as any)._pseudoBefore,undefined);
engine.invalidate('style');let mutations=0;
engine.computeAllStyles((_visited,computed)=>{if(computed===16){assert(engine.replaceStyleSheetRules(sheet,'.row::before{content:"fresh"}'));mutations++}});
assert.equal(mutations,1);assert.equal((actual.elements[23] as any)._pseudoBefore?.textContent,'fresh');
assert(engine.replaceStyleSheetRules(sheet,'.row{color:green}'));engine.computeAllStyles();assert.equal((actual.elements[23] as any)._pseudoBefore,undefined);
assert.equal((engine.styleEngine as any).ruleIndexPass,null);
console.log('PSEUDO_CANDIDATE_PRECHECK_PARITY',JSON.stringify({checks,results,callbackMutation:true,nested:true,disabled:true,realPseudoMutation:true}));
