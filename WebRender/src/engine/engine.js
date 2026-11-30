import { parseDocument, walk } from './dom.js';
import { StyleEngine } from './css/style.js';
import { LayoutEngine } from './layout.js';
import { PaintEngine } from './paint.js';
import { AnimationEngine } from './animation.js';
import { ResourceManager } from './resources.js';
import { JavaScriptRuntime } from './runtime.js';
import { EventSystem } from './events.js';

export class RenderEngine {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d', { alpha: true });
    this.measurementContext = document.createElement('canvas').getContext('2d');
    this.viewport = { width: options.width || 1280, height: options.height || 800 };
    this.dpr = options.dpr || Math.min(globalThis.devicePixelRatio || 1, 2);
    this.documentURL = options.url || new URL('target.html', location.href).href;
    this.environment = { media: 'screen', pointer: 'fine', hover: 'hover', colorScheme: 'light', reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches };
    this.logs = [];
    this.onLog = options.onLog || (() => {});
    this.onReady = options.onReady || (() => {});
    this.onSelection = options.onSelection || (() => {});
    this.dirty = true;
    this.loading = false;
    this.frameId = null;
    this.runtime = null;
    this.hoveredElement = null;
    this.windowTarget = null;
    this.events = new EventSystem(this, canvas);
    this.resize(this.viewport.width, this.viewport.height, this.dpr, false);
    this.startLoop();
  }

  async load(url = this.documentURL, baseURL = null) {
    this.loading = true;
    this.documentURL = new URL(url, location.href).href;
    this.baseURL = baseURL || this.documentURL;
    this.resources = new ResourceManager(this.baseURL, (type, message) => this.consoleMessage(type, message));
    this.runtime?.dispose();
    this.runtime = null;
    this.logs = [];
    this.scrollX = 0;
    this.scrollY = 0;
    try {
      const html = await this.resources.fetchText(this.documentURL);
      const document = parseDocument(html);
      document._locationHash = '';
      document.readyState = 'loading';
      document.onMutation = () => { this.runtime?.indexNodes(); this.invalidate(); };
      document._dispatchEvent = (event, target) => this.dispatchNative(event, target);
      this.document = document;
      this.styleEngine = new StyleEngine(document, this.viewport, this.environment);
      this.animation = new AnimationEngine(this.styleEngine, this.environment);
      this.layout = new LayoutEngine(document, this.viewport, this.resources, this.measurementContext);
      this.layout.scrollX = 0;
      this.layout.scrollY = 0;
      this.layout.dpr = this.dpr;
      this.paint = new PaintEngine(this.context, this.resources);
      this.styleEngine.rebuild();
      await this.loadResources();
      this.styleEngine.rebuild();
      this.layout.compute(this.styleEngine);
      this.paint.render(this.layout);
      this.windowTarget = document;
      this.runtime = await JavaScriptRuntime.create(this);
      await this.executeScripts();
      document.readyState = 'complete';
      document.currentScript = null;
      this.runtime.dispatchEvent('DOMContentLoaded', document, { bubbles: true, cancelable: true });
      this.runtime.dispatchEvent('load', document, { bubbles: false, cancelable: true });
      this.invalidate();
      this.loading = false;
      this.onReady(this);
    } catch (error) {
      this.loading = false;
      this.consoleMessage('error', `Carga del documento: ${error.message}`);
      this.onReady(this, error);
      throw error;
    }
  }

  async loadResources() {
    const elements = [];
    walk(this.document, (node) => { if (node.nodeType === 1) elements.push(node); });
    await this.resources.loadImages(elements.filter((element) => element.localName === 'img'));
    await this.resources.loadStylesheets(this.styleEngine, elements.filter((element) => element.localName === 'link'));
    this.styleEngine.rebuild();
    await this.resources.loadFonts(this.styleEngine.fontFaces);
    const backgroundImages = [];
    for (const element of elements) {
      const value = element.computedStyle?.['background-image'] || '';
      const match = /url\(['"]?([^'")]+)['"]?\)/.exec(value);
      if (match) backgroundImages.push({ getAttribute: (name) => name === 'src' ? match[1] : null });
    }
    await this.resources.loadImages(backgroundImages);
  }

  async executeScripts() {
    const scripts = this.document.querySelectorAll('script');
    for (const script of scripts) {
      const type = (script.getAttribute('type') || '').toLowerCase();
      const src = script.getAttribute('src');
      if (src && (src.includes('/@vite/') || src.includes('/@id/'))) continue;
      if (type && !['text/javascript', 'application/javascript', 'module'].includes(type)) continue;
      if (type === 'module') this.consoleMessage('warn', `Los módulos ECMAScript aún no se resuelven como grafos: ${src || '<inline>'}`);
      let code = script.textContent;
      this.document.currentScript = script;
      if (src) {
        try { code = await this.resources.fetchText(src); }
        catch (error) { this.consoleMessage('error', `Script ${src}: ${error.message}`); continue; }
      }
      if (code.trim()) this.runtime.execute(code, src || `<script:${script._id}>`);
    }
    this.document.currentScript = null;
  }

  reload() { return this.load(this.documentURL, this.baseURL); }

  resize(width, height, dpr = this.dpr, rebuild = true) {
    this.viewport.width = Math.max(240, Math.round(width));
    this.viewport.height = Math.max(240, Math.round(height));
    this.dpr = Math.max(1, Math.min(dpr || 1, 3));
    this.canvas.width = Math.round(this.viewport.width * this.dpr);
    this.canvas.height = Math.round(this.viewport.height * this.dpr);
    this.canvas.style.width = `${this.viewport.width}px`;
    this.canvas.style.height = `${this.viewport.height}px`;
    if (this.layout) {
      this.layout.viewport = this.viewport;
      this.layout.dpr = this.dpr;
      this.layout.scrollX = this.scrollX || 0;
      this.layout.scrollY = this.scrollY || 0;
    }
    if (this.styleEngine) this.styleEngine.viewport = this.viewport;
    if (rebuild) this.invalidate();
  }

  invalidate() {
    this.dirty = true;
  }

  startLoop() {
    const frame = (time) => {
      this.frameId = requestAnimationFrame(frame);
      const frameStart = performance.now();
      this.runtime?.runAnimationFrame(time);
      if (this.dirty && this.document && this.styleEngine) {
        this.dirty = false;
        this.animation.beginUpdate();
        this.styleEngine.rebuild();
        this.animation.afterUpdate(time);
        this.layout.compute(this.styleEngine);
        const images = [];
        walk(this.document, (node) => { if (node.nodeType === 1 && node.localName === 'img' && node.getAttribute('src') && !this.resources.images.has(node.getAttribute('src'))) images.push(node); });
        if (images.length) this.resources.loadImages(images).then(() => { this.dirty = true; });
      }
      if (this.layout?.rootBox && this.paint) {
        this.layout.scrollX = this.scrollX || 0;
        this.layout.scrollY = this.scrollY || 0;
        this.animation.apply(this.layout, time);
        this.paint.render(this.layout, time);
      }
      this.lastRenderDuration = performance.now() - frameStart;
    };
    this.frameId = requestAnimationFrame(frame);
  }

  scrollTo(x, y) {
    const maxX = Math.max(0, (this.layout?.scrollWidth || this.viewport.width) - this.viewport.width);
    const maxY = Math.max(0, (this.layout?.scrollHeight || this.viewport.height) - this.viewport.height);
    this.scrollX = Math.max(0, Math.min(x, maxX));
    this.scrollY = Math.max(0, Math.min(y, maxY));
    if (this.layout) { this.layout.scrollX = this.scrollX; this.layout.scrollY = this.scrollY; }
  }

  focusElement(element) {
    if (this.events) this.events.focus(element);
    else if (this.document) this.document.activeElement = element;
  }

  activateElement(element) {
    if (this.events) return this.events.activate(element);
    return this.runtime?.dispatchEvent('click', element, { bubbles: true, cancelable: true }) || {};
  }

  consoleMessage(type, message) {
    const entry = { type, message: String(message), time: new Date().toLocaleTimeString() };
    this.logs.push(entry);
    if (this.logs.length > 500) this.logs.shift();
    this.onLog(entry, this.logs);
  }

  dispatchNative(event, target) {
    const path = [];
    for (let current = target; current; current = current.parentNode) path.push(current);
    event.target = target;
    const invoke = (node, capture) => {
      event.currentTarget = node;
      const listeners = [...(node._listeners.get(event.type) || [])];
      for (const listener of listeners) {
        if (Boolean(listener.options.capture) !== capture) continue;
        if (listener.options.once) node.removeEventListener(event.type, listener.callback, { capture });
        listener.callback.call(node, event);
        if (event._propagationStopped) return false;
      }
      return true;
    };
    for (let index = path.length - 1; index > 0; index--) if (!invoke(path[index], true)) return !event.defaultPrevented;
    if (!invoke(target, true)) return !event.defaultPrevented;
    if (event.bubbles === false) { invoke(target, false); return !event.defaultPrevented; }
    for (const current of path) if (!invoke(current, false)) break;
    return !event.defaultPrevented;
  }

  selectElement(element) { this.onSelection(element, this); }

  dispose() {
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.runtime?.dispose();
    this.runtime = null;
  }
}
