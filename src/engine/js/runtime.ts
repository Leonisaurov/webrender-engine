// Runtime JavaScript — QuickJS compilado a WebAssembly (quickjs-emscripten).
// El JS de la página objetivo corre en un contexto aislado con límites de
// memoria y tiempo. Los bindings exponen el DOM del motor (no el del host).

import {
  newQuickJSWASMModuleFromVariant, newVariant, QuickJSContext, QuickJSRuntime as QJSRuntime,
  QuickJSHandle, Scope, shouldInterruptAfterDeadline,
} from 'quickjs-emscripten-core';
import { EngineEvent, dispatchEvent } from '../events/events';
import { InlineStyleDeclaration } from '../css/styledecl';
import RELEASE_SYNC from '@jitl/quickjs-wasmfile-release-sync';

let modulePromise: Promise<any> | null = null;

/** Inicializa el módulo WASM de QuickJS (una vez por app). */
export function getQuickJSModule(): Promise<any> {
  if (!modulePromise) {
    const variant = newVariant(RELEASE_SYNC, {
      emscriptenModule: {
        locateFile: (path: string) => {
          if (path.endsWith('.wasm')) return '/engine-wasm/quickjs.wasm';
          return path;
        },
      },
    });
    modulePromise = newQuickJSWASMModuleFromVariant(variant as any);
  }
  return modulePromise;
}

export class ScriptRuntime {
  vm: QJSRuntime | null = null;
  ctx: QuickJSContext | null = null;
  engine: any;
  private nodeWrappers = new Map<any, QuickJSHandle>();
  private nodeByUid = new Map<number, any>();
  private timerHandles = new Map<number, QuickJSHandle>();
  private windowListeners = new Map<string, QuickJSHandle[]>();
  private listenerHandles = new Map<number, { handle: QuickJSHandle }>();
  private timerSeq = 1;
  private listenerSeq = 1;
  private taskStartTime = 0;
  private taskBudgetMs = 2000;
  consoleSink: (level: string, args: any[]) => void = () => {};
  onError: (err: any, source: string) => void = () => {};
  hostFns: Map<string, any> = new Map();

  static async create(engine: any): Promise<ScriptRuntime> {
    const rt = new ScriptRuntime();
    rt.engine = engine;
    const Module = await getQuickJSModule();
    console.log('[aurora-js] runtime creado');
    const vm = Module.newRuntime();
    rt.vm = vm;
    // límites de recursos
    vm.setMemoryLimit?.(256 * 1024 * 1024);
    vm.setMaxStackSize?.(1024 * 1024);
    vm.setInterruptHandler(() => {
      return performance.now() - rt.taskStartTime > rt.taskBudgetMs;
    });
    rt.ctx = vm.newContext();
    console.log('[aurora-js] contexto creado');
    try {
      rt.installGlobals();
      console.log('[aurora-js] globals instalados');
    } catch (err: any) {
      console.error('[aurora-js] fallo installGlobals:', err?.stack ?? err);
      throw err;
    }
    return rt;
  }

  dispose() {
    try {
      this.vm?.dispose();
    } catch { /* noop */ }
    this.vm = null;
    this.ctx = null;
    this.nodeWrappers.clear();
  }

  // -----------------------------------------------------------------------
  // Ejecución
  // -----------------------------------------------------------------------
  evalScript(code: string, filename = 'script.js'): any {
    if (!this.ctx) return undefined;
    this.taskStartTime = performance.now();
    try {
      const result = this.ctx.evalCode(code, filename);
      const unwrapped = this.ctx.unwrapResult(result);
      const value = this.dumpValue(unwrapped);
      unwrapped.dispose();
      this.pumpJobs();
      return value;
    } catch (err: any) {
      this.onError(err, filename);
      return undefined;
    }
  }

  /** Los módulos ES no están soportados en la variante sync; se ejecutan como script. */
  evalModule(code: string, filename = 'module.mjs'): any {
    return this.evalScript(code, filename);
  }

  pumpJobs() {
    if (!this.vm) return;
    let guard = 0;
    this.taskStartTime = performance.now();
    while (guard++ < 10000) {
      const result = this.vm.executePendingJobs();
      if (typeof result !== 'number' || result <= 0) break;
      if (performance.now() - this.taskStartTime > this.taskBudgetMs) break;
    }
  }

  /** Llama a una función QuickJS (por handle) con argumentos host. */
  callFunction(fnHandle: QuickJSHandle, thisHandle: QuickJSHandle | null, args: QuickJSHandle[]): any {
    if (!this.ctx) return undefined;
    this.taskStartTime = performance.now();
    try {
      const result = this.ctx.callFunction(fnHandle, thisHandle ?? this.ctx.undefined, args);
      const unwrapped = this.ctx.unwrapResult(result);
      const value = this.dumpValue(unwrapped);
      unwrapped.dispose();
      this.pumpJobs();
      return value;
    } catch (err: any) {
      this.onError(err, 'callback');
      return undefined;
    }
  }


  /** Añade un valor a un array QuickJS (no existe appendArrayElement en la API). */
  arrayPush(arr: QuickJSHandle, value: QuickJSHandle) {
    const ctx = this.ctx!;
    const lenH = ctx.getProp(arr, 'length');
    const len = ctx.typeof(lenH) === 'number' ? ctx.getNumber(lenH) : 0;
    lenH.dispose();
    ctx.setProp(arr, String(len), value);
    value.dispose();
  }

  dumpValue(handle: QuickJSHandle): any {
    if (!this.ctx) return undefined;
    try {
      const type = this.ctx.typeof(handle);
      switch (type) {
        case 'undefined': return undefined;
        case 'number': return this.ctx.getNumber(handle);
        case 'string': return this.ctx.getString(handle);
        case 'boolean': return this.ctx.dump(handle) === true;
        default: return this.ctx.dump(handle);
      }
    } catch {
      return undefined;
    }
  }

  dumpBool(handle: QuickJSHandle): boolean {
    return this.ctx!.dump(handle) === true;
  }

  // -----------------------------------------------------------------------
  // Wrappers de nodos DOM
  // -----------------------------------------------------------------------
  wrapNode(node: any): QuickJSHandle {
    const ctx = this.ctx!;
    const cached = this.nodeWrappers.get(node);
    if (cached) return cached.dup();
    const obj = ctx.newObject();
    ctx.setProp(obj, '__uid__', ctx.newNumber(node.uid));
    this.nodeWrappers.set(node, obj);
    this.nodeByUid.set(node.uid, node);
    this.defineNodeProperties(node, obj);
    return obj.dup();
  }

  /** setProp + dispose del valor (el caller posee el handle). */
  setPropD(obj: QuickJSHandle, name: string, value: QuickJSHandle) {
    const ctx = this.ctx!;
    ctx.setProp(obj, name, value);
    value.dispose();
  }

  private defineNodeProperties(node: any, obj: QuickJSHandle) {
    const ctx = this.ctx!;
    const isElement = node.nodeType === 1;
    const isDocument = node.nodeType === 9;

    // Métodos de estructura
    const method = (name: string, fn: (thisPtr: QuickJSHandle, ...args: QuickJSHandle[]) => QuickJSHandle) => {
      const handle = ctx.newFunction(name, (thisPtr, ...args) => {
        try {
          return fn(thisPtr, ...args);
        } catch (err: any) {
          console.error('[aurora-js] método ' + name + ' args=' + args.length + ' args0=' + (args[0] === undefined ? 'undef' : ctx.typeof(args[0])), err?.message ?? err);
          this.onError(err, name);
          return ctx.undefined;
        }
      });
      ctx.setProp(obj, name, handle);
      handle.dispose();
    };


    ctx.setProp(obj, 'nodeType', ctx.newNumber(node.nodeType));
    if (isElement) {
      ctx.setProp(obj, 'tagName', ctx.newString(node.tagName.toUpperCase()));
      ctx.setProp(obj, 'localName', ctx.newString(node.tagName));
      ctx.setProp(obj, 'nodeName', ctx.newString(node.tagName.toUpperCase()));
    }
    if (isDocument) {
      ctx.setProp(obj, 'nodeName', ctx.newString('#document'));
    }
    if (node.nodeType === 3) {
      // Text
      ctx.defineProp(obj, 'data', {
        get: () => ctx.newString(node.data),
        set: (v) => { node.data = ctx.getString(v); return undefined; },
        enumerable: true, configurable: true,
      });
      ctx.defineProp(obj, 'textContent', {
        get: () => ctx.newString(node.data),
        set: (v) => { node.data = ctx.getString(v); this.engine.invalidate('layout'); return undefined; },
        enumerable: true, configurable: true,
      });
    }

    // Referencias estructurales
    const refProp = (name: string, get: () => any) => {
      ctx.defineProp(obj, name, {
        get: () => {
          const v = get();
          if (v === null || v === undefined) return ctx.null;
          if (Array.isArray(v)) {
            const arr = ctx.newArray();
            for (const item of v) {
              this.arrayPush(arr, this.wrapNode(item));
            }
            return arr;
          }
          return this.wrapNode(v);
        },
        set: undefined, enumerable: true, configurable: true,
      });
    };
    refProp('parentNode', () => node.parentNode);
    refProp('parentElement', () => node.parentElement ?? null);
    refProp('firstChild', () => node.firstChild);
    refProp('lastChild', () => node.lastChild);
    refProp('nextSibling', () => node.nextSibling);
    refProp('previousSibling', () => node.previousSibling);
    refProp('isConnected', () => (typeof node.isConnected === 'boolean' ? node.isConnected : undefined));
    if (isElement) {
      refProp('firstElementChild', () => node.firstElementChild);
      refProp('lastElementChild', () => node.lastElementChild);
      refProp('nextElementSibling', () => node.nextElementSibling);
      refProp('previousElementSibling', () => node.previousElementSibling);
      refProp('children', () => node.children);
      refProp('childNodes', () => node.childNodes);
      refProp('ownerDocument', () => node.ownerDocument);
    }
    if (isDocument) {
      refProp('documentElement', () => node.documentElement);
      refProp('head', () => node.head);
      refProp('body', () => node.body);
      refProp('activeElement', () => node.activeElement ?? null);
      refProp('forms', () => node.querySelectorAll('form'));
      refProp('images', () => node.querySelectorAll('img'));
      refProp('scripts', () => node.querySelectorAll('script'));
      ctx.setProp(obj, 'compatMode', ctx.newString('CSS1Compat'));
      ctx.setProp(obj, 'documentURI', ctx.newString((node as any)._location?.href ?? ''));
      ctx.defineProp(obj, 'title', {
        get: () => ctx.newString(node.title ?? ''),
        set: (v) => { node.title = ctx.getString(v); return undefined; },
        enumerable: true, configurable: true,
      });
      ctx.defineProp(obj, 'readyState', {
        get: () => ctx.newString(node.readyState),
        set: undefined, enumerable: true, configurable: true,
      });
      // Métodos de Document
      method('getElementById', (...args) => {
        const found = node.getElementById(ctx.getString(args[0]));
        return found ? this.wrapNode(found) : ctx.null;
      });
      method('querySelector', (...args) => {
        const found = node.querySelector(ctx.getString(args[0]));
        return found ? this.wrapNode(found) : ctx.null;
      });
      method('querySelectorAll', (...args) => {
        const arr = ctx.newArray();
        const list = node.querySelectorAll(ctx.getString(args[0]));
        for (const el of list) this.arrayPush(arr, this.wrapNode(el));
        return arr;
      });
      method('getElementsByTagName', (...args) => {
        const arr = ctx.newArray();
        const list = node.getElementsByTagName(ctx.getString(args[0]));
        for (const el of list) this.arrayPush(arr, this.wrapNode(el));
        return arr;
      });
      method('createElement', (...args) => {
        const tag = ctx.getString(args[0]);
        const el = node.createElement(tag);
        if (!el.style) el.style = new InlineStyleDeclaration(el);
        return this.wrapNode(el);
      });
      method('createElementNS', (...args) => {
        const el = node.createElementNS(ctx.getString(args[0]), ctx.getString(args[1]));
        return this.wrapNode(el);
      });
      method('createTextNode', (...args) => {
        return this.wrapNode(node.createTextNode(ctx.getString(args[0])));
      });
      method('createComment', (...args) => {
        return this.wrapNode(node.createComment(ctx.getString(args[0])));
      });
      method('createDocumentFragment', () => {
        return this.wrapNode(node.createDocumentFragment());
      });
      method('getElementsByClassName', (...args) => {
        const arr = ctx.newArray();
        for (const el of node.getElementsByClassName(ctx.getString(args[0]))) this.arrayPush(arr, this.wrapNode(el));
        return arr;
      });
      // document.write / writeln — usados por scripts antiguos para inyectar
      // marcado durante la carga; se inserta dentro de <body>.
      method('write', (...args) => {
        const html = args.map((a) => ctx.getString(a)).join('');
        node.body?.insertAdjacentHTML?.('beforeend', html);
        this.engine.invalidate('dom');
        return ctx.undefined;
      });
      method('writeln', (...args) => {
        const html = args.map((a) => ctx.getString(a)).join('') + '\n';
        node.body?.insertAdjacentHTML?.('beforeend', html);
        this.engine.invalidate('dom');
        return ctx.undefined;
      });
      this.defineEventMethods(node, obj, method, ctx);
    }


    method('appendChild', (...args) => {
      const child = this.nodeFromWrapper(args[0]);
      if (child) {
        node.appendChild(child);
        this.engine.invalidate('layout');
      }
      return args[0] ? args[0].dup() : ctx.undefined;
    });
    method('insertBefore', (...args) => {
      const child = this.nodeFromWrapper(args[0]);
      const ref = this.nodeFromWrapper(args[1]);
      if (child) {
        node.insertBefore(child, ref ?? null);
        this.engine.invalidate('layout');
      }
      return args[0] ? args[0].dup() : ctx.undefined;
    });
    method('removeChild', (...args) => {
      const child = this.nodeFromWrapper(args[0]);
      if (child) {
        node.removeChild(child);
        this.engine.invalidate('layout');
      }
      return args[0] ? args[0].dup() : ctx.undefined;
    });
    method('replaceChild', (...args) => {
      const child = this.nodeFromWrapper(args[0]);
      const old = this.nodeFromWrapper(args[1]);
      if (child && old) {
        node.replaceChild(child, old);
        this.engine.invalidate('layout');
      }
      return args[1] ? args[1].dup() : ctx.undefined;
    });
    method('contains', (...args) => {
      const other = this.nodeFromWrapper(args[0]);
      return node.contains(other) ? ctx.true : ctx.false;
    });
    method('hasChildNodes', () => node.hasChildNodes() ? ctx.true : ctx.false);

    if (isElement) {
      // Atributos
      method('getAttribute', (...args) => {
        const name = ctx.getString(args[0]);
        const v = node.getAttribute(name);
        return v === null ? ctx.null : ctx.newString(v);
      });
      method('setAttribute', (...args) => {
        node.setAttribute(ctx.getString(args[0]), ctx.getString(args[1]));
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('removeAttribute', (...args) => {
        node.removeAttribute(ctx.getString(args[0]));
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('hasAttribute', (...args) => {
        return node.hasAttribute(ctx.getString(args[0])) ? ctx.true : ctx.false;
      });
      method('getAttributeNames', () => {
        const arr = ctx.newArray();
        for (const n of node.getAttributeNames()) this.arrayPush(arr, ctx.newString(n));
        return arr;
      });
      // toggleAttribute(name, force?) — devuelve true si el atributo queda presente.
      method('toggleAttribute', (...args) => {
        const name = ctx.getString(args[0]);
        const hasForce = args.length > 1 && ctx.typeof(args[1]) !== 'undefined';
        const force = hasForce ? !!this.dumpBool(args[1]) : undefined;
        const present = typeof node.toggleAttribute === 'function'
          ? node.toggleAttribute(name, force)
          : (force === undefined ? !node.hasAttribute(name) : force);
        if (typeof node.toggleAttribute !== 'function') {
          if (present) node.setAttribute(name, '');
          else node.removeAttribute(name);
        }
        // Los atributos booleanos cambian validación/estado: recascada completa.
        this.engine.invalidate('style');
        return present ? ctx.true : ctx.false;
      });

      // Selección
      method('querySelector', (...args) => {
        const sel = ctx.getString(args[0]);
        const found = node.querySelector(sel);
        return found ? this.wrapNode(found) : ctx.null;
      });
      method('querySelectorAll', (...args) => {
        const sel = ctx.getString(args[0]);
        const arr = ctx.newArray();
        for (const el of node.querySelectorAll(sel)) this.arrayPush(arr, this.wrapNode(el));
        return arr;
      });
      method('matches', (...args) => {
        return node.matches(ctx.getString(args[0])) ? ctx.true : ctx.false;
      });
      method('closest', (...args) => {
        const found = node.closest(ctx.getString(args[0]));
        return found ? this.wrapNode(found) : ctx.null;
      });
      method('getBoundingClientRect', () => {
        return this.rectToJs(node);
      });
      method('getClientRects', () => {
        const arr = ctx.newArray();
        this.arrayPush(arr, this.rectToJs(node));
        return arr;
      });
      method('scrollIntoView', (...args) => {
        const box = (node as any)._primaryBox;
        if (box) this.engine.scrollElementIntoView(node);
        void args;
        return ctx.undefined;
      });

      // Manipulación de contenido
      method('cloneNode', (...args) => {
        const deep = args[0] && ctx.typeof(args[0]) !== 'undefined' ? !!ctx.getNumber(args[0]) : false;
        return this.wrapNode(node.cloneNode(deep));
      });
      method('append', (...args) => {
        for (const a of args) {
          const n = this.argToNode(a);
          if (n) node.append(n);
          else node.append(ctx.getString(a));
        }
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('prepend', (...args) => {
        const nodes = args.map(a => this.argToNode(a) ?? ctx.getString(a));
        node.prepend(...nodes);
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('remove', () => {
        node.remove();
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('replaceWith', (...args) => {
        const nodes = args.map(a => this.argToNode(a) ?? ctx.getString(a));
        node.replaceWith(...nodes);
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('insertAdjacentHTML', (...args) => {
        node.insertAdjacentHTML(ctx.getString(args[0]), ctx.getString(args[1]));
        this.engine.invalidate('layout');
        return ctx.undefined;
      });
      method('insertAdjacentElement', (...args) => {
        const pos = ctx.getString(args[0]) as any;
        const el = this.nodeFromWrapper(args[1]);
        if (el && typeof node.insertAdjacentElement === 'function') {
          node.insertAdjacentElement(pos, el);
          this.engine.invalidate('layout');
        }
        return args[1] ? args[1].dup() : ctx.undefined;
      });
      // replaceChildren(...nodes) — vacía y vuelve a llenar el nodo.
      method('replaceChildren', (...args) => {
        const nodes = args.map((a) => this.argToNode(a) ?? ctx.getString(a));
        if (typeof node.replaceChildren === 'function') node.replaceChildren(...nodes);
        this.engine.invalidate('dom');
        return ctx.undefined;
      });
      // getRootNode() — raíz del árbol (documento o fragmento).
      method('getRootNode', () => {
        if (typeof node.getRootNode === 'function') return this.wrapNode(node.getRootNode());
        let root: any = node;
        while (root.parentNode) root = root.parentNode;
        return this.wrapNode(root);
      });
      // reset() — devuelve el formulario (o sus campos) a valores iniciales.
      method('reset', () => {
        const target = node.tagName === 'FORM' ? node : node.closest?.('form');
        if (target) target.reset?.();
        this.engine.invalidate('style');
        return ctx.undefined;
      });
      // showModal() / close() para <dialog> nativo del documento objetivo.
      method('showModal', () => {
        node.setAttribute('open', '');
        this.engine.invalidate('style');
        return ctx.undefined;
      });
      method('close', (...args) => {
        node.removeAttribute('open');
        if (args[0] !== undefined) {
          try { (node as any).returnValue = ctx.getString(args[0]); } catch { /* opcional */ }
        }
        this.engine.invalidate('style');
        return ctx.undefined;
      });
      method('focus', () => {
        this.engine.requestFocus(node);
        return ctx.undefined;
      });
      method('blur', () => {
        if (this.engine.focusedElement === node) this.engine.requestFocus(null);
        return ctx.undefined;
      });
      method('click', () => {
        node.click();
        return ctx.undefined;
      });
      method('checkValidity', () => node.checkValidity() ? ctx.true : ctx.false);

      // Eventos
      this.defineEventMethods(node, obj, method, ctx);

      // classList
      const classListObj = ctx.newObject();
      const syncClassList = () => {
        const tokens = [...(node.classList as any)._set] as string[];
        ctx.setProp(classListObj, 'value', ctx.newString(node.classList.value));
        ctx.setProp(classListObj, 'length', ctx.newNumber(tokens.length));
        let i = 0;
        for (const t of tokens) {
          ctx.setProp(classListObj, String(i), ctx.newString(t));
          i++;
        }
      };
      syncClassList();
      const clMethod = (name: string, fn: (...args: QuickJSHandle[]) => any) => {
        const h = ctx.newFunction(name, (...args) => {
          try {
            const r = fn(...args);
            syncClassList();
            this.engine.invalidate('style');
            return r;
          } catch (err: any) {
            this.onError(err, name);
            return ctx.undefined;
          }
        });
        ctx.setProp(classListObj, name, h);
        h.dispose();
      };
      clMethod('add', (...args) => {
        node.classList.add(...args.map(a => ctx.getString(a)));
        return ctx.undefined;
      });
      clMethod('remove', (...args) => {
        node.classList.remove(...args.map(a => ctx.getString(a)));
        return ctx.undefined;
      });
      clMethod('toggle', (...args) => {
        const token = ctx.getString(args[0]);
        const force = args.length > 1 && args[1] !== undefined && ctx.typeof(args[1]) !== 'undefined'
          ? !!ctx.getNumber(args[1]) : undefined;
        return node.classList.toggle(token, force as any) ? ctx.true : ctx.false;
      });
      clMethod('contains', (...args) => node.classList.contains(ctx.getString(args[0])) ? ctx.true : ctx.false);
      clMethod('replace', (...args) => node.classList.replace(ctx.getString(args[0]), ctx.getString(args[1])) ? ctx.true : ctx.false);
      clMethod('item', (...args) => {
        const t = node.classList.item(ctx.getNumber(args[0]));
        return t === null ? ctx.null : ctx.newString(t);
      });
      ctx.setProp(obj, 'classList', classListObj);

      // style
      const styleObj = ctx.newObject();
      const { CAMEL_PROPS } = cssPropsForBindings();
      for (const camel of CAMEL_PROPS) {
        ctx.defineProp(styleObj, camel, {
          get: () => {
            const cs = node._computedStyle;
            const kebab = camelToKebab(camel);
            const inline = node.style?.getProp?.(camel) ?? '';
            if (inline) return ctx.newString(inline);
            return ctx.newString(cs ? cs.get(kebab) : '');
          },
          set: (v) => {
            const val = ctx.getString(v);
            node.style?.setProp?.(camel, val);
            this.engine.invalidate('style');
            return undefined;
          },
          enumerable: true, configurable: true,
        });
      }
      const styleMethod = (name: string, fn: (...args: QuickJSHandle[]) => QuickJSHandle) => {
        const h = ctx.newFunction(name, (...args) => {
          try {
            return fn(...args);
          } catch (err: any) {
            this.onError(err, name);
            return ctx.undefined;
          }
        });
        ctx.setProp(styleObj, name, h);
        h.dispose();
      };
      styleMethod('setProperty', (...args) => {
        node.style.setProperty(ctx.getString(args[0]), ctx.getString(args[1]));
        this.engine.invalidate('style');
        return ctx.undefined;
      });
      styleMethod('getPropertyValue', (...args) => ctx.newString(node.style.getPropertyValue(ctx.getString(args[0]))));
      styleMethod('removeProperty', (...args) => {
        node.style.removeProperty(ctx.getString(args[0]));
        this.engine.invalidate('style');
        return ctx.undefined;
      });
      styleMethod('getPropertyPriority', () => ctx.newString(''));
      ctx.setProp(obj, 'style', styleObj);

      // dataset
      const datasetObj = ctx.newObject();
      for (const [k, v] of node._attrs) {
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
          ctx.setProp(datasetObj, camel, ctx.newString(v));
        }
      }
      ctx.setProp(obj, 'dataset', datasetObj);
    }

    // --- Propiedades con get/set (contenido y formularios) ---
    const def = (name: string, get: () => QuickJSHandle, set?: (v: QuickJSHandle) => void) => {
      ctx.defineProp(obj, name, {
        get, set, enumerable: true, configurable: true,
      });
    };
    if (node.nodeType === 1 || node.nodeType === 9 || node.nodeType === 11) {
      def('innerHTML', () => ctx.newString(node.innerHTML), (v) => {
        node.innerHTML = ctx.getString(v);
        this.engine.invalidate('layout');
      });
      def('outerHTML', () => ctx.newString(node.outerHTML));
      def('textContent', () => ctx.newString(node.textContent ?? ''), (v) => {
        node.textContent = ctx.getString(v);
        this.engine.invalidate('layout');
      });
      def('innerText', () => ctx.newString(node.textContent ?? ''), (v) => {
        node.textContent = ctx.getString(v);
        this.engine.invalidate('layout');
      });
    }
    if (node.nodeType === 1 && ['input', 'textarea', 'select', 'option', 'button'].includes(node.tagName)) {
      def('value', () => ctx.newString(node.value ?? ''), (v) => {
        node.value = ctx.getString(v);
        this.engine.invalidate('layout');
      });
      def('type', () => ctx.newString(node.type), (v) => { node.type = ctx.getString(v); });
      def('name', () => ctx.newString(node.name ?? ''), (v) => { node.name = ctx.getString(v); });
      def('placeholder', () => ctx.newString(node.placeholder ?? ''), (v) => { node.placeholder = ctx.getString(v); });
      def('disabled', () => node.disabled ? ctx.true : ctx.false, (v) => {
        node.disabled = !!ctx.getNumber(v);
        this.engine.invalidate('style');
      });
      def('readOnly', () => node.readOnly ? ctx.true : ctx.false, (v) => { node.readOnly = this.dumpBool(v); });
      def('required', () => node.required ? ctx.true : ctx.false, (v) => { node.required = this.dumpBool(v); });
      def('maxLength', () => ctx.newNumber(node.maxLength));
      def('form', () => node.form ? this.wrapNode(node.form) : ctx.null);
      def('validity', () => {
        const vo = ctx.newObject();
        ctx.setProp(vo, 'valid', node.checkValidity() ? ctx.true : ctx.false);
        return vo;
      });
      ctx.setProp(obj, 'checkValidity', ctx.newFunction('checkValidity', () => node.checkValidity() ? ctx.true : ctx.false));
    }
    if (node.nodeType === 1 && ['input', 'option'].includes(node.tagName)) {
      def('checked', () => node.checked ? ctx.true : ctx.false, (v) => {
        node.checked = !!ctx.getNumber(v);
        this.engine.invalidate('layout');
      });
    }
    if (node.nodeType === 1) {
      // id / className
      def('id', () => ctx.newString(node.id ?? ''), (v) => { node.id = ctx.getString(v); });
      def('className', () => ctx.newString(node.className ?? ''), (v) => {
        node.className = ctx.getString(v);
        this.engine.invalidate('style');
      });
      // Geometría
      def('scrollTop', () => ctx.newNumber((node as any)._scrollY ?? 0), (v) => {
        const box = (node as any)._primaryBox;
        if (box?.scroll) {
          box.scroll.y = Math.max(0, Math.min(v ? ctx.getNumber(v) : 0, box.scroll.contentH - box.contentH));
          (node as any)._scrollY = box.scroll.y;
          this.engine.dispatchScrollEvent(node);
          this.engine.requestPaint();
        } else {
          (node as any)._scrollY = v ? ctx.getNumber(v) : 0;
        }
      });
      def('scrollLeft', () => ctx.newNumber((node as any)._scrollX ?? 0), (v) => {
        const box = (node as any)._primaryBox;
        if (box?.scroll) {
          box.scroll.x = Math.max(0, Math.min(v ? ctx.getNumber(v) : 0, box.scroll.contentW - box.contentW));
          (node as any)._scrollX = box.scroll.x;
          this.engine.requestPaint();
        } else {
          (node as any)._scrollX = v ? ctx.getNumber(v) : 0;
        }
      });
      def('scrollHeight', () => {
        const box = (node as any)._primaryBox;
        if (box?.scroll) return ctx.newNumber(box.scroll.contentH);
        return ctx.newNumber(box ? box.height : 0);
      });
      def('scrollWidth', () => {
        const box = (node as any)._primaryBox;
        if (box?.scroll) return ctx.newNumber(box.scroll.contentW);
        return ctx.newNumber(box ? box.width : 0);
      });
      def('clientHeight', () => {
        const box = (node as any)._primaryBox;
        return ctx.newNumber(box ? box.paddingBoxH : 0);
      });
      def('clientWidth', () => {
        const box = (node as any)._primaryBox;
        return ctx.newNumber(box ? box.paddingBoxW : 0);
      });
      def('offsetWidth', () => {
        const box = (node as any)._primaryBox;
        return ctx.newNumber(box ? box.width : 0);
      });
      def('offsetHeight', () => {
        const box = (node as any)._primaryBox;
        return ctx.newNumber(box ? box.height : 0);
      });
      def('offsetParent', () => {
        const box = (node as any)._primaryBox;
        void box;
        return ctx.null;
      });
      def('hidden', () => node.hidden ? ctx.true : ctx.false, (v) => {
        node.hidden = !!ctx.getNumber(v);
        this.engine.invalidate('layout');
      });
    }
  }

  private rectToJs(node: any): QuickJSHandle {
    const ctx = this.ctx!;
    // asegurar layout fresco
    this.engine.flushLayout?.();
    const box = (node as any)._primaryBox;
    const r = ctx.newObject();
    if (!box) {
      for (const k of ['top', 'left', 'right', 'bottom', 'width', 'height', 'x', 'y']) {
        ctx.setProp(r, k, ctx.newNumber(0));
      }
      return r;
    }
    const scroll = this.engine.rootScroll;
    const rect = {
      top: box.y - scroll.y, left: box.x - scroll.x,
      right: box.x + box.width - scroll.x, bottom: box.y + box.height - scroll.y,
      width: box.width, height: box.height,
      x: box.x - scroll.x, y: box.y - scroll.y,
    };
    for (const [k, v] of Object.entries(rect)) ctx.setProp(r, k, ctx.newNumber(v));
    ctx.setProp(r, 'toJSON', ctx.newFunction('toJSON', () => {
      const o = ctx.newObject();
      for (const [k2, v2] of Object.entries(rect)) ctx.setProp(o, k2, ctx.newNumber(v2));
      return o;
    }));
    return r;
  }

  private defineEventMethods(node: any, obj: QuickJSHandle, _method: any, ctx: QuickJSContext) {
    const addH = ctx.newFunction('addEventListener', (...args) => {
      try {
      const type = ctx.getString(args[0]);
      const fnHandle = args[1];
      const optsArg = args[2];
      let capture = false;
      let once = false;
      if (optsArg && ctx.typeof(optsArg) === 'object') {
        const cap = ctx.getProp(optsArg, 'capture');
        if (ctx.typeof(cap) === 'boolean') capture = this.dumpBool(cap);
        const onceH = ctx.getProp(optsArg, 'once');
        if (ctx.typeof(onceH) === 'boolean') once = this.dumpBool(onceH);
        cap.dispose(); onceH.dispose();
      } else if (optsArg && ctx.typeof(optsArg) === 'boolean') {
        capture = this.dumpBool(optsArg);
      }
      const id = this.listenerSeq++;
      const stored = fnHandle.dup();
      this.listenerHandles.set(id, { handle: stored });
        node.addEventListener(type, (ev: any) => {
        this.dispatchToListener(stored, node, ev);
      }, { capture, once });
      return ctx.undefined;
      } catch (err: any) {
        console.error('[aurora-js] addEventListener:', err?.message ?? err);
        return ctx.undefined;
      }
    });
    ctx.setProp(obj, 'addEventListener', addH);
    addH.dispose();

    const removeH = ctx.newFunction('removeEventListener', (...args) => {
      const type = ctx.getString(args[0]);
      // no podemos comparar handles fácilmente; remover por tipo (simplificación)
      if (node._listeners) {
        const list = node._listeners.get(type);
        if (list) {
          // quitar los listeners registrados desde JS (todos)
          const toRemove = list.filter(r => (r as any)._fromJs);
          for (const r of toRemove) {
            const idx = list.indexOf(r);
            if (idx >= 0) list.splice(idx, 1);
          }
        }
      }
      void args;
      return ctx.undefined;
    });
    ctx.setProp(obj, 'removeEventListener', removeH);
    removeH.dispose();

    const dispatchH = ctx.newFunction('dispatchEvent', (...args) => {
      const evWrapper = args[0];
      const type = ctx.getString(ctx.getProp(evWrapper, 'type'));
      const ev = this.jsEventToEngineEvent(evWrapper, type);
      const prevented = !dispatchEvent(node, ev);
      return ctx.newNumber(prevented ? 0 : 1);
    });
    ctx.setProp(obj, 'dispatchEvent', dispatchH);
    dispatchH.dispose();
  }

  /** Envuelve un EngineEvent para entregarlo a un listener QuickJS. */
  engineEventToJs(ev: any, targetNode: any): QuickJSHandle {
    const ctx = this.ctx!;
    const obj = ctx.newObject();
    ctx.setProp(obj, 'type', ctx.newString(ev.type));
    ctx.setProp(obj, 'bubbles', ev.bubbles ? ctx.true : ctx.false);
    ctx.setProp(obj, 'cancelable', ev.cancelable ? ctx.true : ctx.false);
    if (ev.target) this.setPropD(obj, 'target', this.wrapNode(ev.target));
    if (targetNode) this.setPropD(obj, 'currentTarget', this.wrapNode(targetNode));
    if (ev.target) this.setPropD(obj, 'srcElement', this.wrapNode(ev.target));
    const numeric = ['clientX', 'clientY', 'pageX', 'pageY', 'button', 'buttons', 'deltaX', 'deltaY', 'deltaMode'];
    for (const k of numeric) {
      if (typeof ev[k] === 'number') ctx.setProp(obj, k, ctx.newNumber(ev[k]));
    }
    for (const k of ['altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'repeat']) {
      if (typeof ev[k] === 'boolean') ctx.setProp(obj, k, ev[k] ? ctx.true : ctx.false);
    }
    for (const k of ['key', 'code', 'inputType']) {
      if (typeof ev[k] === 'string') ctx.setProp(obj, k, ctx.newString(ev[k]));
    }
    if (ev.data !== null && ev.data !== undefined) ctx.setProp(obj, 'data', ctx.newString(ev.data));
    ctx.setProp(obj, 'detail', ev.detail !== null && typeof ev.detail === 'number' ? ctx.newNumber(ev.detail) : ctx.newNumber(0));
    // métodos
    const pd = ctx.newFunction('preventDefault', () => {
      ev.preventDefault();
      return ctx.undefined;
    });
    ctx.setProp(obj, 'preventDefault', pd);
    pd.dispose();
    const sp = ctx.newFunction('stopPropagation', () => {
      ev.stopPropagation();
      return ctx.undefined;
    });
    ctx.setProp(obj, 'stopPropagation', sp);
    sp.dispose();
    const sip = ctx.newFunction('stopImmediatePropagation', () => {
      ev.stopImmediatePropagation();
      return ctx.undefined;
    });
    ctx.setProp(obj, 'stopImmediatePropagation', sip);
    sip.dispose();
    ctx.defineProp(obj, 'defaultPrevented', {
      get: () => ev.defaultPrevented ? ctx.true : ctx.false,
      set: undefined, enumerable: true, configurable: true,
    });
    return obj;
  }

  private dispatchToListener(fnHandle: QuickJSHandle, node: any, ev: any) {
    const ctx = this.ctx!;
    try {
      const evObj = this.engineEventToJs(ev, node);
      this.callFunction(fnHandle, ctx.undefined, [evObj]);
      evObj.dispose();
    } catch (err: any) {
      console.error('[aurora-js] dispatch ' + ev.type + ' →', err?.message ?? err);
    }
  }

  private jsEventToEngineEvent(wrapper: QuickJSHandle, type: string): any {
    const ctx = this.ctx!;
    const ev = new EngineEvent(type, {});
    const readNum = (name: string) => {
      const h = ctx.getProp(wrapper, name);
      const v = ctx.typeof(h) === 'number' ? ctx.getNumber(h) : 0;
      h.dispose();
      return v;
    };
    const readStr = (name: string) => {
      const h = ctx.getProp(wrapper, name);
      const v = ctx.typeof(h) === 'string' ? ctx.getString(h) : '';
      h.dispose();
      return v;
    };
    ev.clientX = readNum('clientX');
    ev.clientY = readNum('clientY');
    ev.pageX = readNum('pageX') || ev.clientX;
    ev.pageY = readNum('pageY') || ev.clientY;
    ev.key = readStr('key');
    ev.code = readStr('code');
    ev.detail = readNum('detail');
    const targetNode = this.nodeFromWrapperSafe(wrapper, 'target');
    void targetNode;
    return ev;
  }

  private nodeFromWrapperSafe(wrapper: QuickJSHandle, prop: string): any {
    const ctx = this.ctx!;
    const h = ctx.getProp(wrapper, prop);
    const node = this.nodeFromWrapper(h);
    h.dispose();
    return node;
  }

  /** Recupera el nodo del motor desde un wrapper QuickJS (o null). */
  nodeFromWrapper(handle: QuickJSHandle | null): any {
    if (!handle || !this.ctx) return null;
    const t = this.ctx.typeof(handle);
    if (t !== 'object' && t !== 'function') return null;
    const tag = this.ctx.getProp(handle, '__uid__');
    let node: any = null;
    if (this.ctx.typeof(tag) === 'number') {
      node = this.nodeByUid.get(this.ctx.getNumber(tag)) ?? null;
    }
    tag.dispose();
    return node;
  }

  private argToNode(handle: QuickJSHandle): any {
    return this.nodeFromWrapper(handle);
  }

  // -----------------------------------------------------------------------
  // Globals
  // -----------------------------------------------------------------------
  private installGlobals() {
    const ctx = this.ctx!;
    const global = ctx.global;

    const setProp = (obj: QuickJSHandle, name: string, value: QuickJSHandle) => {
      ctx.setProp(obj, name, value);
      value.dispose();
    };
    const step = (name: string, fn: () => void) => {
      try {
        fn();
      } catch (err: any) {
        console.error('[aurora-js] fallo en paso', name, ':', err?.message ?? err);
        throw err;
      }
    };

    // document
    step('document', () => {
      const doc = this.wrapNode(this.engine.document);
      setProp(global, 'document', doc);
    });

    // window = globalThis
    step('window-alias', () => {
      setProp(global, 'window', global.dup());
      setProp(global, 'self', global.dup());
      setProp(global, 'globalThis', global.dup());
      setProp(global, 'frames', global.dup());
      setProp(global, 'top', global.dup());
      setProp(global, 'parent', global.dup());
    });

    // location
    let loc: QuickJSHandle | null = null;
    step('location', () => {
    loc = ctx.newObject();
    const locGet = (name: string, value: string | (() => string)) => {
      ctx.defineProp(loc!, name, {
        get: () => ctx.newString(typeof value === 'function' ? value() : value),
        set: undefined, enumerable: true, configurable: true,
      });
    };
    const href = this.engine.currentUrl ?? 'about:blank';
    let urlObj: URL | null = null;
    try { urlObj = new URL(href, 'http://localhost/'); } catch { urlObj = null; }
    locGet('href', href);
    locGet('protocol', urlObj?.protocol ?? 'http:');
    locGet('host', urlObj?.host ?? 'localhost');
    locGet('hostname', urlObj?.hostname ?? 'localhost');
    locGet('port', urlObj?.port ?? '');
    locGet('pathname', urlObj?.pathname ?? '/');
    locGet('search', urlObj?.search ?? '');
    locGet('hash', urlObj?.hash ?? '');
    locGet('origin', urlObj?.origin ?? 'http://localhost');
    ctx.setProp(loc, 'reload', ctx.newFunction('reload', () => {
      this.engine.reloadDocument();
      return ctx.undefined;
    }));
    ctx.setProp(loc, 'assign', ctx.newFunction('assign', (...args) => {
      this.engine.navigate(ctx.getString(args[0]));
      return ctx.undefined;
    }));
    ctx.setProp(loc, 'replace', ctx.newFunction('replace', (...args) => {
      this.engine.navigate(ctx.getString(args[0]));
      return ctx.undefined;
    }));
    });
    setProp(global, 'location', loc!);

    step('navigator', () => {
    // navigator
    const nav = ctx.newObject();
    setProp(nav, 'userAgent', ctx.newString('AuroraEngine/1.0 (Motor de renderizado propio)'));
    setProp(nav, 'language', ctx.newString('es'));
    setProp(nav, 'languages', (() => { const a = ctx.newArray(); this.arrayPush(a, ctx.newString('es')); return a; })());
    setProp(nav, 'platform', ctx.newString('AuroraSandbox'));
    ctx.setProp(nav, 'sendBeacon', ctx.newFunction('sendBeacon', () => ctx.newNumber(0)));
    setProp(global, 'navigator', nav);

    });
    step('console', () => {
    // console
    const consoleObj = ctx.newObject();
    for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
      const h = ctx.newFunction(level, (...args) => {
        const parts = args.map(a => this.formatValue(a));
        this.consoleSink(level === 'debug' ? 'log' : level, parts);
        return ctx.undefined;
      });
      setProp(consoleObj, level, h);
    }
    ctx.setProp(consoleObj, 'table', ctx.newFunction('table', (...args) => {
      const parts = args.map(a => this.formatValue(a));
      this.consoleSink('log', parts);
      return ctx.undefined;
    }));
    ctx.setProp(consoleObj, 'assert', ctx.newFunction('assert', (...args) => {
      const cond = args[0] && ctx.typeof(args[0]) === 'boolean' ? this.dumpBool(args[0]) : true;
      if (!cond) {
        const parts = args.slice(1).map(a => this.formatValue(a));
        this.consoleSink('error', ['Assertion failed:', ...parts]);
      }
      return ctx.undefined;
    }));
    setProp(global, 'console', consoleObj);

    });
    step('timers', () => {
    // Timers
    ctx.setProp(global, 'setTimeout', ctx.newFunction('setTimeout', (...args) => {
      const fn = args[0];
      const ms = args[1] && ctx.typeof(args[1]) === 'number' ? ctx.getNumber(args[1]) : 0;
      const id = this.timerSeq++;
      const stored = fn.dup();
      this.timerHandles.set(id, stored);
      const extraArgs = args.slice(2).map(a => a.dup());
      this.engine.scheduleTimeout(() => {
        this.timerHandles.delete(id);
        const evArgs = extraArgs.map(a => a.dup());
        this.callFunction(stored, ctx.undefined, evArgs);
        for (const a of evArgs) a.dispose();
        stored.dispose();
        this.engine.requestPaint();
      }, Math.max(0, ms));
      return ctx.newNumber(id);
    }));
    ctx.setProp(global, 'setInterval', ctx.newFunction('setInterval', (...args) => {
      const fn = args[0];
      const ms = args[1] && ctx.typeof(args[1]) === 'number' ? ctx.getNumber(args[1]) : 0;
      const id = this.timerSeq++;
      const stored = fn.dup();
      const extraArgs = args.slice(2).map(a => a.dup());
      this.engine.scheduleInterval(() => {
        const evArgs = extraArgs.map(a => a.dup());
        this.callFunction(stored, ctx.undefined, evArgs);
        for (const a of evArgs) a.dispose();
        this.engine.requestPaint();
      }, Math.max(10, ms));
      this.timerHandles.set(id, stored);
      return ctx.newNumber(id);
    }));
    ctx.setProp(global, 'clearTimeout', ctx.newFunction('clearTimeout', (...args) => {
      const id = ctx.getNumber(args[0]);
      this.engine.clearTimer(Number(id));
      const h = this.timerHandles.get(Number(id));
      if (h) { h.dispose(); this.timerHandles.delete(Number(id)); }
      return ctx.undefined;
    }));
    ctx.setProp(global, 'clearInterval', ctx.newFunction('clearInterval', (...args) => {
      const id = ctx.getNumber(args[0]);
      this.engine.clearTimer(Number(id));
      const h = this.timerHandles.get(Number(id));
      if (h) { h.dispose(); this.timerHandles.delete(Number(id)); }
      return ctx.undefined;
    }));
    ctx.setProp(global, 'queueMicrotask', ctx.newFunction('queueMicrotask', (...args) => {
      const fn = args[0];
      const stored = fn.dup();
      Promise.resolve().then(() => {
        this.callFunction(stored, ctx.undefined, []);
        stored.dispose();
      });
      return ctx.undefined;
    }));
    ctx.setProp(global, 'requestAnimationFrame', ctx.newFunction('requestAnimationFrame', (...args) => {
      const fn = args[0];
      const id = this.timerSeq++;
      const stored = fn.dup();
      this.timerHandles.set(id, stored);
      this.engine.scheduleRaf((timestamp: number) => {
        this.timerHandles.delete(id);
        const tsH = ctx.newNumber(timestamp);
        this.callFunction(stored, ctx.undefined, [tsH]);
        tsH.dispose();
        stored.dispose();
      });
      return ctx.newNumber(id);
    }));
    ctx.setProp(global, 'cancelAnimationFrame', ctx.newFunction('cancelAnimationFrame', (...args) => {
      this.engine.cancelRaf(ctx.getNumber(args[0]));
      const id = Number(ctx.getNumber(args[0]));
      const h = this.timerHandles.get(id);
      if (h) { h.dispose(); this.timerHandles.delete(id); }
      return ctx.undefined;
    }));
    setProp(global, 'getComputedStyle', ctx.newFunction('getComputedStyle', (...args) => {
      const el = this.nodeFromWrapper(args[0]);
      if (!el) return ctx.newObject();
      return this.wrapComputedStyle(el);
    }));
    setProp(global, 'matchMedia', ctx.newFunction('matchMedia', (...args) => {
      const query = ctx.getString(args[0]);
      const mq = ctx.newObject();
      const active = this.engine.evaluateMediaQuery(query);
      ctx.setProp(mq, 'matches', active ? ctx.true : ctx.false);
      ctx.setProp(mq, 'media', ctx.newString(query));
      ctx.setProp(mq, 'addEventListener', ctx.newFunction('addEventListener', () => ctx.undefined));
      ctx.setProp(mq, 'removeEventListener', ctx.newFunction('removeEventListener', () => ctx.undefined));
      ctx.setProp(mq, 'addListener', ctx.newFunction('addListener', () => ctx.undefined));
      return mq;
    }));

    });
    step('dimensiones-de-viewport-y-scro', () => {
    // dimensiones de viewport y scroll
    const viewportGetter = (name: string, get: () => number) => {
      ctx.defineProp(global, name, {
        get: () => ctx.newNumber(get()),
        set: undefined, enumerable: true, configurable: true,
      });
    };
    viewportGetter('innerWidth', () => this.engine.viewport.width);
    viewportGetter('innerHeight', () => this.engine.viewport.height);
    viewportGetter('outerWidth', () => this.engine.viewport.width);
    viewportGetter('outerHeight', () => this.engine.viewport.height);
    viewportGetter('scrollX', () => this.engine.rootScroll.x);
    viewportGetter('pageXOffset', () => this.engine.rootScroll.x);
    viewportGetter('scrollY', () => this.engine.rootScroll.y);
    viewportGetter('pageYOffset', () => this.engine.rootScroll.y);
    viewportGetter('devicePixelRatio', () => this.engine.dpr ?? 1);

    ctx.setProp(global, 'scrollTo', ctx.newFunction('scrollTo', (...args) => {
      if (args[0] && ctx.typeof(args[0]) === 'object') {
        const topH = ctx.getProp(args[0], 'top');
        const leftH = ctx.getProp(args[0], 'left');
        const top = ctx.typeof(topH) === 'number' ? ctx.getNumber(topH) : 0;
        const left = ctx.typeof(leftH) === 'number' ? ctx.getNumber(leftH) : 0;
        topH.dispose(); leftH.dispose();
        this.engine.setRootScroll(left, top, { behavior: 'smooth' });
      } else {
        this.engine.setRootScroll(ctx.getNumber(args[0]), ctx.getNumber(args[1]), { behavior: 'smooth' });
      }
      return ctx.undefined;
    }));
    const scrollDup = ctx.getProp(global, 'scrollTo');
    ctx.setProp(global, 'scroll', scrollDup);
    scrollDup.dispose();
    ctx.setProp(global, 'scrollBy', ctx.newFunction('scrollBy', (...args) => {
      const s = this.engine.rootScroll;
      if (args[0] && ctx.typeof(args[0]) === 'object') {
        const topH = ctx.getProp(args[0], 'top');
        const leftH = ctx.getProp(args[0], 'left');
        const top = ctx.typeof(topH) === 'number' ? ctx.getNumber(topH) : 0;
        const left = ctx.typeof(leftH) === 'number' ? ctx.getNumber(leftH) : 0;
        topH.dispose(); leftH.dispose();
        this.engine.setRootScroll(s.x + left, s.y + top, { behavior: 'smooth' });
      } else {
        this.engine.setRootScroll(s.x + ctx.getNumber(args[0]), s.y + ctx.getNumber(args[1]), { behavior: 'smooth' });
      }
      return ctx.undefined;
    }));

    });
    step('performance', () => {
    // performance
    const perf = ctx.newObject();
    ctx.setProp(perf, 'now', ctx.newFunction('now', () => ctx.newNumber(performance.now())));
    setProp(global, 'performance', perf);

    });
    step('localstorage-stub-memoria', () => {
    // localStorage stub (memoria)
    const storage = ctx.newObject();
    const store = new Map<string, string>();
    ctx.setProp(storage, 'getItem', ctx.newFunction('getItem', (...args) => {
      const v = store.get(ctx.getString(args[0]));
      return v === undefined ? ctx.null : ctx.newString(v);
    }));
    ctx.setProp(storage, 'setItem', ctx.newFunction('setItem', (...args) => {
      store.set(ctx.getString(args[0]), ctx.getString(args[1]));
      return ctx.undefined;
    }));
    ctx.setProp(storage, 'removeItem', ctx.newFunction('removeItem', (...args) => {
      store.delete(ctx.getString(args[0]));
      return ctx.undefined;
    }));
    ctx.setProp(storage, 'clear', ctx.newFunction('clear', () => {
      store.clear();
      return ctx.undefined;
    }));
    setProp(global, 'localStorage', storage.dup());
    setProp(global, 'sessionStorage', storage.dup());
    storage.dispose();

    });
    step('eventos-clases-event-mouseeven', () => {
    // Eventos: clases Event/MouseEvent/KeyboardEvent/CustomEvent
    const makeEventClass = (name: string, defaults: Record<string, any>) => {
      const ctor = ctx.newFunction(name, (...args) => {
        const type = ctx.getString(args[0]);
        const result = ctx.newObject();
        ctx.setProp(result, 'type', ctx.newString(type));
        const init = args[1];
        if (init && ctx.typeof(init) === 'object') {
          for (const [k, v] of Object.entries(defaults)) {
            const h = ctx.getProp(init, k);
            const tv = ctx.typeof(h);
            if (tv === 'number') ctx.setProp(result, k, ctx.newNumber(ctx.getNumber(h)));
            else if (tv === 'string') ctx.setProp(result, k, ctx.newString(ctx.getString(h)));
            else if (tv === 'boolean') ctx.setProp(result, k, this.dumpBool(h) ? ctx.true : ctx.false);
            h.dispose();
          }
          const bubblesH = ctx.getProp(init, 'bubbles');
          if (ctx.typeof(bubblesH) === 'boolean') ctx.setProp(result, 'bubbles', this.dumpBool(bubblesH) ? ctx.true : ctx.false);
          bubblesH.dispose();
        }
        for (const [k, v] of Object.entries(defaults)) {
          const has = ctx.getProp(result, k);
          if (ctx.typeof(has) === 'undefined') {
            ctx.setProp(result, k, ctx.newNumber(v));
          }
          has.dispose();
        }
        ctx.setProp(result, 'defaultPrevented', ctx.false);
        ctx.setProp(result, 'preventDefault', ctx.newFunction('preventDefault', (...a2) => {
          ctx.setProp(a2[0], 'defaultPrevented', ctx.true);
          return ctx.undefined;
        }));
        ctx.setProp(result, 'stopPropagation', ctx.newFunction('stopPropagation', () => ctx.undefined));
        ctx.setProp(result, 'stopImmediatePropagation', ctx.newFunction('stopImmediatePropagation', () => ctx.undefined));
        return result;
      });
      setProp(global, name, ctor);
    };
    makeEventClass('Event', {});
    makeEventClass('MouseEvent', { clientX: 0, clientY: 0, pageX: 0, pageY: 0, button: 0, buttons: 0, detail: 0 });
    makeEventClass('PointerEvent', { clientX: 0, clientY: 0, button: 0, pointerId: 1 });
    makeEventClass('KeyboardEvent', { keyCode: 0, which: 0 });
    makeEventClass('WheelEvent', { deltaX: 0, deltaY: 0 });
    makeEventClass('CustomEvent', { detail: 0 });
    makeEventClass('InputEvent', { data: 0 });
    makeEventClass('FocusEvent', {});
    makeEventClass('SubmitEvent', {});
    makeEventClass('ResizeEvent', {});
    // Eventos sintéticos creados desde el documento (createEvent).
    step('createEvent', () => {
      const makeEvent = (type: string): QuickJSHandle => {
        const result = ctx.newObject();
        ctx.setProp(result, 'type', ctx.newString(type));
        ctx.setProp(result, 'bubbles', ctx.false);
        ctx.setProp(result, 'cancelable', ctx.false);
        ctx.setProp(result, 'defaultPrevented', ctx.false);
        ctx.setProp(result, 'target', ctx.null);
        ctx.setProp(result, 'currentTarget', ctx.null);
        ctx.setProp(result, 'detail', ctx.null);
        ctx.setProp(result, 'preventDefault', ctx.newFunction('preventDefault', () => {
          ctx.setProp(result, 'defaultPrevented', ctx.true);
          return ctx.undefined;
        }));
        ctx.setProp(result, 'stopPropagation', ctx.newFunction('stopPropagation', () => ctx.undefined));
        ctx.setProp(result, 'stopImmediatePropagation', ctx.newFunction('stopImmediatePropagation', () => ctx.undefined));
        return result;
      };
      const factory = ctx.newFunction('createEvent', (...args) => {
        const kind = args[0] ? ctx.getString(args[0]).toLowerCase() : '';
        const type = kind === 'mouseevent' || kind === 'mouseevents' ? 'click'
          : kind === 'keyboardevent' || kind === 'keyboardevents' ? 'keydown'
            : kind === 'customevent' ? 'custom' : 'event';
        return makeEvent(type);
      });
      ctx.setProp(this.wrapNode(this.engine.document), 'createEvent', factory);
    });

    });
    step('formdata', () => {
      // FormData y URLSearchParams se definen como clases del propio guest:
      // así `new FormData()` y `instanceof` funcionan igual que en el navegador.
      const hostEntries = ctx.newFunction('__hostFormDataEntries', (...args) => {
        const form = this.nodeFromWrapper(args[0]);
        const pairs: [string, string][] = [];
        if (form) {
          const controls = form.tagName === 'form'
            ? form.querySelectorAll('input,select,textarea')
            : [];
          for (const c of controls) {
            const name = c.getAttribute('name');
            if (!name || c.disabled) continue;
            const type = (c.getAttribute('type') ?? '').toLowerCase();
            if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image') continue;
            if (type === 'checkbox' || type === 'radio') {
              if (!c.checked) continue;
              pairs.push([name, c.value || 'on']);
              continue;
            }
            pairs.push([name, String(c.value ?? '')]);
          }
        }
        return ctx.newString(JSON.stringify(pairs));
      });
      setProp(global, '__hostFormDataEntries', hostEntries);

      const guestSource = String.raw`
(function () {
  const hostEntries = globalThis.__hostFormDataEntries;
  if (typeof hostEntries !== 'function') return;
  class FormData {
    constructor(form) {
      this._entries = [];
      if (form) {
        const raw = hostEntries(form);
        if (raw) this._entries = JSON.parse(raw);
      }
    }
    append(name, value) { this._entries.push([String(name), String(value)]); }
    set(name, value) {
      const key = String(name);
      const at = this._entries.findIndex((e) => e[0] === key);
      this._entries = this._entries.filter((e) => e[0] !== key);
      const entry = [key, String(value)];
      if (at === -1) this._entries.push(entry);
      else this._entries.splice(at, 0, entry);
    }
    get(name) {
      const key = String(name);
      const found = this._entries.find((e) => e[0] === key);
      return found ? found[1] : null;
    }
    getAll(name) {
      const key = String(name);
      return this._entries.filter((e) => e[0] === key).map((e) => e[1]);
    }
    has(name) { return this._entries.some((e) => e[0] === String(name)); }
    delete(name) {
      const key = String(name);
      this._entries = this._entries.filter((e) => e[0] !== key);
    }
    entries() { return this._entries[Symbol.iterator](); }
    keys() { return this._entries.map((e) => e[0])[Symbol.iterator](); }
    values() { return this._entries.map((e) => e[1])[Symbol.iterator](); }
    forEach(cb, thisArg) {
      for (const [k, v] of this._entries) cb.call(thisArg, v, k, this);
    }
    [Symbol.iterator]() { return this.entries(); }
  }
  class URLSearchParams {
    constructor(init) {
      this._entries = [];
      if (typeof init === 'string') {
        const src = init.replace(/^\?/, '');
        if (src) {
          for (const part of src.split('&')) {
            if (!part) continue;
            const at = part.indexOf('=');
            const k = decodeURIComponent(at < 0 ? part : part.slice(0, at));
            const v = at < 0 ? '' : decodeURIComponent(part.slice(at + 1));
            this._entries.push([k, v]);
          }
        }
      } else if (init && typeof init === 'object') {
        const source = init instanceof FormData ? init._entries : [];
        for (const [k, v] of source) this._entries.push([String(k), String(v)]);
      }
    }
    append(name, value) { this._entries.push([String(name), String(value)]); }
    set(name, value) {
      const key = String(name);
      const at = this._entries.findIndex((e) => e[0] === key);
      this._entries = this._entries.filter((e) => e[0] !== key);
      const entry = [key, String(value)];
      if (at === -1) this._entries.push(entry);
      else this._entries.splice(at, 0, entry);
    }
    get(name) {
      const key = String(name);
      const found = this._entries.find((e) => e[0] === key);
      return found ? found[1] : null;
    }
    getAll(name) {
      const key = String(name);
      return this._entries.filter((e) => e[0] === key).map((e) => e[1]);
    }
    has(name) { return this._entries.some((e) => e[0] === String(name)); }
    delete(name) {
      const key = String(name);
      this._entries = this._entries.filter((e) => e[0] !== key);
    }
    toString() {
      return this._entries
        .map((e) => encodeURIComponent(e[0]) + '=' + encodeURIComponent(e[1]))
        .join('&');
    }
    entries() { return this._entries[Symbol.iterator](); }
    keys() { return this._entries.map((e) => e[0])[Symbol.iterator](); }
    values() { return this._entries.map((e) => e[1])[Symbol.iterator](); }
    [Symbol.iterator]() { return this.entries(); }
  }
  globalThis.FormData = FormData;
  globalThis.URLSearchParams = URLSearchParams;
})();
`;
      this.evalScript(guestSource, '<aurora-formdata>');
    });

    step('alert-confirm-prompt-consola', () => {
    // alert/confirm/prompt → consola
    setProp(global, 'alert', ctx.newFunction('alert', (...args) => {
      this.consoleSink('log', ['[alert] ' + (args[0] ? ctx.getString(args[0]) : '')]);
      return ctx.undefined;
    }));
    setProp(global, 'confirm', ctx.newFunction('confirm', () => ctx.newNumber(1)));
    setProp(global, 'prompt', ctx.newFunction('prompt', () => ctx.null));
    setProp(global, 'history', (() => {
      const h = ctx.newObject();
      ctx.setProp(h, 'pushState', ctx.newFunction('pushState', () => ctx.undefined));
      ctx.setProp(h, 'replaceState', ctx.newFunction('replaceState', () => ctx.undefined));
      ctx.setProp(h, 'back', ctx.newFunction('back', () => ctx.undefined));
      ctx.setProp(h, 'forward', ctx.newFunction('forward', () => ctx.undefined));
      return h;
    })());

    });
    step('fetch-no-soportado-error-expl-', () => {
    // fetch no soportado → error explícito
    setProp(global, 'fetch', ctx.newFunction('fetch', () => {
      throw new Error('fetch() no está disponible en el motor Aurora (solo recursos locales)');
    }));
    });
    step('window-listeners', () => {
      ctx.setProp(global, 'addEventListener', ctx.newFunction('addEventListener', (...args) => {
        const type = ctx.getString(args[0]);
        const fn = args[1];
        if (fn && ctx.typeof(fn) === 'function') {
          let list = this.windowListeners.get(type);
          if (!list) { list = []; this.windowListeners.set(type, list); }
          list.push(fn.dup());
        }
        return ctx.undefined;
      }));
      ctx.setProp(global, 'removeEventListener', ctx.newFunction('removeEventListener', (...args) => {
        const type = ctx.getString(args[0]);
        const list = this.windowListeners.get(type);
        if (list) {
          // sin comparación de funciones fiable, se limpian todas las del tipo (simplificación)
          for (const h of list) h.dispose();
          this.windowListeners.delete(type);
        }
        return ctx.undefined;
      }));
    });

    step('custom-event-dispatch', () => {
      // CustomEvent helper: new CustomEvent + dispatchEvent global
      setProp(global, 'dispatchEvent', ctx.newFunction('dispatchEvent', (...args) => {
        const target = this.engine.document;
        if (target) {
          const evType = ctx.getString(ctx.getProp(args[0], 'type'));
          const ev = this.jsEventToEngineEvent(args[0], evType);
          dispatchEvent(target, ev);
        }
        return ctx.newNumber(1);
      }));
    });
  }

  /** Dispara un evento a los listeners de window registrados por la página. */
  fireWindowEvent(ev: any) {
    const ctx = this.ctx;
    if (!ctx) return;
    const list = this.windowListeners.get(ev.type);
    if (!list) return;
    const evObj = this.engineEventToJs(ev, null);
    for (const handle of [...list]) {
      try {
        this.callFunction(handle, ctx.undefined, [evObj]);
      } catch (err: any) {
        this.onError(err, 'window:' + ev.type);
      }
    }
    evObj.dispose();
  }

  /** Objeto estilo getComputedStyle (lectura de valores computados). */
  wrapComputedStyle(el: any): QuickJSHandle {
    const ctx = this.ctx!;
    const obj = ctx.newObject();
    const { KEBAB_PROPS, CAMEL_PROPS } = cssPropsForBindings();
    for (let i = 0; i < KEBAB_PROPS.length; i++) {
      const kebab = KEBAB_PROPS[i];
      const camel = CAMEL_PROPS[i];
      ctx.defineProp(obj, camel, {
        get: () => {
          this.engine.flushLayout?.();
          const cs = el._computedStyle;
          return ctx.newString(cs ? cs.get(kebab) : '');
        },
        set: undefined, enumerable: true, configurable: true,
      });
      ctx.defineProp(obj, kebab, {
        get: () => {
          const cs = el._computedStyle;
          return ctx.newString(cs ? cs.get(kebab) : '');
        },
        set: undefined, enumerable: false, configurable: true,
      });
    }
    ctx.setProp(obj, 'getPropertyValue', ctx.newFunction('getPropertyValue', (...args) => {
      const cs = el._computedStyle;
      return ctx.newString(cs ? cs.get(ctx.getString(args[0])) : '');
    }));
    return obj;
  }

  formatValue(handle: QuickJSHandle): string {
    if (!this.ctx) return '';
    const t = this.ctx.typeof(handle);
    switch (t) {
      case 'string': return this.ctx.getString(handle);
      case 'number': return String(this.ctx.getNumber(handle));
      case 'boolean': return this.dumpBool(handle) ? 'true' : 'false';
      case 'undefined': return 'undefined';
      case 'null' as any: return 'null';
      case 'function': return 'ƒ ()';
      default: {
        try {
          return JSON.stringify(this.ctx.dump(handle)) ?? String(this.ctx.dump(handle));
        } catch {
          return '[object]';
        }
      }
    }
  }
}

function camelToKebab(name: string): string {
  return name.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
}

/** Lista de propiedades CSS expuestas a los bindings (camelCase + kebab). */
export function cssPropsForBindings(): { CAMEL_PROPS: string[]; KEBAB_PROPS: string[] } {
  const kebab = [
    'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'opacity',
    'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height',
    'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border', 'border-width', 'border-style', 'border-color',
    'border-top', 'border-right', 'border-bottom', 'border-left',
    'border-radius', 'background', 'background-color', 'background-image',
    'background-size', 'background-position', 'background-repeat',
    'color', 'font', 'font-family', 'font-size', 'font-weight', 'font-style',
    'line-height', 'letter-spacing', 'word-spacing', 'text-align', 'text-transform',
    'text-decoration', 'text-shadow', 'white-space', 'vertical-align', 'text-indent',
    'box-shadow', 'box-sizing', 'overflow', 'overflow-x', 'overflow-y',
    'flex', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
    'justify-content', 'align-items', 'align-self', 'align-content', 'gap', 'row-gap', 'column-gap', 'order',
    'grid-template-columns', 'grid-template-rows', 'grid-column', 'grid-row', 'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end',
    'transform', 'transform-origin', 'transition', 'transition-property', 'transition-duration',
    'transition-timing-function', 'transition-delay',
    'animation', 'animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay', 'animation-iteration-count', 'animation-fill-mode',
    'visibility', 'cursor', 'pointer-events', 'object-fit', 'object-position',
    'border-collapse', 'border-spacing', 'table-layout', 'list-style', 'list-style-type', 'list-style-position',
    'outline', 'outline-width', 'outline-style', 'outline-color', 'resize', 'user-select', 'direction', 'content',
  ];
  return { KEBAB_PROPS: kebab, CAMEL_PROPS: kebab.map(camelToKebabInverse) };
}

function camelToKebabInverse(kebab: string): string {
  return kebab.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

export { Scope, shouldInterruptAfterDeadline };
