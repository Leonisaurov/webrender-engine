// Bounded official Lua 5.4 host bindings; delegate drawing only to Aurora's
// existing CanvasRegistry RPC backend. Actual VM sees only typed userdata.
import { Element } from '../dom/nodes';
import { acquireDocumentCanvasRegistry, notifyDocumentCanvasAttribute, type CanvasRegistry } from '../graphics/canvas2d';
import { CANVAS_METHODS, CANVAS_PROPS } from '../graphics/lua-canvas2d-profile';

export type CanvasRequest = {op:string; key?:string; value?:unknown; method?:string; args?:unknown[]};
export interface LuaCanvasBackend {
  rpc(node:Element,request:CanvasRequest): unknown;
  attributeChanged(node:Element,name:string): void;
  release():void;
}
const platformBackends = new WeakMap<object, (document:object)=>LuaCanvasBackend>();
export function registerLuaCanvasBackend(engine:object, factory:(document:object)=>LuaCanvasBackend):void {
  platformBackends.set(engine,factory);
}
const finite = (value:unknown) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e7;
function own(object: object, key: string) { return Object.prototype.hasOwnProperty.call(object, key); }

export class LuaCanvas2DState {
  private readonly document: object;
  private lease?: { registry: CanvasRegistry; release():void };
  private nativeLease?: LuaCanvasBackend;
  private readonly contexts = new WeakMap<Element, LuaCanvas2DContext>();
  private disposed = false;
  constructor(private readonly engine:any) { this.document = engine.document; }
  dispose() { this.disposed = true; this.lease?.release(); this.lease = undefined; this.nativeLease?.release(); this.nativeLease=undefined; }
  private nativeBackend() {
    const factory=platformBackends.get(this.engine);
    return factory ? (this.nativeLease ??= factory(this.document)) : undefined;
  }
  attributeChanged(node:Element,name:string) {
    if (this.disposed || this.engine.document!==this.document || node.ownerDocument!==this.document || node.tagName!=='canvas' || !['width','height'].includes(name.toLowerCase())) return;
    const backend=this.nativeBackend();
    if(backend) backend.attributeChanged(node,name);
    else notifyDocumentCanvasAttribute(node,name);
  }
  rpc(node: Element, request:CanvasRequest):unknown {
    if (this.disposed || this.engine.document !== this.document || node.ownerDocument !== this.document || node.tagName !== 'canvas')
      throw new Error('Canvas receiver is not an active canvas in this document');
    const native=this.nativeBackend();
    if(native) return native.rpc(node,request);
    // Browser-backed surface remains the qualified web backend.
    if (typeof document === 'undefined' || typeof document.createElement !== 'function')
      throw new Error('Canvas 2D backend is unavailable on this platform');
    this.lease ??= acquireDocumentCanvasRegistry(this.document);
    const reply = JSON.parse(this.lease.registry.rpc(node, this.engine, JSON.stringify(request)));
    if (reply.error) throw new Error(reply.error + ': ' + reply.message);
    return reply.value;
  }
  getContext(node:Element, args:unknown[]) {
    if (args.length !== 1 || typeof args[0] !== 'string') throw new Error('getContext requires exactly one string; context options are not supported by Lua');
    if (args[0] !== '2d') return null;
    if (!this.rpc(node,{op:'open'})) return null;
    let ctx = this.contexts.get(node);
    if (!ctx) { ctx = new LuaCanvas2DContext(this,node); this.contexts.set(node,ctx); }
    return ctx;
  }
  dimension(node:Element,key:'width'|'height',args:unknown[]) {
    if (!args.length) return this.rpc(node,{op:'size',key});
    if (typeof args[0] !== 'number' || !Number.isInteger(args[0]) || args[0]<0)
      throw new Error('Canvas dimensions must be nonnegative integers');
    return this.rpc(node,{op:'resize',key,value:args[0]});
  }
}

export class LuaCanvas2DContext {
  constructor(private readonly state:LuaCanvas2DState, readonly canvas:Element) {}
  property(name:string,args:unknown[]) {
    if (!own(CANVAS_PROPS,name)) throw new Error('Unsupported Lua Canvas 2D property: '+name);
    const type=CANVAS_PROPS[name];
    if (!args.length) {
      const value=this.state.rpc(this.canvas,{op:'get',key:name});
      if (typeof value!==type) throw new Error('Canvas property is not a supported scalar: '+name);
      return value;
    }
    const value=args[0];
    if (typeof value!==type || (type==='number'&&!finite(value)))
      throw new Error('Invalid Lua Canvas 2D '+name+': expected '+type);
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
        const expected=(method==='fillText'||method==='strokeText')&&i===0?'string':
          (method==='arc'&&i===5)||(method==='ellipse'&&i===7)?'boolean':'number';
        if (typeof args[i]!==expected || (expected==='number'&&!finite(args[i])))
          throw new Error('Invalid Lua Canvas 2D '+method+' argument '+(i+1)+': expected '+expected);
      }
    }
    return this.state.rpc(this.canvas,{op:'call',method,args});
  }
}
