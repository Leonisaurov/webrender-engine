// Page Canvas 2D backend. The host surface is never exposed to the guest VM.
// RPC method/property vocabulary follows Android's canvas.call/get/set bridge.
import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten-core';
import { GLSession, glSurface, registerGL, unregisterGL } from './webgl.ts';
import { GPURegistry, gpuSurface } from './webgpu.ts';

const METHODS = new Set('save restore beginPath closePath moveTo lineTo rect roundRect arc ellipse arcTo quadraticCurveTo bezierCurveTo clip fill stroke isPointInPath isPointInStroke fillRect clearRect strokeRect fillText strokeText translate scale rotate transform setTransform resetTransform getTransform setLineDash getLineDash measureText createLinearGradient createRadialGradient createConicGradient createPattern drawImage getImageData putImageData'.split(' '));
const PROPS = new Set('fillStyle strokeStyle font textAlign textBaseline direction lineWidth lineCap lineJoin miterLimit lineDashOffset globalAlpha globalCompositeOperation imageSmoothingEnabled imageSmoothingQuality shadowBlur shadowColor shadowOffsetX shadowOffsetY'.split(' '));
const DRAW = new Set('fill stroke fillRect clearRect strokeRect fillText strokeText drawImage putImageData'.split(' '));
const PATH = new Set('closePath moveTo lineTo rect roundRect arc ellipse arcTo quadraticCurveTo bezierCurveTo'.split(' '));
const MAX_DIM = 2048, MAX_PIXELS = 2_097_152, TOTAL_PIXELS = 8_388_608;
const MAX_CONTEXTS = 16, MAX_READ = 131072, MAX_RPC = 2_500_000;
type Node = { uid: number; tagName: string; ownerDocument: any; getAttribute(n: string): string | null; setAttribute(n: string, v: string): void; _loadedImage?: HTMLImageElement | null };
type Surface = { node: Node; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; gradients: Map<number, CanvasGradient | CanvasPattern>; patterns: Set<number>; next: number; depth: number; path: number; clips: number; stops: number; ops: number; second: number };
const surfaces = new WeakMap<object, Surface>();
function dimension(node: Pick<Node, 'getAttribute'>, key: 'width' | 'height'): number {
  const raw = node.getAttribute(key);
  const match = raw?.match(/^\s*\+?(\d+)/);
  return match ? Math.min(Number(match[1]), 0xffffffff) : key === 'width' ? 300 : 150;
}
function bounds(w: number, h: number) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 0 || h < 0 || w > MAX_DIM || h > MAX_DIM || w * h > MAX_PIXELS) throw new RangeError('Canvas dimensions exceed Aurora limits');
}
function requestCanvasPaint(engine: any, node: Node) {
  if (typeof engine.requestCanvasPaint === 'function') engine.requestCanvasPaint(node);
  else engine.requestPaint();
}
function scalar(v: unknown): boolean { return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e7 || typeof v === 'string' && v.length <= 8192 || typeof v === 'boolean' || v === null; }
function argsSafe(args: unknown[]): boolean { return args.length <= 16 && args.every(v => scalar(v) || Array.isArray(v) && v.length <= 128 && v.every(scalar)); }
export function pageCanvasSurface(node: object): HTMLCanvasElement | undefined {
  const s = surfaces.get(node) ?? glSurface(node) ?? gpuSurface(node);
  // Never paint a stale bitmap if attributes changed outside the guest bridge.
  if (s) {
    return s.canvas.width === dimension(s.node, 'width') && s.canvas.height === dimension(s.node, 'height')
      ? s.canvas
      : undefined;
  }
  // Native platform recorders attach their private surface to the DOM canvas
  // node instead of registering a browser CanvasRenderingContext2D surface.
  // Keep the shared painter as the single place that composites that surface.
  const nativeSurface = (node as { _androidCanvasRecorder?: { canvas?: HTMLCanvasElement } })
    ._androidCanvasRecorder?.canvas;
  const nativeNode = node as Node;
  return nativeSurface && nativeSurface.width === dimension(nativeNode, 'width') &&
    nativeSurface.height === dimension(nativeNode, 'height') ? nativeSurface : undefined;
}

// One registry across the page's guest runtimes, including the optional JS
// console in a Lua document. The last runtime releases all document surfaces.
interface RegistryOwner { registry: CanvasRegistry; leases: number }
const documentRegistries = new WeakMap<object, RegistryOwner>();
export function acquireDocumentCanvasRegistry(document: object): { registry: CanvasRegistry; release(): void } {
  if (!document || typeof document !== 'object') throw new TypeError('Canvas requires an active document');
  let owner = documentRegistries.get(document);
  if (!owner) { owner = { registry: new CanvasRegistry(), leases: 0 }; documentRegistries.set(document, owner); }
  owner.leases++;
  const registered = owner;
  let released = false;
  return { registry: registered.registry, release() {
    if (released) return;
    released = true;
    if (--registered.leases === 0) { registered.registry.clear(); documentRegistries.delete(document); }
  } };
}
export function notifyDocumentCanvasAttribute(node: Node, name: string) {
  if (node.tagName === 'canvas' && node.ownerDocument) documentRegistries.get(node.ownerDocument)?.registry.attributesChanged(node, name);
}

export class CanvasRegistry {
  readonly gpu = new GPURegistry();
  private gpuEntries = new Map<number, NonNullable<ReturnType<GPURegistry['openCanvas']>>>();
  private entries = new Map<number, Surface>();
  private glEntries = new Map<number, GLSession>();
  private patternPixels = 0;
  get stats() { return { contexts: this.entries.size + this.glEntries.size + this.gpuEntries.size, pixels: [...this.entries.values(), ...this.glEntries.values(), ...this.gpuEntries.values()].reduce((n, s) => n + s.canvas.width * s.canvas.height, 0) }; }
  clear() { this.gpu.clear(); this.gpuEntries.clear(); for (const s of this.entries.values()) { surfaces.delete(s.node); s.canvas.width = s.canvas.height = 0; s.gradients.clear(); } this.entries.clear(); for (const gl of this.glEntries.values()) { unregisterGL(gl.node); gl.destroy(); } this.glEntries.clear(); this.patternPixels = 0; }
  private check(w: number, h: number, old = 0) { bounds(w, h); if (this.stats.pixels + this.patternPixels - old + w * h > TOTAL_PIXELS) throw new RangeError('Canvas document pixel budget exceeded'); }
  private resize(s: Surface, w: number, h: number, force = false) {
    if (!force && s.canvas.width === w && s.canvas.height === h) return;
    this.check(w, h, s.canvas.width * s.canvas.height);
    // Setting either dimension resets bitmap and drawing state, even if unchanged.
    s.canvas.width = w; s.canvas.height = h; s.depth = s.path = s.clips = 0;
  }
  attributesChanged(node: Node, name: string) {
    if (node.tagName !== 'canvas' || !/^(width|height)$/i.test(name)) return;
    const gpu = this.gpuEntries.get(node.uid); if (gpu) { try { const w = dimension(node, 'width'), h = dimension(node, 'height'); this.check(w, h, gpu.canvas.width * gpu.canvas.height); this.gpu.resizeCanvas(gpu, w, h); } catch { this.gpu.resizeCanvas(gpu, 0, 0); } return; }
    const gl = this.glEntries.get(node.uid); if (gl) { try { const w = dimension(node, 'width'), h = dimension(node, 'height'); this.check(w, h, gl.canvas.width * gl.canvas.height); gl.resize(w, h); } catch { gl.resize(0, 0); } return; }
    const s = this.entries.get(node.uid); if (!s) return;
    try { this.resize(s, dimension(node, 'width'), dimension(node, 'height'), true); }
    catch { s.canvas.width = s.canvas.height = 0; s.depth = s.path = s.clips = 0; }
  }
  private open(node: Node): Surface {
    let s = this.entries.get(node.uid);
    const w = dimension(node, 'width'), h = dimension(node, 'height');
    if (s) { this.resize(s, w, h); return s; }
    if (this.stats.contexts >= MAX_CONTEXTS) throw new RangeError('Canvas context budget exceeded');
    this.check(w, h);
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Canvas 2D backend unavailable');
    s = { node, canvas, ctx, gradients: new Map(), patterns: new Set(), next: 1, depth: 0, path: 0, clips: 0, stops: 0, ops: 0, second: 0 };
    this.entries.set(node.uid, s); surfaces.set(node, s); return s;
  }
  private source(id: unknown, engine: any, lookup?: (id: number) => Node | undefined): CanvasImageSource {
    if (!Number.isSafeInteger(id)) throw new TypeError('Invalid image source');
    const gpu = this.gpuEntries.get(id as number); if (gpu && gpu.node.ownerDocument === engine.document) return gpu.canvas;
    const gl = this.glEntries.get(id as number); if (gl && gl.node.ownerDocument === engine.document) return gl.canvas;
    let source = this.entries.get(id as number);
    if (source && source.node.ownerDocument === engine.document) {
      this.resize(source, dimension(source.node, 'width'), dimension(source.node, 'height'));
      return source.canvas;
    }
    const node = lookup?.(id as number);
    if (!node || node.ownerDocument !== engine.document) throw new TypeError('Unsupported or inactive image source');
    if (node.tagName === 'canvas') return this.open(node).canvas;
    if (node.tagName !== 'img') throw new TypeError('Unsupported image type');
    const img = node._loadedImage;
    if (!img?.complete || !img.naturalWidth || !img.naturalHeight) throw new DOMException('Image not loaded', 'InvalidStateError');
    // Conservative virtual-origin policy: only actual same-origin raster images or inline raster data.
    // Never import a potentially tainted bitmap into the shared document compositor.
    const raw = node.getAttribute('src') ?? '';
    const base = new URL(engine.baseUrl || engine.currentUrl, location.href);
    const url = new URL(raw, base);
    const inline = /^data:image\/(?:png|jpeg|webp|gif|bmp|avif);/i.test(raw);
    const local = url.protocol === 'https:' || url.protocol === 'http:';
    if (img.src !== url.href || (!inline && !(local && url.origin === base.origin && url.origin === location.origin))) throw new DOMException('Image origin not permitted', 'SecurityError');
    // Redirects and external references can still taint. Probe a dedicated temporary pixel surface before accepting.
    if (img.naturalWidth * img.naturalHeight > MAX_PIXELS) throw new RangeError('Image exceeds canvas budget');
    const probe = document.createElement('canvas'); probe.width = probe.height = 1;
    try { const c = probe.getContext('2d')!; c.drawImage(img, 0, 0, 1, 1); c.getImageData(0, 0, 1, 1); }
    finally { probe.width = probe.height = 0; }
    return img;
  }
  rpc(node: Node, engine: any, request: string, lookup?: (id: number) => Node | undefined): string {
    try {
      if (node.ownerDocument !== engine.document) throw new Error('Canvas belongs to an inactive document');
      if (request.length > MAX_RPC) throw new RangeError('Canvas RPC exceeds transfer budget');
      const q = JSON.parse(request); const result = this.dispatch(node, engine, q, lookup);
      return JSON.stringify({ value: result });
    } catch (e: any) { return JSON.stringify({ error: String(e?.name ?? 'Error'), message: String(e?.message ?? e) }); }
  }
  private dispatch(node: Node, engine: any, q: any, lookup?: (id: number) => Node | undefined): any {
    if (q.op === 'size') return dimension(node, q.key === 'width' ? 'width' : 'height');
    if (q.op === 'resize') {
      if (q.key !== 'width' && q.key !== 'height') throw new TypeError('Invalid dimension');
      const n = Number(q.value), w = q.key === 'width' ? n : dimension(node, 'width'), h = q.key === 'height' ? n : dimension(node, 'height');
      const s = this.entries.get(node.uid), gl = this.glEntries.get(node.uid), gpu = this.gpuEntries.get(node.uid), old = s ?? gl ?? gpu;
      this.check(w, h, old ? old.canvas.width * old.canvas.height : 0);
      node.setAttribute(q.key, String(n)); if (s) this.resize(s, w, h, true); if (gl) gl.resize(w, h); if (gpu) this.gpu.resizeCanvas(gpu, w, h); engine.invalidate('layout'); return;
    }
    if (q.op === 'release') { const s = this.entries.get(node.uid); if (s) { surfaces.delete(node); s.canvas.width = s.canvas.height = 0; s.gradients.clear(); this.entries.delete(node.uid); requestCanvasPaint(engine, node); } return; }
    if (q.op === 'gpuOpen') {
      if (this.entries.has(node.uid) || this.glEntries.has(node.uid)) return null;
      const previous = this.gpuEntries.get(node.uid); if (previous) return previous.id;
      if (this.stats.contexts >= MAX_CONTEXTS || this.gpuEntries.size >= 2) throw new RangeError('WebGPU canvas budget');
      const w = dimension(node, 'width'), h = dimension(node, 'height'); this.check(w, h);
      const surface = this.gpu.openCanvas(node, w, h, () => requestCanvasPaint(engine, node));
      if (!surface) return null;
      this.gpuEntries.set(node.uid, surface); return surface.id;
    }
    if (q.op === 'glOpen') {
      if (this.entries.has(node.uid) || this.gpuEntries.has(node.uid) || !['webgl', 'webgl2'].includes(q.mode)) return null;
      const existing = this.glEntries.get(node.uid); if (existing) return existing.mode === q.mode ? existing.describe() : null;
      if (this.glEntries.size >= 4 || this.stats.contexts >= MAX_CONTEXTS) throw new RangeError('WebGL context budget');
      const w = dimension(node, 'width'), h = dimension(node, 'height'); this.check(w, h);
      const gl = GLSession.open(node, q.mode, w, h, q.options, () => requestCanvasPaint(engine, node));
      if (!gl) return null;
      this.glEntries.set(node.uid, gl); registerGL(node, gl); requestCanvasPaint(engine, node); return gl.describe();
    }
    const gl = this.glEntries.get(node.uid);
    if (q.op === 'glCall' || q.op === 'glLose' || q.op === 'glSize') {
      if (!gl) throw new TypeError('WebGL context is not active');
      const w = dimension(node, 'width'), h = dimension(node, 'height'); this.check(w, h, gl.canvas.width * gl.canvas.height);
      if (gl.canvas.width !== w || gl.canvas.height !== h) gl.resize(w, h);
      if (q.op === 'glSize') return q.key === 'width' ? gl.gl.drawingBufferWidth : gl.gl.drawingBufferHeight;
      if (q.op === 'glLose') { gl.lose(q.restore === true); return; }
      return gl.call(q.method, q.args);
    }
    if (q.op === 'export' && gl) { if (gl.canvas.width * gl.canvas.height > MAX_READ) throw new RangeError('Canvas export budget exceeded'); return gl.canvas.toDataURL('image/png'); }
    if (q.op === 'export' && this.gpuEntries.has(node.uid)) { const canvas = this.gpuEntries.get(node.uid)!.canvas; if (canvas.width * canvas.height > MAX_READ) throw new RangeError('Canvas export budget exceeded'); return canvas.toDataURL('image/png'); }
    if (q.op === 'open') { if (gl || this.gpuEntries.has(node.uid)) return false; this.open(node); requestCanvasPaint(engine, node); return true; }
    const s = this.entries.get(node.uid); if (!s) throw new Error('Canvas context is not active');
    this.resize(s, dimension(node, 'width'), dimension(node, 'height'));
    const second = Math.floor(performance.now() / 1000); if (s.second !== second) { s.second = second; s.ops = 0; }
    if (++s.ops > 12000) throw new RangeError('Canvas command rate exceeded');
    const c = s.ctx as any;
    if (q.op === 'get' && PROPS.has(q.key)) {
      const v = c[q.key]; if (typeof v !== 'object') return v;
      for (const [id, gradient] of s.gradients) if (v === gradient) return { gradient: id, pattern: s.patterns.has(id) };
      return null;
    }
    if (q.op === 'set' && PROPS.has(q.key)) {
      const v = q.value; if ((q.key === 'fillStyle' || q.key === 'strokeStyle') && v && typeof v === 'object') {
        const g = s.gradients.get(v.gradient); if (!g) throw new TypeError('Invalid gradient'); c[q.key] = g;
      } else { if (!scalar(v)) throw new TypeError('Invalid Canvas property'); if (q.key === 'shadowBlur' && Number(v) > 128) throw new RangeError('Canvas shadow blur budget exceeded'); c[q.key] = v; } return;
    }
    if (q.op === 'stop') {
      const g = s.gradients.get(q.id); if (!g || !('addColorStop' in g) || !scalar(q.offset) || typeof q.color !== 'string' || q.color.length > 256) throw new TypeError('Invalid color stop');
      if (++s.stops > 4096) throw new RangeError('Canvas gradient stop budget exceeded'); g.addColorStop(q.offset, q.color); return;
    }
    if (q.op === 'patternTransform') { const p = s.gradients.get(q.id); if (!p || !('setTransform' in p) || !Array.isArray(q.matrix) || q.matrix.length !== 6 || !q.matrix.every((v: unknown) => typeof v === 'number' && scalar(v))) throw new TypeError('Invalid pattern transform'); const [a,b,c,d,e,f] = q.matrix; p.setTransform({a,b,c,d,e,f}); return; }
    if (q.op === 'export') { if (s.canvas.width * s.canvas.height > MAX_READ) throw new RangeError('Canvas export budget exceeded'); return s.canvas.toDataURL('image/png'); }
    if (q.op !== 'call' || !METHODS.has(q.method) || !Array.isArray(q.args)) throw new TypeError('Unsupported Canvas command');
    const m = q.method, a = q.args;
    if (m === 'getImageData') {
      if (a.length !== 4 || !a.every((n: unknown) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7) || Math.abs(a[2]) > MAX_READ || Math.abs(a[3]) > MAX_READ || Math.abs(Math.trunc(a[2]) * Math.trunc(a[3])) > MAX_READ) throw new RangeError('Canvas readback budget exceeded');
      const p = c.getImageData(...a); return { width: p.width, height: p.height, data: Array.from(p.data) };
    }
    if (m === 'putImageData') {
      const [p, ...rest] = a; if (!p || !Number.isInteger(p.width) || !Number.isInteger(p.height) || p.width < 1 || p.height < 1 || p.width * p.height > MAX_READ || !Array.isArray(p.data) || p.data.length !== p.width * p.height * 4 || !p.data.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)) || !argsSafe(rest) || ![2, 6].includes(rest.length)) throw new TypeError('Invalid ImageData transfer');
      c.putImageData(new ImageData(Uint8ClampedArray.from(p.data), p.width, p.height), ...rest); requestCanvasPaint(engine, node); return;
    }
    if (m === 'drawImage' || m === 'createPattern') {
      const [id, ...rest] = a;
      if (!argsSafe(rest)) throw new TypeError('Invalid image arguments');
      const source = this.source(id, engine, lookup);
      if (m === 'drawImage') {
        if (![2, 4, 8].includes(rest.length)) throw new TypeError('Invalid drawImage arguments');
        c.drawImage(source, ...rest); requestCanvasPaint(engine, node); return;
      }
      if (rest.length !== 1 || ![null, '', 'repeat', 'repeat-x', 'repeat-y', 'no-repeat'].includes(rest[0])) throw new TypeError('Invalid pattern repetition');
      if (s.gradients.size >= 128) throw new RangeError('Canvas paint object budget exceeded');
      const image = source as HTMLCanvasElement | HTMLImageElement;
      const area = ('naturalWidth' in image ? image.naturalWidth * image.naturalHeight : image.width * image.height);
      if (area + this.patternPixels + this.stats.pixels > TOTAL_PIXELS || s.patterns.size >= 16) throw new RangeError('Canvas pattern pixel budget exceeded');
      const pattern = c.createPattern(source, rest[0]); if (!pattern) return null;
      this.patternPixels += area;
      const key = s.next++; s.gradients.set(key, pattern); s.patterns.add(key); return { gradient: key, pattern: true };
    }
    if (['fill','stroke','clip','isPointInPath','isPointInStroke'].includes(m) && a[0] && typeof a[0] === 'object' && !Array.isArray(a[0])) {
      const descriptor = a.shift(); const rest = a;
      if (!argsSafe(rest)) throw new TypeError('Invalid path arguments');
      const path = decodePath(descriptor);
      if (m === 'clip' && ++s.clips > 4096) throw new RangeError('Canvas clip budget exceeded');
      const result = c[m](path, ...rest); if (DRAW.has(m)) requestCanvasPaint(engine, node); return result;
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
    if (DRAW.has(m)) requestCanvasPaint(engine, node);
    if (m === 'getTransform') return { a: v.a, b: v.b, c: v.c, d: v.d, e: v.e, f: v.f };
    if (m === 'measureText') return { width: v.width, actualBoundingBoxLeft: v.actualBoundingBoxLeft, actualBoundingBoxRight: v.actualBoundingBoxRight, actualBoundingBoxAscent: v.actualBoundingBoxAscent, actualBoundingBoxDescent: v.actualBoundingBoxDescent };
    return v;
  }
}

// Path descriptors contain only bounded, validated commands; no native Path2D crosses the VM.
function decodePath(d: any, budget = {remaining: 1024, depth: 0}): Path2D {
  if (!d || !Array.isArray(d.commands) || d.commands.length > 1024 || typeof d.svg !== 'string' || d.svg.length > 8192) throw new TypeError('Invalid Path2D descriptor');
  if (budget.depth > 8) throw new RangeError('Path2D nesting budget');
  const p = new Path2D(d.svg);
  for (const item of d.commands) {
    if (--budget.remaining < 0 || !Array.isArray(item)) throw new RangeError('Path2D command budget');
    if (item[0] === 'addPath') {
      const matrix = item[2]; if (!Array.isArray(matrix) || matrix.length !== 6 || !matrix.every(v => typeof v === 'number' && scalar(v))) throw new TypeError('Invalid Path2D matrix');
      const [a,b,c,d,e,f] = matrix; budget.depth++; const source = decodePath(item[1],budget); budget.depth--; p.addPath(source,{a,b,c,d,e,f}); continue;
    }
    if (!PATH.has(item[0]) || !argsSafe(item.slice(1))) throw new TypeError('Invalid Path2D command');
    (p as any)[item[0]](...item.slice(1));
  }
  return p;
}
// Guest-only classes share private identity maps. The installer receives per-node capabilities, never native objects.
const GUEST = `(function() {
  const paths = new WeakMap(), bitmaps = new WeakMap(), offscreens = new WeakMap(), release = new WeakMap(), owners = new WeakMap();
  class Path2D {
    constructor(source) { const old=paths.get(source); if(source!==undefined&&!old&&typeof source!=='string')throw new TypeError('Path2D source'); const svg=old?old.svg:String(source??''); if(svg.length>8192)throw new RangeError('Path2D SVG budget');paths.set(this,{svg,commands:old?JSON.parse(JSON.stringify(old.commands)):[]}); }
  }
  for(const method of 'closePath moveTo lineTo rect roundRect arc ellipse arcTo quadraticCurveTo bezierCurveTo'.split(' ')) Path2D.prototype[method]=function(...args){const p=paths.get(this);if(!p)throw new TypeError('Invalid Path2D');if(p.commands.length>=1024)throw new RangeError('Path2D command budget');p.commands.push([method,...args.map(v=>Array.isArray(v)?v.map(Number):Number(v))]);};
  Path2D.prototype.addPath=function(other,m={}){const p=paths.get(this),source=paths.get(other);if(!p||!source)throw new TypeError('Invalid Path2D');if(p.commands.length>=1024)throw new RangeError('Path2D command budget');const clone=JSON.stringify(source);if(clone.length>131072)throw new RangeError('Path2D copy budget');p.commands.push(['addPath',JSON.parse(clone),[m.a??m.m11??1,m.b??m.m12??0,m.c??m.m21??0,m.d??m.m22??1,m.e??m.m41??0,m.f??m.m42??0].map(Number)]);};
  class ImageData {
    constructor(a,b,c){let w,h,data;if(a instanceof Uint8ClampedArray){w=Number(b);h=c===undefined?a.length/(4*w):Number(c);data=a;}else{w=Number(a);h=Number(b);}if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>131072)throw new RangeError('ImageData dimensions');if(data&&data.length!==w*h*4)throw new RangeError('ImageData length');Object.defineProperties(this,{width:{value:w,enumerable:true},height:{value:h,enumerable:true},data:{value:data??new Uint8ClampedArray(w*h*4),enumerable:true},colorSpace:{value:'srgb'}});}
  }
  const sourceCanvas = source=>{if(bitmaps.has(source)){const b=bitmaps.get(source);if(!b.canvas){const e=new Error('ImageBitmap closed');e.name='InvalidStateError';throw e;}return b.canvas;}return offscreens.get(source)??source;};
  const makeCanvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
  class OffscreenCanvas {
    constructor(w,h){const c=makeCanvas(w,h);offscreens.set(this,c);owners.set(c,this);}
    get width(){return offscreens.get(this).width;}set width(v){offscreens.get(this).width=v;}
    get height(){return offscreens.get(this).height;}set height(v){offscreens.get(this).height=v;}
    getContext(type,options){return offscreens.get(this).getContext(type,options);}
    transferToImageBitmap(){const c=offscreens.get(this);const result=snapshot(this,[]);c.width=c.width;return result;}
  }
  const token={}; class ImageBitmap {
    constructor(secret,c){if(secret!==token)throw new TypeError('Illegal constructor');bitmaps.set(this,{canvas:c});}
    get width(){return bitmaps.get(this).canvas?.width??0;}get height(){return bitmaps.get(this).canvas?.height??0;}
    close(){const b=bitmaps.get(this);if(b.canvas){release.get(b.canvas)?.();b.canvas=null;}}
  }
  function snapshot(source,args){if(args.length!==0&&args.length!==4)throw new TypeError('Unsupported createImageBitmap overload');const s=sourceCanvas(source);if(!s)throw new TypeError('Invalid bitmap source');let [x,y,w,h]=args.length?args.map(Number):[0,0,s.naturalWidth??s.width,s.naturalHeight??s.height];if(![x,y,w,h].every(Number.isFinite)||!w||!h)throw new RangeError('Invalid bitmap rectangle');if(w<0){x+=w;w=-w;}if(h<0){y+=h;h=-h;}const c=makeCanvas(Math.trunc(w),Math.trunc(h));try{c.getContext('2d').drawImage(s,x,y,w,h,0,0,w,h);return new ImageBitmap(token,c);}catch(e){release.get(c)?.();throw e;}}
  const glRefs=new WeakMap();
  function createGL(canvas,rpc,description){
    const gl={},refs=new Map();
    const unwrap=v=>{if(glRefs.has(v)){const r=glRefs.get(v);if(r.owner!==gl)throw new TypeError('Foreign WebGL object');return {ref:r.id};}if(ArrayBuffer.isView(v)&&!(v instanceof DataView)){if(v.length>524288)throw new RangeError('WebGL transfer budget');return {type:v.constructor.name,data:Array.from(v)};}if(v&&typeof v==='object'&&!Array.isArray(v))throw new TypeError('Unrecognized WebGL argument object');return v;};
    const wrap=v=>{if(v&&typeof v.ref==='number'){if(!refs.has(v.ref)){const o=Object.freeze({});refs.set(v.ref,o);glRefs.set(o,{owner:gl,id:v.ref});}return refs.get(v.ref);}return v;};
    for(const [k,v]of Object.entries(description.constants))Object.defineProperty(gl,k,{value:v,enumerable:true});
    Object.defineProperties(gl,{canvas:{get(){return owners.get(canvas)??canvas;}},drawingBufferWidth:{get(){return rpc({op:'glSize',key:'width'});}},drawingBufferHeight:{get(){return rpc({op:'glSize',key:'height'});}}});
    for(const m of description.methods)Object.defineProperty(gl,m,{value:function(...args){if(m==='readPixels'){const target=args[6];if(!(target instanceof Uint8Array)||args.length!==7)throw new TypeError('Expected Uint8Array readback');const bytes=rpc({op:'glCall',method:m,args:[...args.slice(0,6),target.length]});target.set(bytes);return;}const v=rpc({op:'glCall',method:m,args:args.map(unwrap)});if(m==='getExtension'&&v?.extension==='WEBGL_lose_context')return {loseContext(){rpc({op:'glLose',restore:false});},restoreContext(){rpc({op:'glLose',restore:true});}};return wrap(v);}});
    return gl;
  }
  Object.assign(globalThis,{Path2D,ImageData,OffscreenCanvas,ImageBitmap,createImageBitmap:(source,...args)=>Promise.resolve().then(()=>snapshot(source,args))});
  return function(canvas, send, methods, props, gpuFactory) {
    const rpc = q => { const r = JSON.parse(send(JSON.stringify(q))); if (r.error) { const E = r.error === 'RangeError' ? RangeError : r.error === 'TypeError' ? TypeError : Error; const e = new E(r.message); e.name = r.error; throw e; } return r.value; };
    const gradients = new Map(), gradientIds = new WeakMap();
    function gradient(id,pattern) { if (!gradients.has(id)) { const g = pattern?{setTransform(m={}){rpc({op:'patternTransform',id,matrix:[m.a??m.m11??1,m.b??m.m12??0,m.c??m.m21??0,m.d??m.m22??1,m.e??m.m41??0,m.f??m.m42??0].map(Number)});}}:{ addColorStop(offset,color) { rpc({op:'stop',id,offset:Number(offset),color:String(color)}); } }; gradients.set(id,g); gradientIds.set(g,id); } return gradients.get(id); }
    let context,mode;
    release.set(canvas,()=>rpc({op:'release'}));
    for (const key of ['width','height']) Object.defineProperty(canvas,key,{enumerable:true,get(){return rpc({op:'size',key});},set(value){rpc({op:'resize',key,value:Number(value) >>> 0});}});
    canvas.getContext = function(type,options) { type=String(type);if(type==='experimental-webgl')type='webgl';if(context)return type===mode?context:null;if(type==='webgpu'){if(typeof gpuFactory!=='function')return null;const ref=rpc({op:'gpuOpen'});if(!ref)return null;mode=type;context=gpuFactory(canvas,ref);return context;}if(type==='webgl'||type==='webgl2'){const desc=rpc({op:'glOpen',mode:type,options});if(!desc)return null;mode=type;context=createGL(canvas,rpc,desc);return context;}if(type!=='2d'||!rpc({op:'open'}))return null;mode='2d';context = {}; Object.defineProperty(context,'canvas',{get(){return owners.get(canvas)??canvas;}});
      for(const key of props.split(' ')) Object.defineProperty(context,key,{enumerable:true,get(){const v=rpc({op:'get',key});return v && v.gradient ? gradient(v.gradient,v.pattern) : v;},set(value){rpc({op:'set',key,value:gradientIds.has(value)?{gradient:gradientIds.get(value)}:value});}});
      for(const method of methods.split(' ')) context[method]=function(...args){if(method==='drawImage'||method==='createPattern') args[0]=sourceCanvas(args[0])?.__uid__; if(paths.has(args[0]))args[0]=paths.get(args[0]); if(method==='putImageData'){const p=args[0]; if(!(p instanceof ImageData)||p.data.length>524288) throw new TypeError('Invalid ImageData'); args[0]={width:p.width,height:p.height,data:Array.from(p.data)};} const v=rpc({op:'call',method,args}); if(method==='getImageData') return new ImageData(new Uint8ClampedArray(v.data),v.width,v.height); return v && v.gradient ? gradient(v.gradient,v.pattern) : v;};
      context.createImageData=function(w,h){if(w instanceof ImageData){h=w.height;w=w.width;}return new ImageData(Math.abs(Math.trunc(Number(w))),Math.abs(Math.trunc(Number(h))));}; return context;
    };
    canvas.toDataURL=function(){if(!context)rpc({op:'open'});return rpc({op:'export'});};
  };
})()`;

export function installCanvasGlobals(ctx: QuickJSContext) {
  const factory = ctx.unwrapResult(ctx.evalCode(GUEST, '<canvas-globals>'));
  // Non-writable factory is guest-only and cannot access any capability not explicitly supplied.
  ctx.defineProp(ctx.global, '__auroraCanvasFactory', { value: factory, configurable: false, enumerable: false }); factory.dispose();
}
export function bindPageCanvas(ctx: QuickJSContext, obj: QuickJSHandle, node: Node, engine: any, registry: CanvasRegistry, lookup?: (id: number) => Node | undefined, gpuFactory?: QuickJSHandle) {
  let factory = ctx.getProp(ctx.global, '__auroraCanvasFactory');
  if (ctx.typeof(factory) !== 'function') { factory.dispose(); installCanvasGlobals(ctx); factory = ctx.getProp(ctx.global, '__auroraCanvasFactory'); }
  const send = ctx.newFunction('canvasRPC', arg => ctx.newString(registry.rpc(node, engine, ctx.getString(arg), lookup)));
  const methods = ctx.newString([...METHODS].join(' ')), props = ctx.newString([...PROPS].join(' '));
  try { ctx.unwrapResult(ctx.callFunction(factory, ctx.undefined, [obj, send, methods, props, gpuFactory ?? ctx.undefined])).dispose(); }
  finally { factory.dispose(); send.dispose(); methods.dispose(); props.dispose(); }
}
