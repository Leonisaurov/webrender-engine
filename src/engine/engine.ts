// RenderEngine — orquestador: carga documentos, calcula estilos (con pseudo-
// elementos), ejecuta layout, aplica animaciones, pinta y gestiona eventos.
// Es la API que consume la interfaz del renderizador (Página A).

import { Document, Element, elementWithStyle, DomNode, Text } from './dom/nodes';
import { HTMLParser, serializeNode } from './html/parser';
import { parseStylesheet, StyleSheet, FontFaceRule, KeyframesRule } from './css/parser';
import { StyleEngine, ComputedStyle, evaluateMediaConditionString, evaluateMediaQuerySyntax, INITIAL_VALUES } from './css/cascade';
import { UA_CSS_NORMALIZED } from './css/uasheet';
import { LayoutEngine } from './layout/layout';
import { createFlexLayout } from './layout/flexbox';
import { createGridLayout } from './layout/grid';
import { createTableLayout } from './layout/table';
import { installReplacedLayout } from './layout/replaced';
import { Box } from './layout/box';
import { PaintEngine } from './paint/painter';
import { InputController } from './events/input';
import { EngineEvent, dispatchEvent } from './events/events';
import { ResourceLoader } from './resources/resources';
import { AnimationEngine, parseDuration } from './animation/animation';
import { ScriptRuntime } from './js/runtime';
import { isFocusable } from './events/events';

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  viewport: { width: number; height: number };
  dpr?: number;
}

export interface ConsoleEntry {
  level: 'log' | 'info' | 'warn' | 'error';
  parts: any[];
  source: 'page' | 'engine';
  time: number;
}

export class RenderEngine {
  canvas: HTMLCanvasElement;
  ctx2d: CanvasRenderingContext2D;
  dpr: number;
  viewport: { width: number; height: number };
  document: Document | null = null;
  rootBox: Box | null = null;
  documentHeight = 0;
  documentWidth = 0;
  rootScroll = { x: 0, y: 0 };
  styleSheets: StyleSheet[] = [];
  uaSheet: StyleSheet;
  styleEngine: StyleEngine;
  layoutEngine: LayoutEngine;
  paintEngine: PaintEngine | null = null;
  animationEngine: AnimationEngine;
  resources: ResourceLoader;
  scriptRuntime: ScriptRuntime | null = null;
  input: InputController | null = null;
  events: InputController | null = null;
  focusedElement: Element | null = null;
  inspectMode = false;
  highlightElement: Element | null = null;
  currentUrl = 'about:blank';
  baseUrl = '';
  consoleEntries: ConsoleEntry[] = [];
  ready = false;
  loadError: string | null = null;
  status = '';
  private styleVersion = 0;
  private fullCascade = true; // invalidate('style') fuerza recascada completa
  /** >0 durante mutaciones multi-op (textContent/innerHTML): suprime
   * invalidaciones intermedias; una única al final. */
  invalidateGuard = 0;
  private listeners = new Map<string, Set<(data: any) => void>>();
  private dirtyStyle = false;
  private dirtyLayout = false;
  private dirtyPaint = false;
  private rafCallbacks = new Map<number, (t: number) => void>();
  private rafSeq = 1;
  private timers = new Map<number, any>();
  private timerSeq = 1;
  private smoothScroll: { fromY: number; toY: number; fromX: number; toX: number; start: number; duration: number } | null = null;
  private lastFrameTime = 0;
  private running = false;
  private styleSnapshotPending = false;
  fps = 0;
  private frameCount = 0;
  private fpsTime = 0;

  /** Propiedades animables que NO afectan al layout (solo repintado). */
  private static PAINT_ONLY_ANIM_PROPS = new Set([
    'opacity', 'color', 'background-color', 'border-top-color', 'border-right-color',
    'border-bottom-color', 'border-left-color', 'outline-color',
    'box-shadow', 'text-shadow', 'transform',
  ]);

  constructor(opts: EngineOptions) {
    this.canvas = opts.canvas;
    this.viewport = { ...opts.viewport };
    this.dpr = opts.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const ctx = this.canvas.getContext('2d')!;
    this.ctx2d = ctx;
    this.uaSheet = parseStylesheet(UA_CSS_NORMALIZED, null);
    this.layoutEngine = new LayoutEngine(this.viewport);
    this.styleEngine = new StyleEngine({
      viewport: this.viewport,
      rootFontSize: 16,
      sheets: this.styleSheets,
      uaSheet: this.uaSheet,
      mediaActive: (c) => evaluateMediaQuerySyntax(c, this.viewport),
    });
    this.animationEngine = new AnimationEngine();
    this.animationEngine.engine = this;
    this.resources = new ResourceLoader();
    this.resources.engine = this;
    // cuando una imagen termina de cargar el documento debe re-layoutarse
    // (el tamaño intrínseco modifica el flujo, como en un navegador real)
    this.resources.onImageSettled = () => this.invalidate('layout');
    this.layoutEngine._flexImpl = createFlexLayout(this.layoutEngine);
    this.layoutEngine._gridImpl = createGridLayout(this.layoutEngine);
    this.layoutEngine._tableImpl = createTableLayout(this.layoutEngine);
    installReplacedLayout(this.layoutEngine);
    this.paintEngine = new PaintEngine(ctx, (url: string) =>
      this.resources.getCachedImage(this.resources.resolveUrl(url, this.baseUrl || '/')));
    // Autocuración en layout: si un elemento llega sin computed (carrera entre
    // la invalidación acotada y el frame), el layout lo resuelve en vez de
    // saltarlo (evita colapso del documento).
    this.layoutEngine.resolveMissingStyle = (el: Element) => {
      const parent = el.parentElement;
      const parentCs = (parent?._computedStyle as ComputedStyle) ?? null;
      const cs = this.styleEngine.computeStyle(el, parentCs);
      cs.viewportRef = this.viewport;
      cs.rootFontSizeRef = (this.styleEngine.ctx as any).rootFontSize ?? 16;
      el._computedStyle = cs;
      (el as any)._styleVersion = this.styleVersion;
    };
    // Dimensionar el canvas según el viewport y dpr del motor
    this.canvas.width = Math.round(this.viewport.width * this.dpr);
    this.canvas.height = Math.round(this.viewport.height * this.dpr);
    this.layoutEngine.onWarning = (msg) => this.log(`[layout] ${msg}`, 'warn', 'engine');
    // conexión de módulos
    (this.layoutEngine as any).viewportRef = this.viewport;
    this.animationEngine.engine = this;
    this.connectModules();
  }

  private connectModules() {
    // layout ↔ engine
    (this.layoutEngine as any).engine = this;
  }

  // -----------------------------------------------------------------------
  // API de eventos para la UI
  // -----------------------------------------------------------------------
  on(event: string, fn: (data: any) => void): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }
  emit(event: string, data?: any) {
    for (const fn of this.listeners.get(event) ?? []) {
      try { fn(data); } catch { /* noop */ }
    }
  }

  log(message: any, level: 'log' | 'info' | 'warn' | 'error' = 'log', source: 'page' | 'engine' = 'page') {
    const entry: ConsoleEntry = {
      level,
      parts: Array.isArray(message) ? message : [message],
      source,
      time: Date.now(),
    };
    this.consoleEntries.push(entry);
    if (this.consoleEntries.length > 500) this.consoleEntries.shift();
    this.emit('console', entry);
  }

  reportError(err: any, source: string) {
    const message = err?.message ?? String(err);
    const firstStack = String(err?.stack ?? '').split('\n').slice(0, 4).join('\n');
    this.log(`[${source}] ${message}${firstStack ? '\n' + firstStack : ''}`, 'error', 'page');
    if (this.document) {
      const errorEvent = new EngineEvent('error', { bubbles: true });
      dispatchEvent(this.document.documentElement ?? this.document, errorEvent);
    }
  }

  // -----------------------------------------------------------------------
  // Carga de documentos
  // -----------------------------------------------------------------------
  async loadUrl(url: string): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} al cargar ${url}`);
      const text = await res.text();
      await this.loadDocument(text, url);
    } catch (err: any) {
      this.loadError = `No se pudo cargar el documento: ${err.message}`;
      this.log(this.loadError, 'error', 'engine');
      if (err?.stack) this.log(String(err.stack).split('\n').slice(0, 40).join('\n'), 'error', 'engine');
      this.emit('load-error', this.loadError);
    }
  }

  async loadDocument(html: string, url: string = 'about:blank'): Promise<void> {
    this.ready = false;
    this.currentUrl = url;
    this.baseUrl = url;
    this.rootScroll = { x: 0, y: 0 };
    this.consoleEntries = [];
    this.focusedElement = null;
    this.animationEngine.clearAll();
    this.dirtyStyle = this.dirtyLayout = this.dirtyPaint = true;
    this.status = 'parseando';

    // 1. Parse HTML
    console.log('[aurora] fase: parse');
    const parser = HTMLParser.parseDocument(html);
    this.document = parser.getDocument();
    console.log('[aurora] parse ok, scripts:', parser.scripts.length);
    this.document._engine = this;
    for (const e of parser.errors.slice(0, 10)) {
      this.log(`[parser] ${e}`, 'warn', 'engine');
    }
    this.emit('dom-changed', null);

    // 2. Hojas de estilo: <link rel=stylesheet> + <style> inline
    // IMPORTANTE: vaciar in-place para conservar la referencia del StyleEngine
    console.log('[aurora] fase: stylesheets');
    this.styleSheets.length = 0;
    const linkJobs: Promise<void>[] = [];
    const links = this.document.getElementsByTagName('link');
    for (const link of links) {
      if ((link.getAttribute('rel') ?? '').toLowerCase().includes('stylesheet')) {
        const href = link.getAttribute('href');
        if (href) {
          const resolved = this.resources.resolveUrl(href, url);
          linkJobs.push(
            this.resources.loadStylesheetText(resolved).then((text) => {
              if (text) {
                const sheet = parseStylesheet(text, resolved);
                this.styleSheets.push(sheet);
              } else {
                this.log(`[css] no se pudo cargar ${href}`, 'warn', 'engine');
              }
            }),
          );
        }
      }
    }
    for (const style of this.document.getElementsByTagName('style')) {
      this.styleSheets.push(parseStylesheet(style.textContent ?? '', url));
    }
    await Promise.all(linkJobs);
    // orden original: links primero (el orden de aparición importa)
    // (los push ocurrieron async; reordenar por orden de documento)
    this.styleSheets.sort((a, b) => {
      const ai = links.findIndex(l => l.getAttribute('href') && this.resources.resolveUrl(l.getAttribute('href')!, url) === a.url);
      const bi = links.findIndex(l => l.getAttribute('href') && this.resources.resolveUrl(l.getAttribute('href')!, url) === b.url);
      const av = ai < 0 ? 9999 : ai;
      const bv = bi < 0 ? 9999 : bi;
      return av - bv;
    });

    console.log('[aurora] stylesheets ok:', this.styleSheets.length);
    // 3. Fuentes @font-face
    const fontRules: FontFaceRule[] = [];
    for (const sheet of this.styleSheets) {
      for (const rule of sheet.rules) {
        if ('family' in rule) fontRules.push(rule as FontFaceRule);
      }
    }
    this.status = 'cargando fuentes';
    await this.resources.loadFontFaces(fontRules, url, (msg) => this.log(msg, 'warn', 'engine'));

    // 4. Estilos + layout + primer paint
    console.log('[aurora] fuentes ok');
    this.status = 'calculando estilos';
    this.computeAllStyles();
    console.log('[aurora] estilos ok');
    this.status = 'calculando layout';
    this.layoutDocument();
    console.log('[aurora] layout ok, docH=', Math.round(this.documentHeight));
    this.status = 'pintando';
    this.paint();
    console.log('[aurora] paint ok');

    // 5. Scripts
    console.log('[aurora] fase: scripts');
    const scripts = this.document.getElementsByTagName('script');
    this.status = 'ejecutando scripts';
    if (!this.scriptRuntime) {
      this.scriptRuntime = await ScriptRuntime.create(this);
      this.scriptRuntime.consoleSink = (level, parts) => this.log(parts, level as any, 'page');
      this.scriptRuntime.onError = (err, src) => this.reportError(err, src);
    }
    for (const script of scripts) {
      const type = (script.getAttribute('type') ?? '').toLowerCase();
      if (type && !['text/javascript', 'application/javascript', 'module', ''].includes(type)) continue;
      const src = script.getAttribute('src');
      if (src) {
        const resolved = this.resources.resolveUrl(src, url);
        try {
          const res = await fetch(resolved);
          const code = await res.text();
          this.runScript(code, resolved, type === 'module');
        } catch (err: any) {
          this.log(`[js] fallo al cargar script ${src}: ${err.message}`, 'error', 'engine');
        }
      } else {
        this.runScript(script.textContent ?? '', url, type === 'module');
      }
    }

    // 6. DOMContentLoaded
    this.document.readyState = 'interactive';
    const dclEvent = new EngineEvent('DOMContentLoaded', { bubbles: true });
    dispatchEvent(this.document, dclEvent);
    this.scriptRuntime?.fireWindowEvent(dclEvent);

    // 7. Imágenes (async; cada carga invalida el layout)
    this.resources.loadDocumentImages(this.document, url).then(() => {
      this.invalidate('layout');
      this.document!.readyState = 'complete';
      const loadEvent = new EngineEvent('load', { bubbles: true });
      dispatchEvent(this.document!, loadEvent);
      this.scriptRuntime?.fireWindowEvent(loadEvent);
      this.emit('resources-loaded', null);
    });

    this.ready = true;
    this.status = 'listo';
    // Registrar animaciones CSS (keyframes) ahora que hay estilos
    this.animationEngine.syncAnimations(this.collectElements(), performance.now());
    this.invalidate('style');
    this.emit('ready', null);
    this.emit('status-changed', this.status);
    this.emit('dom-changed', null);
    this.ensureLoop();
    this.input = this.input ?? new InputController(this.canvas, this);
    this.events = this.input;
  }

  runScript(code: string, filename: string, isModule: boolean) {
    if (!this.scriptRuntime) return;
    if (isModule) {
      this.scriptRuntime.evalModule(code, filename);
    } else {
      this.scriptRuntime.evalScript(code, filename);
    }
  }

  navigate(url: string) {
    const resolved = this.resources.resolveUrl(url, this.currentUrl);
    this.loadUrl(resolved);
  }

  reloadDocument() {
    if (this.currentUrl && this.currentUrl !== 'about:blank') {
      this.loadUrl(this.currentUrl);
    }
  }

  // -----------------------------------------------------------------------
  // Estilos
  // -----------------------------------------------------------------------
  computeAllStyles() {
    const doc = this.document;
    if (!doc?.documentElement) return;
    this.styleVersion++;
    const engine = this.styleEngine;
    const full = this.fullCascade;
    this.fullCascade = false;
    // Las pistas de pseudoelementos dependen de clases y ancestros; una
    // recascada completa (carga, cambio de clase) las invalida.
    if (full) this.pseudoHints = new WeakMap();

    // ¿cambiaron las props heredables (o custom props) entre dos computed?
    // Si no cambian, los hijos no re-evalúan aunque el padre se recalcule.
    const inheritedChanged = (oldCs: ComputedStyle, newCs: ComputedStyle): boolean => {
      if (oldCs.fontSizePx !== newCs.fontSizePx || oldCs.fontWeight !== newCs.fontWeight) return true;
      const oc = oldCs.customProps, nc = newCs.customProps;
      if (oc.size !== nc.size) return true;
      for (const [k, v] of oc) { const nv = nc.get(k); if (nv !== v) return true; }
      const o = oldCs.longhands, n = newCs.longhands;
      if (o.size !== n.size) return true;
      for (const [k, v] of o) {
        if (!LayoutEngine.INHERITED_PROPS.has(k)) continue;
        if (n.get(k) !== v) return true;
      }
      for (const [k] of n) {
        if (!LayoutEngine.INHERITED_PROPS.has(k)) continue;
        if (!o.has(k)) return true;
      }
      return false;
    };

    // font-size raíz: html sin padre
    const htmlEl = doc.documentElement;
    const computeWalk = (el: Element, parentCs: ComputedStyle | null, parentChanged: boolean) => {
      const cs = el._computedStyle as ComputedStyle | undefined;
      const need = full || parentChanged || !cs || (el as any)._cascadeDirty === true;
      let selfCs: ComputedStyle;
      let changedForChildren = false;
      if (need) {
        const oldCs = cs;
        selfCs = engine.computeStyle(el, parentCs);
        selfCs.viewportRef = this.viewport;
        selfCs.rootFontSizeRef = (this.styleEngine.ctx as any).rootFontSize ?? 16;
        el._computedStyle = selfCs;
        (el as any)._styleVersion = this.styleVersion;
        (el as any)._absChildren = undefined;
        // pseudo-elementos
        this.applyPseudoElements(el, selfCs);
        changedForChildren = !oldCs || inheritedChanged(oldCs, selfCs);
        (el as any)._cascadeDirty = false;
      } else {
        selfCs = cs;
      }
      for (const child of el.children) {
        computeWalk(child, selfCs, changedForChildren);
      }
    };
    // root font-size del html: calcular primero sin padre
    const htmlOld = htmlEl._computedStyle as ComputedStyle | undefined;
    const htmlCs = engine.computeStyle(htmlEl, null);
    htmlCs.viewportRef = this.viewport;
    htmlCs.rootFontSizeRef = htmlCs.fontSizePx;
    this.styleEngine.ctx.rootFontSize = htmlCs.fontSizePx;
    htmlEl._computedStyle = htmlCs;
    (htmlEl as any)._styleVersion = this.styleVersion;
    (htmlEl as any)._cascadeDirty = false;
    this.applyPseudoElements(htmlEl, htmlCs);
    // html siempre se recalcula; sus hijos solo se propagan si cambió algo heredable
    const htmlChangedForKids = !htmlOld || inheritedChanged(htmlOld, htmlCs) || full;
    const bodyEl = doc.body;
    if (bodyEl) computeWalk(bodyEl, htmlCs, htmlChangedForKids);
    // hijos de html distintos de body (raro pero posible)
    for (const child of htmlEl.children) {
      if (child !== bodyEl) computeWalk(child, htmlCs, htmlChangedForKids);
    }
    // keyframes
    const kfLookup = new Map<string, Array<{ offset: number; declarations: Array<{ prop: string; value: string }> }>>();
    for (const sheet of this.styleSheets) {
      for (const rule of sheet.rules) {
        if ('frames' in rule) {
          const kfr = rule as KeyframesRule;
          if (!kfLookup.has(kfr.name)) kfLookup.set(kfr.name, kfr.frames);
        }
      }
    }
    this.animationEngine.setKeyframes(kfLookup);
    (htmlEl as any)._styleVersion = this.styleVersion;
    void INITIAL_VALUES;
  }

  private applyPseudoElements(el: Element, parentCs: ComputedStyle) {
    for (const kind of ['before', 'after'] as const) {
      if (!this.pseudoPossible(el, kind)) {
        if (kind === 'before') (el as any)._pseudoBefore = undefined;
        else (el as any)._pseudoAfter = undefined;
        continue;
      }
      const cs = this.styleEngine.computePseudoStyle(el, parentCs, kind);
      let pseudo: Element | null = null;
      if (cs) {
        const content = cs.get('content');
        if (content !== 'none' && content !== 'normal' && content !== '' &&
            (content.startsWith('"') || content.startsWith("'") || content.startsWith('attr(') || content.startsWith('counter('))) {
          pseudo = elementWithStyle('#' + kind);
          pseudo.ownerDocument = this.document;
          const text = this.extractPseudoContent(content, el);
          if (text) pseudo.appendChild(new Text(text));
          pseudo._computedStyle = cs;
          (pseudo as any)._styleVersion = this.styleVersion;
          (pseudo as any)._isPseudo = kind;
        } else if (content !== 'none' && content !== 'normal') {
          // content: "" — caja decorativa
          pseudo = elementWithStyle('#' + kind);
          pseudo.ownerDocument = this.document;
          pseudo._computedStyle = cs;
          (pseudo as any)._styleVersion = this.styleVersion;
          (pseudo as any)._isPseudo = kind;
        }
      }
      if (kind === 'before') (el as any)._pseudoBefore = pseudo ?? undefined;
      else (el as any)._pseudoAfter = pseudo ?? undefined;
    }
  }

  /**
   * Prefiltro de pseudoelementos: ¿alguna regla `::before`/`::after` puede
   * aplicar a este elemento? Sin él se calculaba el estilo completo de pseudo
   * para TODOS los elementos (~170 ms de 755 ms de recascada). Se cachea por
   * combinación de id+clases+tipo, que es lo que decide el prefiltro.
   */
  private pseudoHints = new WeakMap<Element, { cls: string; parent: string; before: boolean; after: boolean }>();

  private pseudoPossible(el: Element, kind: 'before' | 'after'): boolean {
    // La clave incluye la clase del PADRE: `.check-list li::before` depende del
    // ancestro, así que dos <li> con la misma clase pueden diferir.
    const cls = el.tagName + '|' + el.id + '|' + el.className;
    const parentCls = el.parentElement ? el.parentElement.className : '';
    const hit = this.pseudoHints.get(el);
    if (hit && hit.cls === cls && hit.parent === parentCls) {
      return kind === 'before' ? hit.before : hit.after;
    }
    const next = {
      cls, parent: parentCls,
      before: this.styleEngine.hasPseudoRules(el, 'before'),
      after: this.styleEngine.hasPseudoRules(el, 'after'),
    };
    this.pseudoHints.set(el, next);
    return kind === 'before' ? next.before : next.after;
  }

  private extractPseudoContent(content: string, el: Element): string {
    const s = content.trim();
    const strMatch = s.match(/^"((?:[^"\\]|\\.)*)"\s*$/);
    if (strMatch) {
      return strMatch[1]
        .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/\\n/g, '\n').replace(/\\"/g, '"');
    }
    const attrMatch = s.match(/^attr\(([^)]+)\)$/);
    if (attrMatch) return el.getAttribute(attrMatch[1].trim()) ?? '';
    return s.replace(/^['"]|['"]$/g, '');
  }

  // -----------------------------------------------------------------------
  // Layout y paint
  // -----------------------------------------------------------------------
  layoutDocument() {
    if (!this.document?.documentElement?._computedStyle) return;
    const result = this.layoutEngine.layoutDocument(this.document);
    this.rootBox = result.root;
    (this.rootBox as any)._rootAbsoluteBoxes = this.layoutEngine.rootAbsoluteBoxes;
    this.documentHeight = result.documentHeight;
    this.documentWidth = result.documentWidth;
    this.dirtyLayout = false;
    this.dirtyPaint = true;
    // scroll clamp
    const maxScroll = Math.max(0, this.documentHeight - this.viewport.height);
    this.rootScroll.y = Math.min(Math.max(0, this.rootScroll.y), maxScroll);
  }

  paint() {
    if (!this.rootBox || !this.paintEngine) return;
    this.paintEngine.paint(this.rootBox, {
      scrollX: this.rootScroll.x,
      scrollY: this.rootScroll.y,
      viewportWidth: this.viewport.width,
      viewportHeight: this.viewport.height,
      dpr: this.dpr,
      highlightElement: this.highlightElement,
      hoverElement: this.input?.hoverElement ?? null,
      showScrollbars: true,
      inspectMode: this.inspectMode,
      styleVersion: this.styleVersion,
    });
    this.dirtyPaint = false;
  }

  flushLayout() {
    if (this.dirtyStyle) {
      this.computeAllStyles();
      this.dirtyStyle = false;
      this.dirtyLayout = true;
    }
    if (this.dirtyLayout) {
      this.layoutDocument();
    }
  }

  invalidate(kind: 'style' | 'layout' | 'dom') {
    if (kind === 'dom') {
      this.dirtyStyle = true;
      this.dirtyLayout = true;
      // Un cambio estructural puede activar/desactivar :has() en ancestros
      // y hermanos, así que se recascada completo.
      this.fullCascade = true;
      this.emit('dom-changed', null);
    } else if (kind === 'style') {
      this.dirtyStyle = true;
      this.dirtyLayout = true;
      this.fullCascade = true;
    } else {
      this.dirtyLayout = true;
    }
    this.dirtyPaint = true;
    this.ensureLoop();
  }

  /** Invalidación DOM acotada: los elementos a recascadar ya fueron marcados
   * (por _invalidateSubtree/_onAttrsChanged) limpiando SOLO sus _computedStyle.
   * La recascada resultante procesa únicamente esos subárboles. */
  invalidateScopedDom() {
    this.dirtyStyle = true;
    this.dirtyLayout = true;
    this.dirtyPaint = true;
    this.ensureLoop();
  }

  requestPaint() {
    this.dirtyPaint = true;
    this.ensureLoop();
  }

  /** Alias usado por el DOM al mutar desde JS (nodes.ts). */
  invalidateDom() {
    this.invalidate('dom');
  }

  // -----------------------------------------------------------------------
  // Bucle de frames
  // -----------------------------------------------------------------------
  ensureLoop() {
    if (this.running) return;
    this.running = true;
    const loop = (t: number) => {
      if (!this.running) return;
      this.frameCount++;
      if (t - this.fpsTime > 1000) {
        this.fps = this.frameCount;
        this.frameCount = 0;
        this.fpsTime = t;
        this.emit('fps', this.fps);
      }
      try {
        this.tick(t);
      } catch (err: any) {
        this.reportError(err, 'frame');
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private tick(t: number) {
    // re-entrancy: el runtime JS puede ceder (async jobs) en mitad de una
    // mutación y provocar un tick anidado con estilos a medio invalidar
    if (this._inTick) return;
    this._inTick = true;
    try {
      this.tickInner(t);
    } finally {
      this._inTick = false;
    }
  }

  private _inTick = false;

  private tickInner(t: number) {
    // scroll suave
    if (this.smoothScroll) {
      const s = this.smoothScroll;
      const p = Math.min(1, (t - s.start) / s.duration);
      const eased = 1 - Math.pow(1 - p, 3);
      this.rootScroll.y = s.fromY + (s.toY - s.fromY) * eased;
      this.rootScroll.x = s.fromX + (s.toX - s.fromX) * eased;
      if (p >= 1) this.smoothScroll = null;
      this.dirtyPaint = true;
      this.dispatchScrollEvent(this.document?.documentElement ?? null);
    }

    const hadRaf = this.rafCallbacks.size > 0;
    // callbacks rAF
    const rafs = [...this.rafCallbacks.entries()];
    this.rafCallbacks.clear();
    for (const [, fn] of rafs) {
      try { fn(t); } catch (err: any) { this.reportError(err, 'rAF'); }
    }

    // recascada solo cuando algo invalidó estilos (hover, clases, DOM, viewport)
    if (this.dirtyStyle) {
      const oldVals = this.collectTransitionSnapshots();
      this.computeAllStyles();
      this.dirtyStyle = false;
      this.dirtyLayout = true;
      // detectar transiciones (valor viejo → nuevo) y sincronizar keyframes
      this.animationEngine.detectTransitions(oldVals, this.collectStylesMap(), t);
      this.animationEngine.syncAnimations(this.collectElements(), t);
    }

    // animaciones/transiciones: aplicar overrides SIN recascada completa.
    // Solo se re-layouta si alguna propiedad animada afecta a la geometría.
    const hasAnims = this.animationEngine.hasActiveAnimations();
    const animRunning = this.animationEngine.hasRunningAnimations();
    if (hasAnims || this.dirtyLayout) {
      const overrides = this.animationEngine.applyAt(t);
      let layoutAffecting = false;
      for (const [el, list] of overrides) {
        const cs = el._computedStyle as ComputedStyle | undefined;
        if (!cs) continue;
        for (const [prop, value] of list) {
          cs.longhands.set(prop, value);
          cs._parsed.clear();
          if (!RenderEngine.PAINT_ONLY_ANIM_PROPS.has(prop)) layoutAffecting = true;
        }
      }
      if (this.dirtyLayout || (animRunning && layoutAffecting)) {
        this.layoutDocument();
      } else if (animRunning || overrides.size > 0) {
        this.dirtyPaint = true;
      }
    }
    if (this.dirtyPaint || (animRunning && this.rootBox)) {
      this.computeSticky();
      this.paint();
      this.emit('painted', { time: t, stats: this.paintEngine?.stats });
    }
    void hadRaf;
    this.lastFrameTime = t;
  }

  /** Instantánea de propiedades transicionables de los elementos con
   * transition-duration, para detectar transiciones tras la recascada. */
  private collectTransitionSnapshots(): Map<Element, Map<string, string>> {
    const out = new Map<Element, Map<string, string>>();
    if (!this.document?.documentElement) return out;
    const walk = (el: Element) => {
      const cs = el._computedStyle as ComputedStyle | undefined;
      if (cs && parseDuration(cs.get('transition-duration')) > 0) {
        const snap = new Map<string, string>();
        for (const [prop, value] of cs.longhands) {
          if (AnimationEngine.isInterpolable(prop)) snap.set(prop, value);
        }
        out.set(el, snap);
      }
      for (const child of el.children) walk(child);
    };
    walk(this.document.documentElement);
    return out;
  }

  private collectStylesMap(): Map<Element, ComputedStyle> {
    const out = new Map<Element, ComputedStyle>();
    for (const el of this.collectElements()) {
      const cs = el._computedStyle as ComputedStyle | undefined;
      if (cs) out.set(el, cs);
    }
    return out;
  }

  private collectElements(): Element[] {
    const out: Element[] = [];
    const walk = (node: DomNode | null) => {
      if (!node) return;
      if (node.nodeType === 1) {
        out.push(node as Element);
        for (const child of node.childNodes) walk(child);
      }
    };
    walk(this.document?.documentElement ?? null);
    return out;
  }

  /** Calcula los desplazamientos sticky según el scroll actual. */
  private computeSticky() {
    if (!this.rootBox) return;
    const scrollY = this.rootScroll.y;
    const walk = (box: Box) => {
      if (box.sticky) {
        const st = box.sticky;
        let delta = 0;
        if (st.top !== undefined) {
          delta = Math.max(0, Math.min(scrollY + st.top - st.flowY, (st.parentBox ? st.parentBox.y + st.parentBox.height : Infinity) - box.marginBoxH - st.flowY));
        } else if (st.bottom !== undefined) {
          const viewBottom = scrollY + this.viewport.height;
          delta = Math.min(0, Math.max(viewBottom - st.bottom - (st.flowY + box.marginBoxH), (st.parentBox ? st.parentBox.y : -Infinity) - st.flowY));
        }
        if (delta !== st.appliedY) {
          const dy = delta - st.appliedY;
          st.appliedY = delta;
          this.layoutEngine.shiftBox(box, 0, dy);
        }
      }
      for (const child of box.children) walk(child);
    };
    // resetear: los shiftBox mutan y; reconstruir desde flowY
    const resetWalk = (box: Box) => {
      if (box.sticky && box.sticky.appliedY !== 0) {
        const dy = box.sticky.flowY - box.y;
        if (dy !== 0) this.layoutEngine.shiftBox(box, 0, dy);
        box.sticky.appliedY = 0;
      }
      for (const child of box.children) resetWalk(child);
    };
    resetWalk(this.rootBox);
    walk(this.rootBox);
  }

  // -----------------------------------------------------------------------
  // Scroll
  // -----------------------------------------------------------------------
  setRootScroll(x: number, y: number, opts?: { behavior?: string | 'smooth' }) {
    const maxY = Math.max(0, this.documentHeight - this.viewport.height);
    const maxX = Math.max(0, this.documentWidth - this.viewport.width);
    const nx = Math.max(0, Math.min(x, maxX));
    const ny = Math.max(0, Math.min(y, maxY));
    if (opts?.behavior === 'smooth' && Math.abs(ny - this.rootScroll.y) > 2) {
      this.smoothScroll = {
        fromX: this.rootScroll.x, fromY: this.rootScroll.y,
        toX: nx, toY: ny,
        start: performance.now(), duration: 300,
      };
    } else {
      this.rootScroll.x = nx;
      this.rootScroll.y = ny;
      this.dirtyPaint = true;
      // mantener los desplazamientos sticky coherentes con el scroll ANTES de
      // cualquier hit-test/paint (si no, los boxes sticky quedan viejos)
      this.computeSticky();
      this.dispatchScrollEvent(this.document?.documentElement ?? null);
    }
  }

  scrollAt(clientX: number, clientY: number, dx: number, dy: number) {
    const scrollable = this.input?.findScrollableAt(clientX, clientY);
    if (scrollable && scrollable.scroll) {
      const s = scrollable.scroll;
      const maxY = Math.max(0, s.contentH - scrollable.contentH);
      const maxX = Math.max(0, s.contentW - scrollable.contentW);
      const oldY = s.y, oldX = s.x;
      s.y = Math.max(0, Math.min(s.y + dy, maxY));
      s.x = Math.max(0, Math.min(s.x + dx, maxX));
      (scrollable.element as any)._scrollY = s.y;
      (scrollable.element as any)._scrollX = s.x;
      if (oldY !== s.y || oldX !== s.x) {
        this.dirtyPaint = true;
        this.dispatchScrollEvent(scrollable.element);
      }
    } else {
      this.setRootScroll(this.rootScroll.x + dx, this.rootScroll.y + dy);
    }
  }

  scrollElementIntoView(el: Element) {
    const box = (el as any)._primaryBox as Box | undefined;
    if (!box) return;
    const scroll = this.rootScroll;
    const top = box.y - scroll.y;
    if (top < 0 || top + box.height > this.viewport.height) {
      this.setRootScroll(scroll.x, Math.max(0, box.y - 60));
    }
  }

  dispatchScrollEvent(node: DomNode | null) {
    if (!node) return;
    const ev = new EngineEvent('scroll', { bubbles: true, cancelable: false });
    dispatchEvent(node, ev);
    this.scriptRuntime?.fireWindowEvent(ev);
  }

  // -----------------------------------------------------------------------
  // Foco
  // -----------------------------------------------------------------------
  requestFocus(el: Element | null) {
    if (this.focusedElement === el) return;
    const old = this.focusedElement;
    if (old) {
      old._state.focus = false;
      const blurEv = new EngineEvent('blur', { bubbles: false });
      dispatchEvent(old, blurEv);
      const focusOutEv = new EngineEvent('focusout', { bubbles: true });
      dispatchEvent(old, focusOutEv);
    }
    this.focusedElement = el;
    if (el) {
      el._state.focus = true;
      (el._state as any).focusVisible = true;
      const focusEv = new EngineEvent('focus', { bubbles: false });
      dispatchEvent(el, focusEv);
      const focusInEv = new EngineEvent('focusin', { bubbles: true });
      dispatchEvent(el, focusInEv);
    }
    // Foco/desenfoque solo afecta a `:focus`/`:focus-visible`/`:focus-within`.
    // Una recascada completa por cada clic costaba ~220 ms; basta con
    // invalidar los elementos afectados y sus ancestros (:focus-within).
    const markFocusChain = (target: Element | null) => {
      let n: Element | null = target;
      while (n) {
        (n as any)._cascadeDirty = true;
        n._computedStyle = undefined;
        n = n.parentElement;
      }
    };
    if (old) markFocusChain(old);
    if (el) markFocusChain(el);
    this.dirtyStyle = true;
    this.dirtyLayout = true;
    this.ensureLoop();
    this.requestPaint();
  }

  // -----------------------------------------------------------------------
  // Timers / rAF (API para el runtime JS)
  // -----------------------------------------------------------------------
  scheduleTimeout(fn: () => void, ms: number): number {
    const id = this.timerSeq++;
    const handle = setTimeout(fn, ms);
    this.timers.set(id, handle);
    return id;
  }
  scheduleInterval(fn: () => void, ms: number): number {
    const id = this.timerSeq++;
    const handle = setInterval(fn, ms);
    this.timers.set(id, handle);
    return id;
  }
  clearTimer(id: number) {
    const handle = this.timers.get(id);
    if (handle !== undefined) {
      clearTimeout(handle);
      clearInterval(handle);
      this.timers.delete(id);
    }
  }
  scheduleRaf(fn: (t: number) => void): number {
    const id = this.rafSeq++;
    this.rafCallbacks.set(id, fn);
    this.ensureLoop();
    return id;
  }
  cancelRaf(id: number) {
    this.rafCallbacks.delete(id);
  }

  // -----------------------------------------------------------------------
  // Utilidades
  // -----------------------------------------------------------------------
  setViewport(width: number, height: number) {
    this.viewport.width = Math.max(50, Math.round(width));
    this.viewport.height = Math.max(50, Math.round(height));
    this.styleEngine.ctx.viewport = this.viewport;
    this.layoutEngine.viewport = { ...this.viewport };
    this.invalidate('style');
    this.requestPaint();
    const resizeEv = new EngineEvent('resize', { bubbles: true });
    if (this.document) dispatchEvent(this.document.documentElement ?? this.document, resizeEv);
    this.scriptRuntime?.fireWindowEvent(resizeEv);
  }

  evaluateMediaQuery(query: string): boolean {
    return evaluateMediaConditionString(query, this.viewport);
  }

  getComputedStyleInfo(el: Element) {
    this.flushLayout();
    const cs = el._computedStyle as ComputedStyle | undefined;
    if (!cs) return null;
    const box = (el as any)._primaryBox as Box | undefined;
    return {
      computed: cs.explicitProps(),
      box: box ? {
        x: box.x, y: box.y, width: box.width, height: box.height,
        margin: [box.marginTop, box.marginRight, box.marginBottom, box.marginLeft],
        padding: [box.paddingTop, box.paddingRight, box.paddingBottom, box.paddingLeft],
        border: [box.borders[0].width, box.borders[1].width, box.borders[2].width, box.borders[3].width],
      } : null,
      rules: (el._usedRules ?? []).map(r => ({
        selectorText: r.rule.selectorText,
        specificity: r.specificity,
        sheetUrl: r.rule.sheetUrl,
        declarations: r.rule.declarations.map((d: any) => ({ prop: d.prop, value: d.value, important: d.important })),
      })),
    };
  }

  serializeDom(): any {
    const walk = (node: DomNode): any => {
      if (node.nodeType === 3) {
        const text = (node as any).data.trim();
        return text ? { type: 'text', text } : null;
      }
      if (node.nodeType !== 1) return null;
      const el = node as Element;
      const children = node.childNodes.map(walk).filter(Boolean);
      return {
        uid: el.uid,
        tag: el.tagName,
        id: el.getAttribute('id') ?? undefined,
        classes: el.classList.value ? el.classList.value.split(' ') : [],
        attrs: [...el._attrs.entries()].filter(([k]) => !['class', 'id'].includes(k)).map(([k, v]) => ({ name: k, value: v })),
        children,
        box: (el as any)._primaryBox ? {
          x: Math.round((el as any)._primaryBox.x), y: Math.round((el as any)._primaryBox.y),
          w: Math.round((el as any)._primaryBox.width), h: Math.round((el as any)._primaryBox.height),
        } : null,
      };
    };
    return walk(this.document?.documentElement ?? null as any);
  }

  destroy() {
    this.running = false;
    this.input?.detach();
    this.scriptRuntime?.dispose();
  }
}

void serializeNode;
void INITIAL_VALUES;
void parseDuration;
