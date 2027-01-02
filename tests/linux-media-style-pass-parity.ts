import assert from 'node:assert/strict';
import { RenderEngine } from '../src/engine/engine';
import { RenderEngine as LegacyRenderEngine } from '../src/engine/engine-baseline-ci';
import { parseStylesheet, parseMediaCondition } from '../src/engine/css/parser';
import { CanvasRecorder } from '../android/engine/canvas-recorder';
import { Document } from '../src/engine/dom/nodes';

function css(groups=24,rules=20){
 const features=['(width >= 400px) and (resolution >= 1dppx)','(width < 400px) or (prefers-color-scheme: dark)','(any-pointer: coarse) and (hover: none)','not (prefers-reduced-motion: reduce)','(400px <= width < 1000px)','(orientation: portrait) or (display-mode: standalone)','(min-resolution: 2dppx)','(pointer: fine) and (color: 8)'];
 return '.item{display:block;width:100px;height:12px;color:blue}'+Array.from({length:groups},(_,i)=>'@media '+features[i%features.length]+'{'+Array.from({length:rules},(_,j)=>'.item[data-i="'+((i+j)%23)+'"]{padding-left:'+(j%6)+'px;color:rgb('+i+','+j+',34)}').join('')+'}').join('')+
 '@media (prefers-color-scheme: dark){.item{background-color:#222}} @media (width < 400px){.item{width:60px}} @media (any-pointer: coarse){.item::before{content:"c";color:#eee}}';
}
function make(Engine:any,count=96,groups=20,rules=12){
 const rec=new CanvasRecorder(640,400), engine=new Engine({canvas:rec.canvas,viewport:{width:640,height:400},dpr:1,pageScripting:{javascript:false,lua:false},mediaFeatures:{colorScheme:'light',anyPointer:['fine'],pointer:'fine',hover:'hover'},scheduler:{now:()=>0,requestFrame:()=>0,cancelFrame:()=>{},setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{}}});
 const doc=new Document(),html=doc.createElement('html'),body=doc.createElement('body');
 doc.appendChild(html);html.appendChild(body);doc.documentElement=html;doc.body=body;
 const nodes=[];
 for(let i=0;i<count;i++){const n=doc.createElement('div');n.setAttribute('class','item');n.setAttribute('data-i',String(i%23));body.appendChild(n);nodes.push(n);}
 engine.document=doc;doc._engine=engine;
 engine.styleSheets.push(parseStylesheet(css(groups,rules),null));
 let calls=0,evaluations=0,evalMs=0;
 const style=engine.styleEngine;
 const original=style.ctx.mediaActive;
 style.ctx.mediaActive=function(c:any){calls++;if(Engine===LegacyRenderEngine){const t=performance.now(),r=original(c);evalMs+=performance.now()-t;evaluations++;return r}return original(c)};
 if(Engine===RenderEngine){const old=engine.evaluateStyleMediaUncached;engine.evaluateStyleMediaUncached=function(c:any,v:any){const t=performance.now(),r=old.call(this,c,v);evalMs+=performance.now()-t;evaluations++;return r}}
 function snap(){return nodes.map((n:any)=>({values:[...n._computedStyle.longhands].sort(),custom:[...n._computedStyle.customProps],rules:(n._usedRules??[]).map((x:any)=>x.rule.selectorText)}))}
 function stats(){return {calls,evaluations,evalMs}}
 return {engine,nodes,snap,stats};
}
const old=make(LegacyRenderEngine),now=make(RenderEngine);
for(const x of [old,now])x.engine.computeAllStyles();
assert.deepEqual(now.snap(),old.snap());
const beforeOld=old.stats(),beforeNew=now.stats();
assert.equal(beforeNew.calls,beforeOld.calls);assert.ok(beforeOld.evaluations>=10000);
assert.ok(beforeNew.evaluations<beforeOld.evaluations/20,JSON.stringify([beforeOld,beforeNew]));
for(const x of [old,now]){
 x.engine.setMediaFeatures({colorScheme:'dark',anyPointer:['coarse'],pointer:'coarse',hover:'none'});
 x.engine.viewport.width=320;x.engine.dpr=2;x.engine.invalidate('style');x.engine.computeAllStyles();
}
assert.deepEqual(now.snap(),old.snap());
for(const x of [old,now]){
 x.engine.invalidate('style');let fired=0;
 x.engine.computeAllStyles((_visited:number,computed:number)=>{
  if(computed===16&&!fired++){x.engine.setMediaFeatures({colorScheme:'light',pointer:'fine',anyPointer:['fine'],hover:'hover'});x.engine.viewport.width=640;x.engine.dpr=1;}
 });
 assert.equal(fired,1);
}
assert.deepEqual(now.snap(),old.snap());
assert.equal(now.engine.styleMediaPass,null);
now.engine.invalidate('style');
assert.throws(()=>now.engine.computeAllStyles((_visited:number,computed:number)=>{
 if(computed===16){now.engine.setMediaFeatures({colorScheme:'dark'});now.engine.computeAllStyles();throw Error('nested');}
}),/nested/);
assert.equal(now.engine.styleMediaPass,null);
const condition=parseMediaCondition('(prefers-color-scheme: dark)');
assert.equal(now.engine.styleEngine.ctx.mediaActive(condition),true);
now.engine.setMediaFeatures({colorScheme:'light'});
assert.equal(now.engine.styleEngine.ctx.mediaActive(condition),false);
console.log('MEDIA_STYLE_PASS_PARITY',JSON.stringify({beforeOld,beforeNew,themeViewportDpr:true,callbackMutation:true,nestedException:true,publicQueriesFresh:true}));
