import { guestBootstrap } from './runtime/guest.js';

async function loadQuickJS() {
  if (typeof window !== 'undefined') {
    const [{ newQuickJSWASMModuleFromVariant }, { default: RELEASE_SYNC }, { default: QuickJSRaw }, { default: wasmURL }] = await Promise.all([
      import('quickjs-emscripten-core'),
      import('@jitl/quickjs-wasmfile-release-sync'),
      import('@jitl/quickjs-wasmfile-release-sync/emscripten-module'),
      import('./runtime/quickjs-wasm.js'),
    ]);
    return newQuickJSWASMModuleFromVariant({
      ...RELEASE_SYNC,
      importModuleLoader: async () => () => QuickJSRaw({ locateFile: () => wasmURL }),
    });
  }
  const nodePackage = 'quickjs-emscripten';
  const { getQuickJS } = await import(/* @vite-ignore */ nodePackage);
  return getQuickJS();
}

export class JavaScriptRuntime {
  static async create(engine) {
    const runtime = new JavaScriptRuntime(engine);
    await runtime.initialize();
    return runtime;
  }

  constructor(engine) {
    this.engine = engine;
    this.vm = null;
    this.runtime = null;
    this.deadline = Infinity;
    this.nodes = new Map();
    this.listeners = new Map();
    this.events = new Map();
    this.timers = new Map();
    this.rafs = new Map();
    this.inlineHandlers = new Map();
    this.storage = new Map();
    this.nextTimerId = 1;
    this.nextEventId = 1;
    this.nextListenerId = 1;
    this.disposed = false;
  }

  async initialize() {
    const QuickJS = await loadQuickJS();
    this.runtime = QuickJS.newRuntime();
    this.runtime.setMemoryLimit(64 * 1024 * 1024);
    this.runtime.setMaxStackSize(512 * 1024);
    this.runtime.setInterruptHandler(() => performance.now() > this.deadline);
    this.vm = this.runtime.newContext();
    this.indexNodes();
    this.installHost();
    const result = this.vm.evalCode(guestBootstrap, '<webrender-guest>');
    if (result.error) {
      const message = this.errorMessage(result.error);
      result.error.dispose();
      throw new Error(`No se pudo inicializar QuickJS: ${message}`);
    }
    result.value.dispose();
    this.wrapFunction = this.vm.getProp(this.vm.global, '__wrap');
    this.makeEventFunction = this.vm.getProp(this.vm.global, '__makeEvent');
    this.executePendingJobs();
  }

  indexNodes() {
    const visit = (node) => {
      this.nodes.set(node._id, node);
      for (const child of node.childNodes) visit(child);
    };
    visit(this.engine.document);
  }

  node(id) {
    const numeric = Number(id);
    return this.nodes.get(numeric) || null;
  }

  register(node) {
    if (node?._id) this.nodes.set(node._id, node);
    return node;
  }

  installHost() {
    const host = this.vm.newObject();
    const methods = this.hostMethods();
    for (const [name, implementation] of Object.entries(methods)) {
      const handle = this.vm.newFunction(name, implementation);
      this.vm.setProp(host, name, handle);
      handle.dispose();
    }
    this.vm.setProp(this.vm.global, '__host', host);
    host.dispose();
  }

  hostMethods() {
    const vm = this.vm;
    const n = (handle) => this.node(vm.getNumber(handle));
    const s = (handle) => vm.getString(handle);
    const num = (handle) => vm.getNumber(handle);
    const id = (node) => node?._id ?? null;
    const array = (values) => this.newArray(values);
    const exposeNode = (node) => this.register(node);
    const children = (node) => node?.childNodes.map((child) => child._id) || [];
    const elements = (node) => node?.children.map((child) => child._id) || [];
    const query = (node, selector, all) => (all ? node.querySelectorAll(selector) : [node.querySelector(selector)]).filter(Boolean).map((child) => child._id);
    const requireNode = (handle) => {
      const node = n(handle);
      if (!node) throw new Error('NotFoundError: el nodo ya no existe');
      return node;
    };

    return {
      documentId: () => this.ret(this.engine.document._id),
      documentElement: (handle) => this.ret(id(n(handle)?.ownerDocument?.documentElement)),
      head: (handle) => this.ret(id(n(handle)?.ownerDocument?.head)),
      body: (handle) => this.ret(id(n(handle)?.ownerDocument?.body)),
      readyState: (handle) => this.ret(n(handle)?.ownerDocument?.readyState || 'complete'),
      titleGet: (handle) => this.ret(n(handle)?.ownerDocument?.title || ''),
      titleSet: (handle, value) => { n(handle).ownerDocument.title = s(value); return this.ret(); },
      activeElement: (handle) => this.ret(id(n(handle)?.ownerDocument?.activeElement)),
      viewport: () => this.newObject({ width: this.engine.viewport.width, height: this.engine.viewport.height, dpr: this.engine.dpr || 1 }),
      now: () => this.ret(performance.now()),
      nodeType: (handle) => this.ret(n(handle)?.nodeType ?? 0),
      nodeName: (handle) => this.ret(n(handle)?.nodeName || ''),
      localName: (handle) => this.ret(n(handle)?.localName || ''),
      namespace: (handle) => this.ret(n(handle)?.namespaceURI || ''),
      parent: (handle) => this.ret(id(n(handle)?.parentNode)),
      parentElement: (handle) => this.ret(id(n(handle)?.parentElement)),
      children: (handle) => array(children(n(handle))),
      elementChildren: (handle) => array(elements(n(handle))),
      firstChild: (handle) => this.ret(id(n(handle)?.firstChild)),
      lastChild: (handle) => this.ret(id(n(handle)?.lastChild)),
      nextSibling: (handle) => this.ret(id(n(handle)?.nextSibling)),
      previousSibling: (handle) => this.ret(id(n(handle)?.previousSibling)),
      connected: (handle) => this.ret(Boolean(n(handle)?.isConnected)),
      root: (handle) => this.ret(id(n(handle)?.getRootNode())),
      textGet: (handle) => this.ret(n(handle)?.textContent || ''),
      textSet: (handle, value) => { requireNode(handle).textContent = s(value); return this.ret(); },
      appendChild: (handle, child) => { requireNode(handle).appendChild(requireNode(child)); return this.ret(id(n(child))); },
      prependChild: (handle, child) => { const node = requireNode(child); requireNode(handle).prepend(node); return this.ret(id(node)); },
      insertBefore: (handle, child, reference) => { const node = requireNode(child); requireNode(handle).insertBefore(node, reference && vm.typeof(reference) !== 'null' ? requireNode(reference) : null); return this.ret(id(node)); },
      removeChild: (handle, child) => { const node = requireNode(child); requireNode(handle).removeChild(node); return this.ret(id(node)); },
      replaceChildren: (handle) => { requireNode(handle).replaceChildren(); return this.ret(); },
      clone: (handle, deep) => this.ret(id(exposeNode(requireNode(handle).cloneNode(Boolean(num(deep)))))),
      contains: (handle, other) => this.ret(Boolean(n(handle)?.contains(n(other)))),
      innerHTMLGet: (handle) => this.ret(n(handle)?.innerHTML || ''),
      innerHTMLSet: (handle, value) => { requireNode(handle).innerHTML = s(value); return this.ret(); },
      outerHTMLGet: (handle) => this.ret(n(handle)?.outerHTML || ''),
      outerHTMLSet: (handle, value) => { requireNode(handle).outerHTML = s(value); return this.ret(); },
      valueGet: (handle) => this.ret(n(handle)?.value ?? ''),
      valueSet: (handle, value) => { const node = requireNode(handle); node.value = s(value); this.engine.invalidate(); return this.ret(); },
      checkedGet: (handle) => this.ret(Boolean(n(handle)?.checked)),
      checkedSet: (handle, value) => { const node = requireNode(handle); node.checked = Boolean(num(value)); if (node.checked) node.setAttribute('checked', ''); else node.removeAttribute('checked'); this.engine.invalidate(); return this.ret(); },
      rect: (handle) => this.ret(this.engine.layout.getBoundingClientRect(n(handle))),
      scrollSize: (handle) => {
        const box = this.engine.layout.getBox(n(handle));
        return this.newObject({ width: Math.round(box?.scrollWidth || box?.borderBoxWidth || 0), height: Math.round(box?.scrollHeight || box?.borderBoxHeight || 0) });
      },
      attributeGet: (handle, name) => this.ret(n(handle)?.getAttribute(s(name))),
      attributeHas: (handle, name) => this.ret(Boolean(n(handle)?.hasAttribute(s(name)))),
      attributeSet: (handle, name, value) => { requireNode(handle).setAttribute(s(name), s(value)); return this.ret(); },
      attributeRemove: (handle, name) => { requireNode(handle).removeAttribute(s(name)); return this.ret(); },
      attributeToggle: (handle, name, force) => {
        const node = requireNode(handle);
        const hasForce = vm.typeof(force) !== 'null' && vm.typeof(force) !== 'undefined';
        return this.ret(node.toggleAttribute(s(name), hasForce ? Boolean(num(force)) : undefined));
      },
      attributeNames: (handle) => array(n(handle)?.getAttributeNames() || []),
      matches: (handle, selector) => this.ret(Boolean(n(handle)?.matches(s(selector)))),
      closest: (handle, selector) => this.ret(id(n(handle)?.closest(s(selector)))),
      querySelector: (handle, selector) => this.ret(query(n(handle), s(selector), false)[0] ?? null),
      querySelectorAll: (handle, selector) => array(query(n(handle), s(selector), true)),
      insertAdjacentHTML: (handle, position, html) => { requireNode(handle).insertAdjacentHTML(s(position), s(html)); return this.ret(); },
      insertAdjacentElement: (handle, position, element) => { requireNode(handle).insertAdjacentElement(s(position), requireNode(element)); return this.ret(id(n(element))); },
      classList: (handle, action, tokens) => {
        const list = requireNode(handle).classList;
        const eventAction = s(action);
        const parts = s(tokens).split(/\s+/).filter(Boolean);
        if (eventAction === 'contains') return this.ret(list.contains(parts[0]));
        if (eventAction === 'toggle') return this.ret(list.toggle(parts[0], parts[1] ? parts[1] === 'true' : undefined));
        if (eventAction === 'replace') return this.ret(list.replace(parts[0], parts[1]));
        list[eventAction](...parts);
        return this.ret();
      },
      dataset: (handle, key) => this.ret(n(handle)?.dataset.get(s(key)) ?? null),
      datasetSet: (handle, key, value) => { const node = requireNode(handle); const name = `data-${s(key).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`; node.setAttribute(name, s(value)); return this.ret(); },
      datasetRemove: (handle, key) => { requireNode(handle).dataset.remove(s(key)); return this.ret(); },
      styleGet: (handle, property) => {
        const node = requireNode(handle);
        if (s(property) === 'cssText') return this.ret(node.style.cssText);
        return this.ret(node.style.getPropertyValue(s(property)));
      },
      styleSet: (handle, property, value, priority) => { requireNode(handle).style.setProperty(s(property), s(value), s(priority)); return this.ret(); },
      styleRemove: (handle, property) => this.ret(requireNode(handle).style.removeProperty(s(property))),
      styleCssText: (handle, value) => { requireNode(handle).style.cssText = s(value); return this.ret(); },
      computedStyle: (handle) => this.ret(this.engine.styleEngine.getComputedStyle(n(handle))),
      createElement: (handle, name) => this.ret(id(exposeNode(n(handle).ownerDocument.createElement(s(name))))),
      createElementNS: (handle, namespace, name) => this.ret(id(exposeNode(n(handle).ownerDocument.createElementNS(s(namespace), s(name))))),
      createTextNode: (handle, data) => this.ret(id(exposeNode(n(handle).ownerDocument.createTextNode(s(data))))),
      createComment: (handle, data) => this.ret(id(exposeNode(n(handle).ownerDocument.createComment(s(data))))),
      createFragment: (handle) => this.ret(id(exposeNode(n(handle).ownerDocument.createDocumentFragment()))),
      getElementById: (handle, value) => this.ret(id(n(handle).ownerDocument.getElementById(s(value)))),
      elementsByTagName: (handle, value) => array(n(handle).ownerDocument.getElementsByTagName(s(value)).map((node) => node._id)),
      elementsByClassName: (handle, value) => array(n(handle).ownerDocument.getElementsByClassName(s(value)).map((node) => node._id)),
      focus: (handle) => { this.engine.focusElement(n(handle)); return this.ret(); },
      blur: (handle) => { this.engine.focusElement(null); return this.ret(); },
      click: (handle) => { this.engine.activateElement(n(handle)); return this.ret(); },
      scrollIntoView: (handle) => {
        const rect = this.engine.layout.getBoundingClientRect(n(handle));
        this.engine.scrollTo(this.engine.scrollX, rect.y + this.engine.scrollY - 20);
        return this.ret();
      },
      resetForm: (handle) => { this.engine.events?.resetForm(requireNode(handle)); return this.ret(); },
      addEventListener: (handle, type, callback, capture, once) => {
        const target = requireNode(handle);
        const eventType = s(type);
        const listenerId = this.nextListenerId++;
        const idHandle = vm.newNumber(listenerId);
        vm.setProp(callback, '__wrListenerId', idHandle);
        idHandle.dispose();
        const key = target._id;
        if (!this.listeners.has(key)) this.listeners.set(key, new Map());
        const map = this.listeners.get(key);
        if (!map.has(eventType)) map.set(eventType, []);
        map.get(eventType).push({ id: listenerId, callback: callback.dup(), capture: Boolean(num(capture)), once: Boolean(num(once)) });
        return this.ret(listenerId);
      },
      removeEventListener: (handle, type, listenerId) => {
        const map = this.listeners.get(num(handle))?.get(s(type)) || [];
        const index = map.findIndex((entry) => entry.id === num(listenerId));
        if (index !== -1) { map[index].callback.dispose(); map.splice(index, 1); }
        return this.ret();
      },
      createEvent: (handle, type, init) => {
        const eventId = this.nextEventId++;
        let options = {};
        try { options = JSON.parse(s(init) || '{}'); } catch { /* invalid event init */ }
        this.events.set(eventId, { id: eventId, type: s(type), target: n(handle), options, prevented: false, stopped: false, immediate: false });
        return this.ret(eventId);
      },
      dispatchExisting: (handle, eventId) => this.dispatchEventState(num(eventId), n(handle)),
      eventPrevent: (handle) => { const event = this.events.get(num(handle)); if (event) event.prevented = true; return this.ret(); },
      eventStop: (handle) => { const event = this.events.get(num(handle)); if (event) event.stopped = true; return this.ret(); },
      eventStopImmediate: (handle) => { const event = this.events.get(num(handle)); if (event) { event.stopped = true; event.immediate = true; } return this.ret(); },
      setTimeout: (handle, delay, args) => this.scheduleTimer(handle, num(delay), false, args),
      setInterval: (handle, delay, args) => this.scheduleTimer(handle, num(delay), true, args),
      clearTimer: (handle) => { this.clearTimer(num(handle)); return this.ret(); },
      raf: (handle) => {
        if (this.rafs.size >= 100) throw new Error('Demasiadas solicitudes requestAnimationFrame');
        const rafId = this.nextTimerId++;
        this.rafs.set(rafId, handle.dup());
        return this.ret(rafId);
      },
      cancelRaf: (handle) => { const id = num(handle); this.rafs.get(id)?.dispose(); this.rafs.delete(id); return this.ret(); },
      console: (handle, message) => { this.engine.consoleMessage(s(handle), s(message)); return this.ret(); },
      locationGet: (handle) => {
        const url = this.engine.documentURL;
        const parsed = new URL(url);
        const key = s(handle);
        return this.ret(key === 'hash' ? parsed.hash : key === 'pathname' ? parsed.pathname : key === 'origin' ? parsed.origin : parsed.href);
      },
      locationAssign: (handle) => { this.engine.consoleMessage('info', `location.assign no navega fuera del documento aislado: ${s(handle)}`); return this.ret(); },
      reload: () => { this.engine.reload(); return this.ret(); },
      storageGet: (handle) => this.ret(this.storage.get(s(handle)) ?? null),
      storageSet: (handle, value) => { this.storage.set(s(handle), s(value)); return this.ret(); },
      storageRemove: (handle) => { this.storage.delete(s(handle)); return this.ret(); },
      storageClear: () => { this.storage.clear(); return this.ret(); },
      storageKey: (handle) => this.ret([...this.storage.keys()][num(handle)] ?? null),
      storageLength: () => this.ret(this.storage.size),
      alert: (handle) => { this.engine.consoleMessage('info', `alert: ${s(handle)}`); return this.ret(); },
      fetch: (handle, options) => {
        const deferred = vm.newPromise();
        const url = s(handle);
        let config = {};
        try { config = JSON.parse(s(options) || '{}'); } catch { /* invalid fetch options */ }
        this.engine.resources.fetchText(url, config).then((text) => {
          if (this.disposed) return;
          const value = vm.newString(text);
          deferred.resolve(value);
          value.dispose();
          this.executePendingJobs();
        }).catch((error) => {
          if (this.disposed) return;
          const value = vm.newString(error.message);
          deferred.reject(value);
          value.dispose();
          this.executePendingJobs();
        });
        return deferred.handle;
      },
    };
  }

  ret(value) {
    if (value === undefined) return this.vm.undefined;
    if (value === null) return this.vm.null;
    if (typeof value === 'boolean') return value ? this.vm.true : this.vm.false;
    if (typeof value === 'number') return this.vm.newNumber(value);
    if (typeof value === 'string') return this.vm.newString(value);
    if (Array.isArray(value)) return this.newArray(value);
    return this.vm.newString(JSON.stringify(value));
  }

  newArray(values) {
    const handle = this.vm.newArray();
    values.forEach((value, index) => {
      const item = this.ret(value);
      this.vm.setProp(handle, index, item);
      item.dispose();
    });
    const length = this.vm.newNumber(values.length);
    this.vm.setProp(handle, 'length', length);
    length.dispose();
    return handle;
  }

  newObject(values) {
    const handle = this.vm.newObject();
    for (const [key, value] of Object.entries(values)) {
      const property = this.ret(value);
      this.vm.setProp(handle, key, property);
      property.dispose();
    }
    return handle;
  }

  callWithHandles(func, thisArg, args) {
    const result = this.vm.callFunction(func, thisArg, ...args);
    for (const arg of args) arg.dispose();
    return result;
  }

  execute(code, filename = '<inline>') {
    if (this.disposed) return;
    this.deadline = performance.now() + 1000;
    const result = this.vm.evalCode(code, filename);
    this.deadline = Infinity;
    if (result.error) {
      this.engine.consoleMessage('error', `${filename}: ${this.errorMessage(result.error)}`);
      result.error.dispose();
      return false;
    }
    result.value.dispose();
    this.executePendingJobs();
    return true;
  }

  evaluateValue(expression) {
    const result = this.vm.evalCode(expression, '<probe>');
    if (result.error) {
      const message = this.errorMessage(result.error);
      result.error.dispose();
      throw new Error(message);
    }
    const value = this.vm.dump(result.value);
    result.value.dispose();
    return value;
  }

  executePendingJobs(maxJobs = 100) {
    if (this.disposed) return;
    this.deadline = performance.now() + 100;
    const result = this.runtime.executePendingJobs(maxJobs);
    this.deadline = Infinity;
    if (result.error) {
      this.engine.consoleMessage('error', `QuickJS job: ${this.errorMessage(result.error)}`);
      result.error.dispose();
    }
  }

  scheduleTimer(callback, delay, interval, argsHandle) {
    if (this.timers.size >= 200) throw new Error('Se alcanzó el límite de 200 temporizadores');
    const timerId = this.nextTimerId++;
    let args = [];
    try { args = JSON.parse(this.vm.getString(argsHandle) || '[]'); } catch { /* invalid timer args */ }
    const entry = { id: timerId, callback: callback.dup(), nativeId: null, interval, args };
    this.timers.set(timerId, entry);
    if (interval) entry.nativeId = setInterval(() => this.invokeTimer(timerId), Math.min(delay, 60000));
    else entry.nativeId = setTimeout(() => this.invokeTimer(timerId, true), Math.min(delay, 60000));
    return this.ret(timerId);
  }

  invokeTimer(timerId, oneShot = false) {
    const entry = this.timers.get(timerId);
    if (!entry || this.disposed) { if (oneShot) { this.nodes; } return; }
    this.deadline = performance.now() + 200;
    const args = entry.args.map((arg) => this.ret(arg));
    const result = this.vm.callFunction(entry.callback, this.vm.undefined, ...args);
    for (const arg of args) arg.dispose();
    this.deadline = Infinity;
    if (result.error) {
      this.engine.consoleMessage('error', `Temporizador: ${this.errorMessage(result.error)}`);
      result.error.dispose();
    } else result.value.dispose();
    if (oneShot) { entry.callback.dispose(); this.timers.delete(timerId); }
    this.executePendingJobs();
  }

  clearTimer(timerId) {
    const entry = this.timers.get(timerId);
    if (!entry) return;
    entry.interval ? clearInterval(entry.nativeId) : clearTimeout(entry.nativeId);
    entry.callback.dispose();
    this.timers.delete(timerId);
  }

  runAnimationFrame(time) {
    if (this.disposed) return;
    const entries = [...this.rafs.entries()];
    this.rafs.clear();
    for (const [rafId, callback] of entries) {
      this.deadline = performance.now() + 100;
      const timeHandle = this.vm.newNumber(time);
      const result = this.vm.callFunction(callback, this.vm.undefined, timeHandle);
      timeHandle.dispose();
      callback.dispose();
      this.deadline = Infinity;
      if (result.error) {
        this.engine.consoleMessage('error', `requestAnimationFrame: ${this.errorMessage(result.error)}`);
        result.error.dispose();
      } else result.value.dispose();
    }
    this.executePendingJobs();
  }

  dispatchEvent(type, target, init = {}) {
    if (this.disposed || !target) return { defaultPrevented: false };
    const state = { id: this.nextEventId++, type, target, options: { bubbles: init.bubbles ?? true, cancelable: init.cancelable ?? true }, prevented: false, stopped: false, immediate: false, init };
    this.events.set(state.id, state);
    const resultHandle = this.dispatchEventState(state.id, target);
    const result = this.vm.dump(resultHandle);
    resultHandle.dispose();
    this.events.delete(state.id);
    return result;
  }

  dispatchEventState(eventId, target) {
    const state = this.events.get(eventId);
    if (!state || !target) return this.newObject({ defaultPrevented: false, propagationStopped: false });
    const eventHandle = this.callWithHandles(this.makeEventFunction, this.vm.undefined, [this.vm.newString(state.type), this.vm.newNumber(target._id), this.vm.newString(JSON.stringify(state.options || {})), this.vm.newNumber(eventId)]);
    if (eventHandle.error) {
      this.engine.consoleMessage('error', `Evento: ${this.errorMessage(eventHandle.error)}`);
      eventHandle.error.dispose();
      return this.newObject({ defaultPrevented: false, propagationStopped: false });
    }
    for (const [key, value] of Object.entries(state.init || {})) {
      if (value === undefined || typeof value === 'object') continue;
      const property = this.ret(value);
      this.vm.setProp(eventHandle.value, key, property);
      property.dispose();
    }
    const path = [];
    for (let current = target; current; current = current.parentNode) path.push(current);
    const invoke = (node, capture) => {
      if (state.stopped) return;
      const listeners = [...(this.listeners.get(node._id)?.get(state.type) || [])];
      for (const listener of listeners) {
        if (listener.capture !== capture) continue;
        if (listener.once) {
          const index = (this.listeners.get(node._id)?.get(state.type) || []).indexOf(listener);
          if (index !== -1) this.listeners.get(node._id).get(state.type).splice(index, 1);
        }
        const current = this.callWithHandles(this.wrapFunction, this.vm.undefined, [this.vm.newNumber(node._id)]);
        if (!current.error) {
          this.vm.setProp(eventHandle.value, 'currentTarget', current.value);
          this.deadline = performance.now() + 200;
          const result = this.vm.callFunction(listener.callback, current.value, eventHandle.value);
          this.deadline = Infinity;
          current.value.dispose();
          if (result.error) {
            this.engine.consoleMessage('error', `${state.type}: ${this.errorMessage(result.error)}`);
            result.error.dispose();
          } else result.value.dispose();
        } else current.error.dispose();
        if (listener.once) listener.callback.dispose();
        if (state.immediate) { state.stopped = true; break; }
      }
      const inline = node.getAttribute?.(`on${state.type}`);
      if (inline && !state.stopped) {
        let handler = this.inlineHandlers.get(node);
        if (!handler) {
          const compiled = this.vm.evalCode(`(function(event){\n${inline}\n})`, `<inline:${node._id}>`);
          if (compiled.error) { compiled.error.dispose(); handler = null; }
          else { handler = compiled.value; this.inlineHandlers.set(node, handler); }
        }
        if (handler) {
          const current = this.callWithHandles(this.wrapFunction, this.vm.undefined, [this.vm.newNumber(node._id)]);
          if (!current.error) {
            this.vm.setProp(eventHandle.value, 'currentTarget', current.value);
            const result = this.vm.callFunction(handler, current.value, eventHandle.value);
            current.value.dispose();
            if (result.error) { result.error.dispose(); } else result.value.dispose();
          } else current.error.dispose();
        }
      }
    };
    if (state.options.bubbles !== false) {
      for (let index = path.length - 1; index >= 0; index--) invoke(path[index], true);
      for (const node of path) invoke(node, false);
    } else invoke(target, false);
    const output = this.newObject({ defaultPrevented: state.prevented, propagationStopped: state.stopped });
    eventHandle.value.dispose();
    return output;
  }

  errorMessage(error) {
    try {
      const value = this.vm.dump(error);
      if (typeof value === 'string') return value;
      if (value?.message) return value.stack ? `${value.name}: ${value.message}\n${value.stack}` : value.message;
      return JSON.stringify(value);
    } catch { return 'Error de ejecución desconocido'; }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const timerId of [...this.timers.keys()]) this.clearTimer(timerId);
    for (const callback of this.rafs.values()) callback.dispose();
    this.rafs.clear();
    for (const map of this.listeners.values()) for (const listeners of map.values()) for (const listener of listeners) listener.callback.dispose();
    this.listeners.clear();
    for (const handler of this.inlineHandlers.values()) handler.dispose();
    this.inlineHandlers.clear();
    this.wrapFunction?.dispose();
    this.makeEventFunction?.dispose();
    this.vm?.dispose();
    this.runtime?.dispose();
  }
}
