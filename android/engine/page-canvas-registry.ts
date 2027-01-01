import type { RenderEngine } from '../../src/engine/engine';
import { Element } from '../../src/engine/dom/nodes';
import { CANVAS_METHODS, CANVAS_PROPS } from '../../src/engine/graphics/lua-canvas2d-profile';
import type { CanvasRequest, LuaCanvasBackend } from '../../src/engine/lua/canvas2d';
import { CanvasRecorder } from './canvas-recorder';

type Readback = (commandsJson:string,x:number,y:number,width:number,height:number,canvasWidth:number,canvasHeight:number)=>string;
const MAX_PAGE_CANVASES=8;
const MAX_LUA_DIM=2048, MAX_LUA_PIXELS=2_097_152;
const owners=new WeakMap<object,{registry:AndroidCanvasRegistry;leases:number}>();

export class AndroidCanvasRegistry {
  private readonly recorders=new Map<Element,CanvasRecorder>();
  private disposed=false;
  constructor(private readonly engine:RenderEngine,private readonly document:object,private readonly readback?:Readback) {}
  private check(node:Element) {
    if(this.disposed || this.engine.document!==this.document || node.ownerDocument!==this.document || node.tagName!=='canvas')
      throw new Error('Canvas receiver is not an active canvas in this document');
  }
  private rawDimension(node:Element,name:'width'|'height'):number {
    const fallback=name==='width'?300:150, raw=node.getAttribute(name);
    const parsed=raw===null?fallback:Number.parseInt(raw,10);
    return Number.isFinite(parsed)&&parsed>=0?Math.min(16384,parsed):fallback;
  }
  dimension(node:Element,name:'width'|'height'):number {
    this.check(node);
    return this.rawDimension(node,name);
  }
  ensure(node:Element):CanvasRecorder {
    this.check(node);
    const existing=this.recorders.get(node);
    if(existing)return existing;
    if(this.recorders.size>=MAX_PAGE_CANVASES)throw new Error('Android pages are limited to 8 canvas contexts');
    const recorder=new CanvasRecorder(this.dimension(node,'width'),this.dimension(node,'height'),this.readback);
    recorder.onChange=()=>this.engine.invalidate('paint');
    (node as any)._androidCanvasRecorder=recorder;
    this.recorders.set(node,recorder);
    return recorder;
  }
  attributeChanged(node:Element,rawName:string):void {
    this.check(node);
    const name=rawName.toLowerCase();
    if(name!=='width'&&name!=='height')return;
    const recorder=this.recorders.get(node);
    if(recorder)recorder.canvas[name]=this.rawDimension(node,name);
    this.engine.invalidate('layout');
  }
  releaseCanvas(node:Element):void {
    const recorder=this.recorders.get(node);
    if(!recorder)return;
    recorder.onChange=null;
    recorder.canvas.width=0;
    recorder.canvas.height=0;
    if((node as any)._androidCanvasRecorder===recorder)(node as any)._androidCanvasRecorder=null;
    this.recorders.delete(node);
  }
  dispose():void {
    if(this.disposed)return;
    this.disposed=true;
    for(const node of this.recorders.keys())this.releaseCanvas(node);
  }
  get count():number {return this.recorders.size;}
  luaRPC(node:Element,q:CanvasRequest):unknown {
    this.check(node);
    if(q.op==='size')return this.dimension(node,q.key==='width'?'width':'height');
    const key=q.key;
    if(q.op==='resize') {
      if(key!=='width'&&key!=='height')throw new Error('Invalid canvas dimension');
      const n=Number(q.value),w=key==='width'?n:this.dimension(node,'width'),h=key==='height'?n:this.dimension(node,'height');
      this.checkLuaDimensions(w,h);
      node.setAttribute(key,String(n));this.attributeChanged(node,key);return undefined;
    }
    this.checkLuaDimensions(this.dimension(node,'width'),this.dimension(node,'height'));
    const ctx=this.ensure(node).context;
    if(q.op==='open')return true;
    if(q.op==='get'||q.op==='set') {
      if(!key||!Object.prototype.hasOwnProperty.call(CANVAS_PROPS,key)||key==='direction'||!(key in ctx))
        throw new Error('Unsupported Android Lua Canvas property: '+key);
      if(q.op==='get')return ctx[key];
      if(typeof q.value==='string'&&q.value.length>2048)throw new Error('Canvas property value exceeds the Android limit');
      ctx[key]=q.value;return undefined;
    }
    if(q.op==='call') {
      const method=q.method;
      if(!method||!Object.prototype.hasOwnProperty.call(CANVAS_METHODS,method)||typeof ctx[method]!=='function')
        throw new Error('Unsupported Android Lua Canvas method: '+method);
      ctx[method](...(q.args??[]));return undefined;
    }
    throw new Error('Unknown Android Lua Canvas operation');
  }
  private checkLuaDimensions(w:number,h:number) {
    if(!Number.isInteger(w)||!Number.isInteger(h)||w<0||h<0||w>MAX_LUA_DIM||h>MAX_LUA_DIM||w*h>MAX_LUA_PIXELS)
      throw new RangeError('Canvas dimensions exceed Aurora Lua limits');
  }
}

export function acquireAndroidPageCanvasRegistry(engine:RenderEngine,document:object,readback?:Readback): {registry:AndroidCanvasRegistry;release():void} {
  if(!document||engine.document!==document)throw new Error('Canvas requires the current active document');
  let owner=owners.get(document);
  if(!owner){owner={registry:new AndroidCanvasRegistry(engine,document,readback),leases:0};owners.set(document,owner);}
  owner.leases++;
  const held=owner;
  let released=false;
  return{registry:held.registry,release(){
    if(released)return;released=true;
    if(--held.leases===0){held.registry.dispose();owners.delete(document);}
  }};
}

export function androidLuaCanvasBackend(engine:RenderEngine,document:object,readback?:Readback):LuaCanvasBackend {
  const lease=acquireAndroidPageCanvasRegistry(engine,document,readback);
  return{rpc:(node,request)=>lease.registry.luaRPC(node,request),
    attributeChanged:(node,name)=>lease.registry.attributeChanged(node,name),release:lease.release};
}
