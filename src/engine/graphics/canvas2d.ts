// Page Canvas 2D backend. The host surface is never exposed to the guest VM.
// RPC method/property vocabulary follows Android's canvas.call/get/set bridge.
import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten-core';

const METHODS = new Set('save restore beginPath closePath moveTo lineTo rect roundRect arc ellipse arcTo quadraticCurveTo bezierCurveTo clip fill stroke isPointInPath isPointInStroke fillRect clearRect strokeRect fillText strokeText translate scale rotate transform setTransform resetTransform getTransform setLineDash getLineDash measureText createLinearGradient createRadialGradient createConicGradient drawImage getImageData putImageData'.split(' '));
const PROPS = new Set('fillStyle strokeStyle font textAlign textBaseline direction lineWidth lineCap lineJoin miterLimit lineDashOffset globalAlpha globalCompositeOperation imageSmoothingEnabled imageSmoothingQuality shadowBlur shadowColor shadowOffsetX shadowOffsetY'.split(' '));
const DRAW = new Set('fill stroke fillRect clearRect strokeRect fillText strokeText drawImage putImageData'.split(' '));
const PATH = new Set('closePath moveTo lineTo rect roundRect arc ellipse arcTo quadraticCurveTo bezierCurveTo'.split(' '));
const MAX_DIM = 2048, MAX_PIXELS = 2_097_152, TOTAL_PIXELS = 8_388_608;
const MAX_CONTEXTS = 16, MAX_READ = 131072, MAX_RPC = 2_500_000;
type Node = { uid: number; tagName: string; ownerDocument: any; getAttribute(n: string): string | null; setAttribute(n: string, v: string): void; _loadedImage?: HTMLImageElement | null };
type Surface = { node: Node; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; gradients: Map<number, CanvasGradient>; next: number; depth: number; path: number; clips: number; stops: number; ops: number; second: number };
const surfaces = new WeakMap<object, Surface>();
function dimension(node: Node, key: 'width' | 'height'): number {
  const raw = node.getAttribute(key);
  const match = raw?.match(/^\s*\+?(\d+)/);
  return match ? Math.min(Number(match[1]), 0xffffffff) : key === 'width' ? 300 : 150;
}
function bounds(w: number, h: number) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 0 || h < 0 || w > MAX_DIM || h > MAX_DIM || w * h > MAX_PIXELS) throw new RangeError('Canvas dimensions exceed Aurora limits');
}
function scalar(v: unknown): boolean { return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e7 || typeof v === 'string' && v.length <= 8192 || typeof v === 'boolean' || v === null; }
function argsSafe(args: unknown[]): boolean { return args.length <= 16 && args.every(v => scalar(v) || Array.isArray(v) && v.length <= 128 && v.every(scalar)); }
export function pageCanvasSurface(node: object): HTMLCanvasElement | undefined {
  const s = surfaces.get(node);
  // Never paint a stale bitmap if attributes changed outside the guest bridge.
  return s && s.canvas.width === dimension(s.node, 'width') && s.canvas.height === dimension(s.node, 'height') ? s.canvas : undefined;
}

export class CanvasRegistry {
  private entries = new Map<number, Surface>();
  get stats() { return { contexts: this.entries.size, pixels: [...this.entries.values()].reduce((n, s) => n + s.canvas.width * s.canvas.height, 0) }; }
  clear() { for (const s of this.entries.values()) { surfaces.delete(s.node); s.canvas.width = s.canvas.height = 0; s.gradients.clear(); } this.entries.clear(); }
  private check(w: number, h: number, old = 0) { bounds(w, h); if (this.stats.pixels - old + w * h > TOTAL_PIXELS) throw new RangeError('Canvas document pixel budget exceeded'); }
  private resize(s: Surface, w: number, h: number, force = false) {
    if (!force && s.canvas.width === w && s.canvas.height === h) return;
    this.check(w, h, s.canvas.width * s.canvas.height);
    // Setting either dimension resets bitmap and drawing state, even if unchanged.
    s.canvas.width = w; s.canvas.height = h; s.depth = s.path = s.clips = 0;
  }
  attributesChanged(node: Node, name: string) {
    if (node.tagName !== 'canvas' || !/^(width|height)$/i.test(name)) return;
    const s = this.entries.get(node.uid); if (!s) return;
    try { this.resize(s, dimension(node, 'width'), dimension(node, 'height'), true); }
    catch { s.canvas.width = s.canvas.height = 0; s.depth = s.path = s.clips = 0; }
  }
  private open(node: Node): Surface {
    let s = this.entries.get(node.uid);
    const w = dimension(node, 'width'), h = dimension(node, 'height');
    if (s) { this.resize(s, w, h); return s; }
    if (this.entries.size >= MAX_CONTEXTS) throw new RangeError('Canvas context budget exceeded');
    this.check(w, h);
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Canvas 2D backend unavailable');
    s = { node, canvas, ctx, gradients: new Map(), next: 1, depth: 0, path: 0, clips: 0, stops: 0, ops: 0, second: 0 };
    this.entries.set(node.uid, s); surfaces.set(node, s); return s;
  }
  rpc(node: Node, engine: any, request: string): string {
    try {
      if (node.ownerDocument !== engine.document) throw new Error('Canvas belongs to an inactive document');
      if (request.length > MAX_RPC) throw new RangeError('Canvas RPC exceeds transfer budget');
      const q = JSON.parse(request); const result = this.dispatch(node, engine, q);
      return JSON.stringify({ value: result });
    } catch (e: any) { return JSON.stringify({ error: String(e?.name ?? 'Error'), message: String(e?.message ?? e) }); }
  }
  private dispatch(node: Node, engine: any, q: any): any {
    if (q.op === 'size') return dimension(node, q.key === 'width' ? 'width' : 'height');
    if (q.op === 'resize') {
      if (q.key !== 'width' && q.key !== 'height') throw new TypeError('Invalid dimension');
      const n = Number(q.value), w = q.key === 'width' ? n : dimension(node, 'width'), h = q.key === 'height' ? n : dimension(node, 'height');
      const s = this.entries.get(node.uid); this.check(w, h, s ? s.canvas.width * s.canvas.height : 0);
      node.setAttribute(q.key, String(n)); if (s) this.resize(s, w, h, true); engine.invalidate('layout'); return;
    }
    if (q.op === 'open') { this.open(node); engine.requestPaint(); return true; }
    const s = this.entries.get(node.uid); if (!s) throw new Error('Canvas context is not active');
    this.resize(s, dimension(node, 'width'), dimension(node, 'height'));
    const second = Math.floor(performance.now() / 1000); if (s.second !== second) { s.second = second; s.ops = 0; }
    if (++s.ops > 12000) throw new RangeError('Canvas command rate exceeded');
    const c = s.ctx as any;
    if (q.op === 'get' && PROPS.has(q.key)) {
      const v = c[q.key]; if (typeof v !== 'object') return v;
      for (const [id, gradient] of s.gradients) if (v === gradient) return { gradient: id };
      return null;
    }
    if (q.op === 'set' && PROPS.has(q.key)) {
      const v = q.value; if ((q.key === 'fillStyle' || q.key === 'strokeStyle') && v && typeof v === 'object') {
        const g = s.gradients.get(v.gradient); if (!g) throw new TypeError('Invalid gradient'); c[q.key] = g;
      } else { if (!scalar(v)) throw new TypeError('Invalid Canvas property'); if (q.key === 'shadowBlur' && Number(v) > 128) throw new RangeError('Canvas shadow blur budget exceeded'); c[q.key] = v; } return;
    }
    if (q.op === 'stop') {
      const g = s.gradients.get(q.id); if (!g || !scalar(q.offset) || typeof q.color !== 'string' || q.color.length > 256) throw new TypeError('Invalid color stop');
      if (++s.stops > 4096) throw new RangeError('Canvas gradient stop budget exceeded'); g.addColorStop(q.offset, q.color); return;
    }
    if (q.op === 'export') { if (s.canvas.width * s.canvas.height > MAX_READ) throw new RangeError('Canvas export budget exceeded'); return s.canvas.toDataURL('image/png'); }
    if (q.op !== 'call' || !METHODS.has(q.method) || !Array.isArray(q.args)) throw new TypeError('Unsupported Canvas command');
    const m = q.method, a = q.args;
    if (m === 'getImageData') {
      if (a.length !== 4 || !a.every((n: unknown) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7) || Math.abs(a[2]) > MAX_READ || Math.abs(a[3]) > MAX_READ || Math.abs(Math.trunc(a[2]) * Math.trunc(a[3])) > MAX_READ) throw new RangeError('Canvas readback budget exceeded');
      const p = c.getImageData(...a); return { width: p.width, height: p.height, data: Array.from(p.data) };
    }
    if (m === 'putImageData') {
      const [p, ...rest] = a; if (!p || !Number.isInteger(p.width) || !Number.isInteger(p.height) || p.width < 1 || p.height < 1 || p.width * p.height > MAX_READ || !Array.isArray(p.data) || p.data.length !== p.width * p.height * 4 || !p.data.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)) || !argsSafe(rest) || ![2, 6].includes(rest.length)) throw new TypeError('Invalid ImageData transfer');
      c.putImageData(new ImageData(Uint8ClampedArray.from(p.data), p.width, p.height), ...rest); engine.requestPaint(); return;
    }
    if (m === 'drawImage') {
      const [id, ...rest] = a; if (!argsSafe(rest) || ![2, 4, 8].includes(rest.length)) throw new TypeError('Invalid drawImage arguments');
      // Only owned, origin-clean page canvases in this initial backend. No host image or URL handle crosses the bridge.
      const source = this.entries.get(id); if (!source || source.node.ownerDocument !== engine.document) throw new TypeError('Unsupported or inactive image source');
      this.resize(source, dimension(source.node, 'width'), dimension(source.node, 'height'));
      c.drawImage(source.canvas, ...rest); engine.requestPaint(); return;
    }
    if (!argsSafe(a)) throw new TypeError('Invalid Canvas arguments');
    if (m.startsWith('create') && m.endsWith('Gradient')) {
      if (s.gradients.size >= 128) throw new RangeError('Canvas gradient budget exceeded'); const id = s.next++; s.gradients.set(id, c[m](...a)); return { gradient: id };
    }
    if (m === 'save') { if (s.depth >= 64) throw new RangeError('Canvas stack budget exceeded'); s.depth++; }
    if (m === 'restore') s.depth = Math.max(0, s.depth - 1);
    if (m === 'beginPath') s.path = 0;
    if (PATH.has(m) && ++s.path > 8192) throw new RangeError('Canvas path budget exceeded');
    if (m === 'clip' && ++s.clips > 4096) throw new RangeError('Canvas clip budget exceeded');
    const v = c[m](...a);
    if (DRAW.has(m)) engine.requestPaint();
    if (m === 'getTransform') return { a: v.a, b: v.b, c: v.c, d: v.d, e: v.e, f: v.f };
    if (m === 'measureText') return { width: v.width, actualBoundingBoxLeft: v.actualBoundingBoxLeft, actualBoundingBoxRight: v.actualBoundingBoxRight, actualBoundingBoxAscent: v.actualBoundingBoxAscent, actualBoundingBoxDescent: v.actualBoundingBoxDescent };
    return v;
  }
}

// The guest factory captures a per-node RPC capability. Native objects stay in the registry.
const GUEST = `(function(canvas, send, methods, props) {
  const rpc = q => { const r = JSON.parse(send(JSON.stringify(q))); if (r.error) { const E = r.error === 'RangeError' ? RangeError : r.error === 'TypeError' ? TypeError : Error; const e = new E(r.message); e.name = r.error; throw e; } return r.value; };
  const gradients = new Map(), gradientIds = new WeakMap();
  function gradient(id) { if (!gradients.has(id)) { const g = { addColorStop(offset,color) { rpc({op:'stop',id,offset:Number(offset),color:String(color)}); } }; gradients.set(id,g); gradientIds.set(g,id); } return gradients.get(id); }
  const pixels = (width,height,data) => ({width,height,data:new Uint8ClampedArray(data === undefined ? width*height*4 : data)});
  let context;
  for (const key of ['width','height']) Object.defineProperty(canvas,key,{enumerable:true,get(){return rpc({op:'size',key});},set(value){rpc({op:'resize',key,value:Number(value) >>> 0});}});
  canvas.getContext = function(type) { if (String(type) !== '2d') return null; rpc({op:'open'}); if(context) return context; context = {}; Object.defineProperty(context,'canvas',{value:canvas});
    for(const key of props.split(' ')) Object.defineProperty(context,key,{enumerable:true,get(){const v=rpc({op:'get',key});return v && v.gradient ? gradient(v.gradient) : v;},set(value){rpc({op:'set',key,value:gradientIds.has(value)?{gradient:gradientIds.get(value)}:value});}});
    for(const method of methods.split(' ')) context[method]=function(...args){if(method==='drawImage') args[0]=args[0] && args[0].__uid__; if(method==='putImageData'){const p=args[0]; if(!p || !p.data || p.data.length>524288) throw new TypeError('Invalid ImageData'); args[0]={width:p.width,height:p.height,data:Array.from(p.data)};} const v=rpc({op:'call',method,args}); if(method==='getImageData') return pixels(v.width,v.height,v.data); return v && v.gradient ? gradient(v.gradient) : v;};
    context.createImageData=function(w,h){if(typeof w==='object'){h=w.height;w=w.width;} w=Math.abs(Math.trunc(Number(w)));h=Math.abs(Math.trunc(Number(h)));if(!w||!h||w*h>131072) throw new RangeError('ImageData dimensions');return pixels(w,h);}; return context;
  };
  canvas.toDataURL=function(){return context ? rpc({op:'export'}) : 'data:,';};
})`;

export function bindPageCanvas(ctx: QuickJSContext, obj: QuickJSHandle, node: Node, engine: any, registry: CanvasRegistry) {
  const factory = ctx.unwrapResult(ctx.evalCode(GUEST, '<canvas-bindings>'));
  const send = ctx.newFunction('canvasRPC', arg => ctx.newString(registry.rpc(node, engine, ctx.getString(arg))));
  const methods = ctx.newString([...METHODS].join(' ')), props = ctx.newString([...PROPS].join(' '));
  try { ctx.unwrapResult(ctx.callFunction(factory, ctx.undefined, [obj, send, methods, props])).dispose(); }
  finally { factory.dispose(); send.dispose(); methods.dispose(); props.dispose(); }
}
