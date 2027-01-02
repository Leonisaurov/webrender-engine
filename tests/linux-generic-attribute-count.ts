import assert from 'node:assert/strict';
import { StyleEngine } from '../src/engine/css/cascade';
import { parseStylesheet } from '../src/engine/css/parser';
import { Document } from '../src/engine/dom/nodes';
import { matchesSimple, matchForStyle } from '../src/engine/css/matcher';

function selectedAttribute(entry:any){
 const selector=entry.rule.selectors[entry.sel],last=selector.compounds[selector.compounds.length-1];
 return last?.simples.find((s:any)=>s.kind==='attr' && (s.namespacePrefix===undefined||s.namespacePrefix===null||s.namespacePrefix==='') &&
   /^(?:data-[a-z0-9_-]+)$/.test(s.name) && s.op==='=' && typeof s.value==='string' && s.value.length<=128 &&
   (s.flag===undefined||s.flag===null||s.flag==='s'))??null;
}
function make(nodes:number,rules:number){
 const doc=new Document(),html=doc.createElement('html'),body=doc.createElement('body'),main=doc.createElement('main');
 doc.appendChild(html);html.appendChild(body);body.appendChild(main);doc.documentElement=html;doc.body=body;
 const targets=[html,body,main];
 for(let group=0;group<Math.ceil(nodes/12);group++){
  const section=doc.createElement('section');section.setAttribute('class','group');section.setAttribute('data-group',String(group));main.appendChild(section);targets.push(section);
  for(let index=group*12;index<Math.min(nodes,(group+1)*12);index++){
   const el=doc.createElement('div');el.setAttribute('class','cell u'+(index%rules));el.setAttribute('data-kind','k'+(index%17));el.setAttribute('data-index',String(index%53));section.appendChild(el);targets.push(el);
  }
 }
 const css=[];
 for(let i=0;i<rules;i++){
  const selector=`.group > [data-index="${i%53}"][data-kind="k${i%17}"], :where(main) [data-kind="k${i%17}"]:not([data-impossible]), .group > [data-index="${(i+1)%53}"]`;
  const decl=`background-color:rgb(${i%255},${(i*7)%255},${(i*3)%255});padding-left:${i%3}px;border-left:${i%2}px solid #345;outline-color:#abc;letter-spacing:${i%4}px;--local${i%23}:${i%7}px;color:#345`;
  let text=selector+'{'+decl+'}';if(i%3!==0)text=`@container (min-width:${320+i%17}px) and (max-width:${900+i%19}px){`+text+'}';css.push(text);
 }
 const context={viewport:{width:640,height:400},rootFontSize:16,sheets:[parseStylesheet(css.join(''),null)],uaSheet:parseStylesheet('',null),mediaActive:()=>true,containerActive:()=>false};
 return {doc,targets,engine:new StyleEngine(context)};
}
const rows=[];
for(const [name,nodes,rules] of [['balanced',48,70],['medium',96,180],['heavy',240,1100],['limit',360,2100]] as const){
 const {doc,targets,engine}=make(nodes,rules);
 const result=engine.withRuleIndexPass(()=>{
  const generic=(engine as any).ruleIndex().get('*')??[];const genericSet=new Set(generic);
  let all=0,genericEntries=0,eligible=0,rejected=0,retained=0,nonGeneric=0,fullMatcherChecks=0,containerRejected=0;
  const selected=new Map<any,any>(generic.map((entry:any)=>[entry,selectedAttribute(entry)]));
  for(const el of targets){
   for(const entry of (engine as any).candidatesFor(el)){
    all++;
    if(!genericSet.has(entry)){nonGeneric++;continue;}
    genericEntries++;const attr=selected.get(entry);
    if(!attr){retained++;continue;}
    eligible++;const exact=el.getAttributeNS(null,attr.name)===attr.value;
    assert.equal(matchesSimple(el,attr,doc.documentElement!,entry.rule.namespaces),exact);
    if(exact){retained++;continue;}
    rejected++;if(entry.rule.container)containerRejected++;
    if(rejected<=100||rejected%10000===0){
     assert.equal(matchForStyle(el,entry.rule.selectors[entry.sel],doc.documentElement!,false,entry.rule.namespaces),false);
     fullMatcherChecks++;
    }
   }
  }
  return {nodes:targets.length,indexedGeneric:generic.length,all,genericEntries,eligible,rejected,retained,nonGeneric,containerRejected,fullMatcherChecks};
 });
 assert(result.rejected>0&&result.rejected+result.retained===result.genericEntries&&result.genericEntries+result.nonGeneric===result.all);
 rows.push({name,...result});console.log('GENERIC_ATTRIBUTE_BASELINE_COUNT',JSON.stringify({name,...result}));
}
console.log('PASS baseline rightmost data equality proof',JSON.stringify(rows));
