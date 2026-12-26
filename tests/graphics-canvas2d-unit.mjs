import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getQuickJS } from 'quickjs-emscripten';
import { CanvasRegistry, bindPageCanvas, pageCanvasSurface } from '../src/engine/graphics/canvas2d.ts';

// Fake native surface for bridge/lifetime assertions ONLY. No pixel or rendering conformance claim.
class SurfaceDouble {
  width = 300; height = 150;
  calls = [];
  context = { fillStyle: '#000', fillRect: (...a) => {this.calls.push(['fillRect',...a]);},
    drawImage: (...a) => {this.calls.push(['drawImage',...a]);},
    getImageData: (x,y,w,h) => ({width:w,height:h,data:new Uint8ClampedArray(w*h*4)}),
    createLinearGradient: () => ({addColorStop:(...a)=>this.calls.push(['stop',...a])}),
    save:()=>{},restore:()=>{},beginPath:()=>{},moveTo:()=>{} };
  getContext(type) { assert.equal(type,'2d');return this.context; }
  toDataURL() {return 'data:image/png;base64,TEST_DOUBLE';}
}
globalThis.document = {createElement(tag){assert.equal(tag,'canvas');return new SurfaceDouble();}};
const makeNode=(uid,ownerDocument)=>{const attrs=new Map();return {uid,tagName:'canvas',ownerDocument,getAttribute:k=>attrs.get(k)??null,setAttribute:(k,v)=>attrs.set(k,v)};};
const makeEngine=()=>({document:{},paints:0,layouts:0,requestPaint(){this.paints++;},invalidate(kind){assert.equal(kind,'layout');this.layouts++;}});
const rpc=(r,node,e,q)=>JSON.parse(r.rpc(node,e,JSON.stringify(q)));

test('QuickJS guest calls a bounded backend, not native object handles',async()=>{
 const qjs=await getQuickJS(); const ctx=qjs.newContext();const r=new CanvasRegistry(),e=makeEngine(),n=makeNode(1,e.document);const obj=ctx.newObject();
 try {
  bindPageCanvas(ctx,obj,n,e,r);ctx.setProp(ctx.global,'canvas',obj);
  const h=ctx.unwrapResult(ctx.evalCode(`var g=canvas.getContext('2d');g.fillStyle='red';g.fillRect(1,2,3,4);var grad=g.createLinearGradient(0,0,10,10);grad.addColorStop(0,'blue');g.fillStyle=grad;JSON.stringify({same:g===canvas.getContext('2d'),canvas:g.canvas===canvas,unknown:g.constructor===Object&&g.canvas.ownerDocument===undefined,webgl:canvas.getContext('webgl'),bytes:g.getImageData(0,0,1,1).data instanceof Uint8ClampedArray,grad:g.fillStyle===grad})`));
  const v=JSON.parse(ctx.getString(h));h.dispose();assert.deepEqual(v,{same:true,canvas:true,unknown:true,webgl:null,bytes:true,grad:true});assert.deepEqual(pageCanvasSurface(n).calls,[['fillRect',1,2,3,4],['stop',0,'blue']]);assert.equal(r.stats.contexts,1);assert.ok(e.paints>=1);
  const bad=ctx.unwrapResult(ctx.evalCode(`try{canvas.width=999999;false}catch(e){e instanceof RangeError}`));assert.equal(ctx.dump(bad),true);bad.dispose();
  r.clear();e.document={};const stale=ctx.unwrapResult(ctx.evalCode(`try{g.fillRect(0,0,1,1);false}catch(e){true}`));assert.equal(ctx.dump(stale),true);stale.dispose();assert.equal(r.stats.contexts,0);assert.equal(pageCanvasSurface(n),undefined);
 } finally {r.clear();obj.dispose();ctx.dispose();}
});

test('registry rejects oversized surfaces, unknown commands, foreign sources and context exhaustion',()=>{
 const e=makeEngine(),r=new CanvasRegistry(),n=makeNode(1,e.document);
 const call=(method,args=[])=>rpc(r,n,e,{op:'call',method,args});
 assert.equal(rpc(r,n,e,{op:'open'}).value,true);assert.equal(call('constructor').error,'TypeError');assert.equal(call('drawImage',[999,0,0]).error,'TypeError');assert.equal(call('getImageData',[0,0,1000,1000]).error,'RangeError');assert.equal(call('getImageData',[0,0,'131072',1]).error,'RangeError');assert.equal(rpc(r,n,e,{op:'resize',key:'width',value:2049}).error,'RangeError');
 assert.equal(rpc(r,n,e,{op:'set',key:'shadowBlur',value:100000}).error,'RangeError');
 for(let i=0;i<64;i++)assert.equal(call('save').error,undefined);assert.equal(call('save').error,'RangeError');assert.equal(call('restore').error,undefined);assert.equal(call('save').error,undefined);
 const foreign=makeNode(999,{});assert.equal(rpc(r,foreign,e,{op:'open'}).error,'Error');
 for(let i=2;i<=16;i++)assert.equal(rpc(r,makeNode(i,e.document),e,{op:'open'}).value,true);
 assert.equal(rpc(r,makeNode(17,e.document),e,{op:'open'}).error,'RangeError');assert.equal(r.stats.contexts,16);
 n.setAttribute('width','999999');r.attributesChanged(n,'width');assert.equal(pageCanvasSurface(n),undefined);n.setAttribute('width','16');r.attributesChanged(n,'width');assert.equal(pageCanvasSurface(n).width,16);
 r.clear();assert.deepEqual(r.stats,{contexts:0,pixels:0});
});

test('guest graphics classes retain private state; bitmap close releases the backing surface',async()=>{
 const qjs=await getQuickJS(),ctx=qjs.newContext(),r=new CanvasRegistry(),e=makeEngine();let uid=0;
 const doc=ctx.newObject(),nodes=new Map(),wrappers=[];
 const create=ctx.newFunction('createElement',()=>{const n=makeNode(++uid,e.document);nodes.set(uid,n);const obj=ctx.newObject();ctx.setProp(obj,'__uid__',ctx.newNumber(uid));bindPageCanvas(ctx,obj,n,e,r,id=>nodes.get(id));return obj;});
 ctx.setProp(doc,'createElement',create);create.dispose();ctx.setProp(ctx.global,'document',doc);doc.dispose();
 try{
  const h=ctx.unwrapResult(ctx.evalCode(`var c=document.createElement('canvas');var off=new OffscreenCanvas(16,16);var g=off.getContext('2d');var b=off.transferToImageBitmap();var p=new Path2D('M0 0L1 1');var q=new Path2D(p);q.addPath(p,{e:1});var data=new ImageData(1,2);JSON.stringify({off:g.canvas===off,b:b instanceof ImageBitmap,w:b.width,h:b.height,data:data.data.length,path:q instanceof Path2D})`));
  assert.deepEqual(JSON.parse(ctx.getString(h)),{off:true,b:true,w:16,h:16,data:8,path:true});h.dispose();assert.equal(r.stats.contexts,2);
  const closed=ctx.unwrapResult(ctx.evalCode(`b.close();b.close();b.width===0&&b.height===0`));assert.equal(ctx.dump(closed),true);closed.dispose();assert.equal(r.stats.contexts,1);
 }finally{r.clear();ctx.dispose();}
});
