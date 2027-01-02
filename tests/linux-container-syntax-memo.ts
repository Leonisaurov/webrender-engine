import assert from 'node:assert/strict';
import { RenderEngine as Before } from '../src/engine/engine-baseline-ci';
import { RenderEngine as After } from '../src/engine/engine-candidate-ci';
import { CanvasRecorder } from '../android/engine/canvas-recorder';
import { Document } from '../src/engine/dom/nodes';
import { parseStylesheet } from '../src/engine/css/parser';
// CanvasRecorder's Bun test host lacks the browser global read by full paint.
(globalThis as any).window ??= {devicePixelRatio:1,addEventListener(){},removeEventListener(){}};
const css=`
html,body{margin:0}.outer{container-type:size;container-name:outer;width:240px;height:180px;--token:yes}
.scroller{container-type:scroll-state;container-name:scroll;overflow:auto;width:100px;height:70px}
.content{height:300px}.item{display:block;width:20px;height:10px;color:red}
@container outer (width > 200px){.item{width:40px}}
@container outer style(--token: yes){.item{color:green}}
@container outer (width > 200px) and style(--token: yes){.item{height:20px}}
@container outer (inline-size > 200px) and (block-size > 100px){.item{margin-left:7px}}
@container outer (orientation: landscape) and (aspect-ratio > 1){.item{padding-right:3px}}
@container scroll scroll-state(scrolled: y){.item{padding-left:5px}}
@container (width > 150px) and scroll-state(scrolled: y){.item{background-color:blue}}
`;
function make(E:any){
 const recorder=new CanvasRecorder(640,400);
 const engine=new E({canvas:recorder.canvas,viewport:{width:640,height:400},dpr:1,pageScripting:{javascript:false,lua:false},scheduler:{now:()=>0,requestFrame:()=>0,cancelFrame:()=>{},setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{}}});
 const doc=new Document(),html=doc.createElement('html'),body=doc.createElement('body');doc.appendChild(html);html.appendChild(body);doc.documentElement=html;doc.body=body;
 const outer=doc.createElement('main');outer.setAttribute('class','outer');body.appendChild(outer);
 const scroller=doc.createElement('section');scroller.setAttribute('class','scroller');outer.appendChild(scroller);
 const content=doc.createElement('div');content.setAttribute('class','content');scroller.appendChild(content);
 const items=[];
 for(let i=0;i<48;i++){const el=doc.createElement('div');el.setAttribute('class','item');el.setAttribute('data-n',String(i));content.appendChild(el);items.push(el)}
 engine.document=doc;doc._engine=engine;const sheet=parseStylesheet(css,null);engine.styleSheets.push(sheet);
 return {engine,outer,scroller,items,sheet};
}
const before=make(Before),after=make(After),rows=[];
function inspect(x:any){
 const se=x.engine.styleEngine,original=se.sheetId.bind(se);let fingerprints=0;
 se.sheetId=(...args:any[])=>{fingerprints++;return original(...args)};
 try{
  const raw=x.engine.containerQuerySignature();
  // DOM uids are process-global and the two actual test documents were
  // created sequentially. Compare the same container identity by exact
  // document-tree ordinal rather than unrelated numeric allocation IDs.
  const ordinals=new Map<number,number>();let ordinal=1;
  const walk=(node:any)=>{ordinals.set(node.uid,ordinal++);for(const child of node.children)walk(child)};
  walk(x.engine.document.documentElement);
  const signature=raw?raw.split(',').map((entry:string)=>{
   const [condition,uid,active]=entry.split(':');const number=Number(uid);
   assert(number===0||ordinals.has(number),entry);
   return condition+':'+(number===0?0:ordinals.get(number))+':'+active;
  }).join(','):'';
  return {signature,fingerprints};
 }finally{se.sheetId=original}
}
function compare(name:string){
 const a=inspect(before),b=inspect(after);assert.equal(b.signature,a.signature,name);
 assert.equal(b.fingerprints,a.fingerprints,JSON.stringify({name,a,b}));
 rows.push({name,before:a.fingerprints,after:b.fingerprints,signature:b.signature});
}
for(const x of [before,after])x.engine.computeAllStyles();
compare('before-first-layout');
for(const x of [before,after])x.engine.layoutDocument();
compare('after-layout');
function styleState(x:any){return x.items.map((e:any)=>({w:e._computedStyle?.get('width'),h:e._computedStyle?.get('height'),color:e._computedStyle?.get('color'),pad:e._computedStyle?.get('padding-left'),right:e._computedStyle?.get('padding-right'),margin:e._computedStyle?.get('margin-left'),rect:e._primaryBox?[e._primaryBox.x,e._primaryBox.y,e._primaryBox.width,e._primaryBox.height]:null}))}
assert.deepEqual(styleState(after),styleState(before));
for(const x of [before,after]){x.outer.setAttribute('style','width:80px;--token:no');x.engine.invalidate('style');x.engine.flushLayout();}
compare('width-token-mutation');assert.deepEqual(styleState(after),styleState(before));
for(const x of [before,after]){const b=(x.scroller as any)._primaryBox;if(b?.scroll)b.scroll.y=30;x.engine.invalidate('style');x.engine.flushLayout();}
compare('scroll-state-mutation');assert.deepEqual(styleState(after),styleState(before));
for(const x of [before,after]){
 assert(x.engine.replaceStyleSheetRules(x.sheet,css.replaceAll('width > 200px','width > 60px')));
 x.engine.invalidate('style');x.engine.flushLayout();
}
compare('CSSOM-condition-replacement');assert.deepEqual(styleState(after),styleState(before));

for(const x of [before,after]){x.outer.setAttribute('style','width:240px;height:180px;writing-mode:vertical-rl;--token:yes');x.engine.invalidate('style');x.engine.flushLayout();}
compare('vertical-logical-axis-mutation');assert.deepEqual(styleState(after),styleState(before));
for(const x of [before,after]){x.engine.viewport.width=420;x.engine.viewport.height=260;x.engine.invalidate('style');x.engine.flushLayout();}
compare('viewport-mutation');assert.deepEqual(styleState(after),styleState(before));
const engine=after.engine,memo=engine.containerSyntaxMemo;
assert(memo.size>0&&memo.size<256);
const control='(width > 777777px)';
const parts=engine.readQueryParts(control),classification=engine.readQueryClassification(control);
assert.equal(engine.readQueryParts(control),parts);assert.equal(engine.readQueryClassification(control),classification);
const horizontal=engine.readQueryAxes('(inline-size > 20px)','(inline-size > 20px)',false);
const vertical=engine.readQueryAxes('(inline-size > 20px)','(inline-size > 20px)',true);
assert.deepEqual([...horizontal],['x']);assert.deepEqual([...vertical],['y']);
assert.equal(engine.readQueryAxes('(inline-size > 20px)','(inline-size > 20px)',true),vertical);
const long='(width > '+ ' '.repeat(1024)+'20px)';
assert.deepEqual(engine.readQueryParts(long),[long.slice(1,-1).trim()]);
assert(!memo.has(long));
for(let i=0;i<300;i++){
 const q='(width > '+(10000+i)+'px)';
 const p=engine.readQueryParts(q),c=engine.readQueryClassification(q);
 assert.deepEqual(p,['width > '+(10000+i)+'px']);
 assert.deepEqual([...engine.readQueryAxes(q,c.stripped.source,false)],['x']);
}
assert.equal(memo.size,256);assert(memo.has(control));
const overflow='(height > 987654px)';
assert.deepEqual(engine.readQueryParts(overflow),['height > 987654px']);assert(!memo.has(overflow));
assert.notEqual(engine.readQueryParts(overflow),engine.readQueryParts(overflow));
assert.equal(memo.size,256);
await engine.loadDocument('<!doctype html><html><body><div style="height:10px;width:20px"></div></body></html>','about:blank');
assert.equal(memo.size,0);assert(!memo.has(control));
engine.readQueryParts(control);assert.equal(memo.size,1);
engine.destroy();assert.equal(memo.size,0);
console.log('CONTAINER_SYNTAX_MEMO_PARITY',JSON.stringify({rows,matchedGeometry:true,styleScrollMixed:true,mutation:true,hardLimit:256,longKeyRejected:true,documentReplacementCleared:true,destroyCleared:true}));
