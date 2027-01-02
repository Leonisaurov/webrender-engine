import assert from 'node:assert/strict';
import { RenderEngine as Before } from '../src/engine/engine-baseline-ci';
import { RenderEngine as After } from '../src/engine/engine-candidate-ci';
function style(type:string, name:string, writing:string, token='yes'){
 return {containerType:type,fontSizePx:16,rootFontSizeRef:16,get:(k:string)=>k==='container-name'?name:k==='writing-mode'?writing:k==='direction'?'ltr':k.startsWith('overflow')?'auto':'',customPropertyValue:(k:string)=>k==='--token'?token:undefined};
}
function chain(){
 let parent:any=null;const nodes:any[]=[];
 for(let i=0;i<18;i++){
  const uid=i+1;const n:any={uid,parentElement:parent,_computedStyle:style(i===0?'size':i===4?'inline-size':i===8?'scroll-state':i===12?'inline-size':'normal',i===0?'outer':i===4?'near':i===8?'scroll':i===12?'near':'other',i%2?'vertical-rl':'horizontal-tb'),_primaryBox:{contentW:220+i,contentH:140+i,scroll:{contentW:400,contentH:300,x:5,y:3}}};
  if(i===15)n._computedStyle=undefined;
  if(i===11)n._primaryBox=undefined;
  nodes.push(n);parent=n;
 }
 return {nodes,target:{parentElement:parent}};
}
const queries=['(width > 100px)','(height >= 150px)','(inline-size > 100px)','(block-size < 300px)','(orientation: landscape)','(aspect-ratio > 1)','(200px <= width < 300px)','style(--token: yes)','STYLE  (--token: width)','style(--token: "height (a)")','style(--token: nested(width(4)))','style(--token: yes) and (width > 100px)','(style(--token: no) or (inline-size > 80px))','not (style(--token: no))','scroll-state(scrollable: y)','scroll-state(scrolled: none)','(width > 100px) and scroll-state(scrollable: y)','(inline-size > 1em) or (block-size > 2vw)','((width > 0px) and (height > 0px))','style ( --token: yes','(invalid)','', 'STYLE\\(foo)','style(--token: \'width)\')'];
const ids=[null,'near','outer','scroll','missing','other'];
const counters=(globalThis as any).__cq={old:{strip:0,axes:0},new:{strip:0,axes:0}};
const make=(E:any)=>{const x=Object.create(E.prototype);x.viewport={width:640,height:400};x.containerResultCache=new WeakMap();return x};
const before=make(Before),after=make(After);const a=chain(),b=chain();let checks=0;
const conditions=ids.flatMap(name=>queries.map(query=>({kind:'query',name,query})));
function run(){
 for(const c of conditions){
  const {name,query}=c;
  const old=before.findContainerForQuery(c,a.target)?.uid??null;
  const now=after.findContainerForQuery(c,b.target)?.uid??null;
  assert.equal(now,old,JSON.stringify({query,name}));
  assert.equal(after.evaluateContainerCondition(c,b.target),before.evaluateContainerCondition(c,a.target),JSON.stringify({query,name,evaluate:true}));checks+=2;
 }
}
run();
for(const c of [a,b]){
 c.nodes[12]._computedStyle=style('size','outer','vertical-rl','no');
 c.nodes[4]._computedStyle=style('inline-size','near','vertical-rl','no');
 c.nodes[12]._primaryBox.contentH=500;
 c.nodes[8]._primaryBox.scroll.y=0;
 c.nodes[8]._computedStyle=style('scroll-state','scroll','sideways-lr','no');
 c.nodes[17].parentElement=c.nodes[12];
}
before.viewport.width=320; after.viewport.width=320;run();
for(const c of [a,b]){c.nodes[17].parentElement=null;}run();
assert.ok(counters.old.strip>counters.new.strip*3,JSON.stringify(counters));
assert.ok(counters.old.axes>counters.new.axes*2,JSON.stringify(counters));
console.log('CONTAINER_LOOKUP_PARITY',JSON.stringify({checks,counters,mutation:true,viewport:true,reparent:true,styleSizeScroll:true,namedNearest:true,verticalWriting:true}));
