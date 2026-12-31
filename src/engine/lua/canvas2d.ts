// Bounded official Lua 5.4 host bindings; delegate drawing only to Aurora's
// existing CanvasRegistry RPC backend. Actual VM sees only typed userdata.
import {LuaGLContext,type GLDescription} from './webgl';
import {LuaGPUState} from './webgpu';
import { Element } from '../dom/nodes';
import { acquireDocumentCanvasRegistry, type CanvasRegistry } from '../graphics/canvas2d';
import { CANVAS_METHODS, CANVAS_PROPS, LUA_CANVAS_MAX_IMAGE_PIXELS, LUA_CANVAS_MAX_IMAGE_BYTES, LUA_CANVAS_MAX_PIXEL_SEQUENCE } from '../graphics/lua-canvas2d-profile';

type CanvasRequest = {op:string; key?:string; value?:unknown; method?:string; args?:unknown[]; id?:number; offset?:number; color?:string;mode?:string;options?:{antialias?:boolean;preserveDrawingBuffer?:boolean}};
const finite = (value:unknown):value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e7;
function own(object: object, key: string) { return Object.prototype.hasOwnProperty.call(object, key); }
function numbers(args:unknown[],counts:number[],label:string):number[]{if(!counts.includes(args.length)||!args.every(finite))throw new Error('Invalid Lua Canvas '+label+' arguments');return args as number[];}
function imageLength(width:unknown,height:unknown):number {
  if(typeof width!=='number'||typeof height!=='number'||!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>LUA_CANVAS_MAX_IMAGE_PIXELS)throw new Error('Lua ImageData pixel budget or dimensions exceeded');return width*height*4;
}

export class LuaCanvas2DState {
  private readonly document: object;
  private lease?: { registry: CanvasRegistry; release():void };
  private readonly contexts = new WeakMap<Element, LuaCanvas2DContext>();
  private readonly glContexts=new WeakMap<Element,LuaGLContext>();
  private gpuState?:LuaGPUState;
  private disposed = false;
  private imageBytes=0;
  constructor(private readonly engine:any) { this.document = engine.document; }
  dispose() { this.disposed = true; this.lease?.release(); this.lease = undefined; this.gpuState=undefined; this.imageBytes=0; }
  assertActive(node?:Element) {
    if(this.disposed||this.engine.document!==this.document||node&&(node.ownerDocument!==this.document||node.tagName!=='canvas'))throw new Error('Canvas receiver is not an active canvas in this document');
  }
  rpc(node: Element, request:CanvasRequest, source?:Element):unknown {
    this.assertActive(node);
    if(source){this.assertActive(source);if(!this.contexts.has(source))throw new Error('drawImage requires a canvas with an active native Lua 2D context');}
    // Browser-backed drawing surface only; Android/native recorder coverage is separate.
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') throw new Error('Canvas 2D backend is unavailable on this platform');
    this.lease ??= acquireDocumentCanvasRegistry(this.document);
    const reply = JSON.parse(this.lease.registry.rpc(node, this.engine, JSON.stringify(request), source ? id=>id===source.uid?source:undefined : undefined));
    if (reply.error) throw new Error(reply.error + ': ' + reply.message);
    return reply.value;
  }
  gpu(){this.assertActive();this.lease??=acquireDocumentCanvasRegistry(this.document);this.gpuState??=new LuaGPUState(this.lease.registry.gpu,()=>this.assertActive());return this.gpuState;}
  getContext(node:Element, args:unknown[]) {
    if(typeof args[0]!=='string')throw new Error('getContext requires a context mode');
    const mode=args[0]==='experimental-webgl'?'webgl':args[0];
    if(mode==='webgl'||mode==='webgl2'){
      if(typeof document==='undefined'||typeof document.createElement!=='function')return null;
      if(args.length>3||args.slice(1).some(v=>typeof v!=='boolean'))throw new Error('Lua WebGL options are optional antialias/preserveDrawingBuffer booleans');
      const desc=this.rpc(node,{op:'glOpen',mode,options:{...(args.length>=2?{antialias:args[1] as boolean}:{}),...(args.length>=3?{preserveDrawingBuffer:args[2] as boolean}:{})}}) as GLDescription|null;
      if(!desc)return null;let gl=this.glContexts.get(node);if(!gl){gl=new LuaGLContext(this,node,desc);this.glContexts.set(node,gl);}return gl;
    }
    if (args.length !== 1) throw new Error('getContext requires exactly one string for non-WebGL modes');
    if(mode==='webgpu'){if(typeof document==='undefined'||typeof document.createElement!=='function')return null;const id=this.rpc(node,{op:'gpuOpen'}) as number|null;return id?this.gpu().wrap('canvas',id):null;}
    if (mode !== '2d') return null;
    if (!this.rpc(node,{op:'open'})) return null;
    let ctx = this.contexts.get(node);
    if (!ctx) { ctx = new LuaCanvas2DContext(this,node); this.contexts.set(node,ctx); }
    return ctx;
  }
  dimension(node:Element,key:'width'|'height',args:unknown[]) {
    if (!args.length) return this.rpc(node,{op:'size',key});
    if (typeof args[0] !== 'number' || !Number.isInteger(args[0]) || args[0]<0)throw new Error('Canvas dimensions must be nonnegative integers');
    return this.rpc(node,{op:'resize',key,value:args[0]});
  }
  export(node:Element,args:unknown[]) {
    if(args.length>1||args.length===1&&args[0]!=='image/png')throw new Error('Lua Canvas export supports PNG only');
    return this.rpc(node,{op:'export'});
  }
  checkImageBytes(bytes:number){this.assertActive();if(bytes<4||this.imageBytes+bytes>LUA_CANVAS_MAX_IMAGE_BYTES)throw new Error('Lua document ImageData allocation budget exceeded');}
  imageDataBytes(w:number,h:number,bytes:Uint8Array<ArrayBuffer>){const length=imageLength(w,h);this.checkImageBytes(length);if(bytes.byteLength!==length)throw new RangeError('ImageData RGBA byte length mismatch');const data=new LuaCanvasImageData(this,w,h,Uint8ClampedArray.from(bytes));this.imageBytes+=length;return data;}
  imageData(w:number,h:number,values?:number[]){const length=imageLength(w,h);this.checkImageBytes(length);if(values&&(values.length!==length||!values.every(v=>Number.isInteger(v)&&v>=0&&v<=255)))throw new Error('Canvas backend returned invalid RGBA data');const data=new LuaCanvasImageData(this,w,h,values?Uint8ClampedArray.from(values):new Uint8ClampedArray(length));this.imageBytes+=length;return data;}
}

export class LuaCanvasGradient {
  constructor(private readonly state:LuaCanvas2DState,private readonly canvas:Element,private readonly id:number){}
  descriptor(state:LuaCanvas2DState,canvas:Element){this.state.assertActive(this.canvas);if(state!==this.state||canvas!==this.canvas)throw new Error('CanvasGradient belongs to a different context');return {gradient:this.id};}
  addColorStop(offset:unknown,color:unknown){if(!finite(offset)||offset<0||offset>1||typeof color!=='string'||color.length>256)throw new Error('Invalid CanvasGradient color stop');this.state.rpc(this.canvas,{op:'stop',id:this.id,offset,color});}
}

export class LuaCanvasPixelData {
  constructor(private readonly state:LuaCanvas2DState,private readonly bytes:Uint8ClampedArray){}
  get length(){this.state.assertActive();return this.bytes.length;}
  get(index:unknown){this.state.assertActive();if(typeof index!=='number'||!Number.isInteger(index))throw new Error('PixelData index must be an integer');return index>=0&&index<this.bytes.length?this.bytes[index]:null;}
  setAt(index:unknown,value:unknown){this.state.assertActive();if(typeof index!=='number'||!Number.isInteger(index)||index<0||index>=this.bytes.length||typeof value!=='number'||!Number.isFinite(value))throw new Error('Invalid PixelData index/value');this.bytes[index]=value;}
  set(values:unknown,offset:unknown=0){this.state.assertActive();if(!Array.isArray(values)||values.length>LUA_CANVAS_MAX_PIXEL_SEQUENCE||!values.every(v=>typeof v==='number'&&Number.isFinite(v))||typeof offset!=='number'||!Number.isInteger(offset)||offset<0||offset+values.length>this.bytes.length)throw new Error('PixelData.set transfer budget or range exceeded');this.bytes.set(values,offset);}
  toArray(start:unknown=0,count?:unknown){this.state.assertActive();if(count===undefined&&typeof start==='number')count=this.bytes.length-start;if(typeof start!=='number'||typeof count!=='number'||!Number.isInteger(start)||!Number.isInteger(count)||start<0||count<0||count>LUA_CANVAS_MAX_PIXEL_SEQUENCE||start+count>this.bytes.length)throw new Error('PixelData.toArray transfer budget or range exceeded');return Array.from(this.bytes.subarray(start,start+count));}
}
export class LuaCanvasImageData {
  readonly data:LuaCanvasPixelData;
  constructor(private readonly state:LuaCanvas2DState,private readonly w:number,private readonly h:number,private readonly bytes:Uint8ClampedArray){this.data=new LuaCanvasPixelData(state,bytes);}
  get width(){this.state.assertActive();return this.w;}
  get height(){this.state.assertActive();return this.h;}
  transfer(state:LuaCanvas2DState){this.state.assertActive();if(state!==this.state)throw new Error('ImageData belongs to a different document runtime');return {width:this.w,height:this.h,data:Array.from(this.bytes)};}
}
export class LuaCanvasMatrix {
  readonly is2D=true;
  constructor(readonly a:number,readonly b:number,readonly c:number,readonly d:number,readonly e:number,readonly f:number){Object.freeze(this);}
}

export class LuaCanvas2DContext {
  private readonly gradients=new Map<number,LuaCanvasGradient>();
  constructor(private readonly state:LuaCanvas2DState, readonly canvas:Element) {}
  property(name:string,args:unknown[]) {
    if (!own(CANVAS_PROPS,name)) throw new Error('Unsupported Lua Canvas 2D property: '+name);
    const type=CANVAS_PROPS[name],paint=name==='fillStyle'||name==='strokeStyle';
    if (!args.length) {
      const value=this.state.rpc(this.canvas,{op:'get',key:name});
      if(paint&&value&&typeof value==='object'&&'gradient'in value){const id=(value as {gradient:number}).gradient,g=this.gradients.get(id);if(g)return g;throw new Error('Canvas paint object is not owned by this Lua context');}
      if (typeof value!==type) throw new Error('Canvas property is not a supported scalar: '+name);
      return value;
    }
    const value=args[0];
    if(paint&&value instanceof LuaCanvasGradient)return this.state.rpc(this.canvas,{op:'set',key:name,value:value.descriptor(this.state,this.canvas)});
    if (typeof value!==type || (type==='number'&&!finite(value)))throw new Error('Invalid Lua Canvas 2D '+name+': expected '+type);
    return this.state.rpc(this.canvas,{op:'set',key:name,value});
  }
  draw(method:string,args:unknown[]) {
    if (!own(CANVAS_METHODS,method)) throw new Error('Unsupported Lua Canvas 2D method: '+method);
    const {min,max}=CANVAS_METHODS[method];
    if (args.length<min||args.length>max) throw new Error('Invalid Lua Canvas 2D argument count: '+method);
    if (method==='fill'||method==='clip') {
      if (args.length && args[0]!=='nonzero'&&args[0]!=='evenodd') throw new Error('Only scalar Canvas fill rules are supported');
    } else {
      for (let i=0;i<args.length;i++) {
        const expected=(method==='fillText'||method==='strokeText')&&i===0?'string':(method==='arc'&&i===5)||(method==='ellipse'&&i===7)?'boolean':'number';
        if (typeof args[i]!==expected || (expected==='number'&&!finite(args[i])))throw new Error('Invalid Lua Canvas 2D '+method+' argument '+(i+1)+': expected '+expected);
      }
    }
    return this.state.rpc(this.canvas,{op:'call',method,args});
  }
  gradient(method:'createLinearGradient'|'createRadialGradient',args:unknown[]){const values=numbers(args,[method==='createLinearGradient'?4:6],method),result=this.state.rpc(this.canvas,{op:'call',method,args:values}) as {gradient?:number};if(!result||!Number.isSafeInteger(result.gradient))throw new Error('Canvas gradient backend returned invalid handle');const id=result.gradient!,gradient=new LuaCanvasGradient(this.state,this.canvas,id);this.gradients.set(id,gradient);return gradient;}
  drawImage(source:unknown,args:unknown[]){if(!(source instanceof Element)||source.tagName!=='canvas')throw new Error('drawImage requires native Canvas element');const values=numbers(args,[2,4,8],'drawImage');return this.state.rpc(this.canvas,{op:'call',method:'drawImage',args:[source.uid,...values]},source);}
  createImageData(args:unknown[]){this.state.assertActive(this.canvas);const [w,h]=numbers(args,[2],'createImageData');return this.state.imageData(w,h);}
  getImageData(args:unknown[]){const [x,y,w,h]=numbers(args,[4],'getImageData');this.state.checkImageBytes(imageLength(w,h));const result=this.state.rpc(this.canvas,{op:'call',method:'getImageData',args:[x,y,w,h]}) as {width:number;height:number;data:number[]};if(!result||result.width!==w||result.height!==h||!Array.isArray(result.data))throw new Error('Invalid Canvas readback');return this.state.imageData(w,h,result.data);}
  putImageData(image:unknown,args:unknown[]){if(!(image instanceof LuaCanvasImageData))throw new Error('putImageData requires native ImageData');const values=numbers(args,[2,6],'putImageData');return this.state.rpc(this.canvas,{op:'call',method:'putImageData',args:[image.transfer(this.state),...values]});}
  getTransform(args:unknown[]){if(args.length)throw new Error('getTransform takes no arguments');const result=this.state.rpc(this.canvas,{op:'call',method:'getTransform',args:[]}) as Record<string,number>;const v=['a','b','c','d','e','f'].map(k=>result?.[k]);if(!v.every(n=>typeof n==='number'&&Number.isFinite(n)))throw new Error('Invalid Canvas transform readback');return new LuaCanvasMatrix(v[0],v[1],v[2],v[3],v[4],v[5]);}
}
