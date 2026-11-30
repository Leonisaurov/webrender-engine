export const guestBootstrap = String.raw`
const __host = globalThis.__host;
const __wrappers = new Map();
const __listenerIds = new WeakMap();
function __wrap(id) {
  if (id === null || id === undefined) return null;
  const key = Number(id);
  if (__wrappers.has(key)) return __wrappers.get(key);
  const type = __host.nodeType(key);
  const node = type === 9 ? new Document(key) : type === 1 ? new Element(key) : new Node(key);
  __wrappers.set(key, node);
  return node;
}
function __json(value) { return value ? JSON.parse(value) : null; }
function __rect(id) { return __json(__host.rect(id)); }

class Event {
  constructor(type, options = {}) {
    this.type = String(type);
    this.bubbles = Boolean(options.bubbles);
    this.cancelable = Boolean(options.cancelable);
    this.composed = Boolean(options.composed);
    this.detail = options.detail;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this._id = null;
  }
  preventDefault() { if (this.cancelable && this._id !== null) __host.eventPrevent(this._id); else this.defaultPrevented = true; }
  stopPropagation() { if (this._id !== null) __host.eventStop(this._id); }
  stopImmediatePropagation() { if (this._id !== null) __host.eventStopImmediate(this._id); }
}
class CustomEvent extends Event {
  constructor(type, options = {}) { super(type, options); this.detail = options.detail; }
}
class KeyboardEvent extends Event {
  constructor(type, options = {}) { super(type, options); this.key = options.key || ''; this.code = options.code || ''; this.ctrlKey = Boolean(options.ctrlKey); this.metaKey = Boolean(options.metaKey); this.shiftKey = Boolean(options.shiftKey); this.altKey = Boolean(options.altKey); this.repeat = Boolean(options.repeat); }
}
class MouseEvent extends Event {
  constructor(type, options = {}) { super(type, options); this.clientX = options.clientX || 0; this.clientY = options.clientY || 0; this.button = options.button || 0; this.buttons = options.buttons || 0; }
}

class Node {
  constructor(id) { this.__id = id; }
  get nodeType() { return __host.nodeType(this.__id); }
  get nodeName() { return __host.nodeName(this.__id); }
  get parentNode() { return __wrap(__host.parent(this.__id)); }
  get parentElement() { return __wrap(__host.parentElement(this.__id)); }
  get childNodes() { return __host.children(this.__id).map(__wrap); }
  get children() { return __host.elementChildren(this.__id).map(__wrap); }
  get firstChild() { return __wrap(__host.firstChild(this.__id)); }
  get lastChild() { return __wrap(__host.lastChild(this.__id)); }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  get nextSibling() { return __wrap(__host.nextSibling(this.__id)); }
  get previousSibling() { return __wrap(__host.previousSibling(this.__id)); }
  get nextElementSibling() { const p = this.parentElement; return p ? p.children[p.children.indexOf(this) + 1] || null : null; }
  get previousElementSibling() { const p = this.parentElement; return p ? p.children[p.children.indexOf(this) - 1] || null : null; }
  get isConnected() { return __host.connected(this.__id); }
  get textContent() { return __host.textGet(this.__id); }
  set textContent(value) { __host.textSet(this.__id, String(value)); }
  get nodeValue() { return this.textContent; }
  set nodeValue(value) { this.textContent = value; }
  appendChild(child) { __host.appendChild(this.__id, child.__id); return child; }
  append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? document.createTextNode(node) : node); }
  prepend(...nodes) { for (let i = nodes.length - 1; i >= 0; i--) __host.prependChild(this.__id, (typeof nodes[i] === 'string' ? document.createTextNode(nodes[i]) : nodes[i]).__id); }
  insertBefore(node, reference) { __host.insertBefore(this.__id, node.__id, reference ? reference.__id : null); return node; }
  removeChild(node) { __host.removeChild(this.__id, node.__id); return node; }
  remove() { const p = this.parentNode; if (p) p.removeChild(this); }
  replaceChild(node, old) { this.insertBefore(node, old); this.removeChild(old); return old; }
  replaceChildren(...nodes) { __host.replaceChildren(this.__id); this.append(...nodes); }
  before(...nodes) { const p = this.parentNode; if (p) for (const node of nodes) p.insertBefore(typeof node === 'string' ? document.createTextNode(node) : node, this); }
  after(...nodes) { const p = this.parentNode; if (p) for (let i = nodes.length - 1; i >= 0; i--) p.insertBefore(typeof nodes[i] === 'string' ? document.createTextNode(nodes[i]) : nodes[i], this.nextSibling); }
  replaceWith(...nodes) { this.before(...nodes); this.remove(); }
  cloneNode(deep = false) { return __wrap(__host.clone(this.__id, Boolean(deep))); }
  contains(node) { return __host.contains(this.__id, node.__id); }
  getRootNode() { return __wrap(__host.root(this.__id)); }
  addEventListener(type, callback, options = {}) {
    if (typeof callback !== 'function') return;
    const eventType = String(type);
    const capture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
    const id = __host.addEventListener(this.__id, eventType, callback, capture, Boolean(options && options.once));
    let records = __listenerIds.get(callback);
    if (!records) { records = []; __listenerIds.set(callback, records); }
    records.push({ target: this.__id, type: eventType, capture, id });
  }
  removeEventListener(type, callback, options = {}) {
    const eventType = String(type);
    const capture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
    const records = __listenerIds.get(callback) || [];
    const index = records.findIndex(record => record.target === this.__id && record.type === eventType && record.capture === capture);
    if (index !== -1) {
      const record = records.splice(index, 1)[0];
      __host.removeEventListener(this.__id, eventType, record.id);
    }
  }
  dispatchEvent(event) { event._id = __host.createEvent(this.__id, event.type, JSON.stringify({ bubbles: event.bubbles, cancelable: event.cancelable })); const result = __host.dispatchExisting(this.__id, event._id); event.defaultPrevented = result.defaultPrevented; return !result.defaultPrevented; }
}

class Element extends Node {
  get localName() { return __host.localName(this.__id).toLowerCase(); }
  get tagName() { return __host.localName(this.__id).toUpperCase(); }
  get namespaceURI() { return __host.namespace(this.__id); }
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get classList() { if (!this._classList) this._classList = new DOMTokenList(this); return this._classList; }
  get dataset() {
    if (!this._dataset) {
      const element = this;
      const keyName = (key) => String(key).replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
      this._dataset = new Proxy({}, {
        get(_target, key) { const value = __host.dataset(element.__id, keyName(key)); return value === null ? undefined : value; },
        set(_target, key, value) { __host.datasetSet(element.__id, keyName(key), String(value)); return true; },
        deleteProperty(_target, key) { __host.datasetRemove(element.__id, keyName(key)); return true; },
        has(_target, key) { return __host.dataset(element.__id, keyName(key)) !== null; },
        ownKeys() { return []; },
        getOwnPropertyDescriptor() { return { configurable: true, enumerable: true }; },
      });
    }
    return this._dataset;
  }
  get style() { if (!this._style) this._style = new StyleDeclaration(this); return this._style; }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { value ? this.setAttribute('hidden', '') : this.removeAttribute('hidden'); }
  get title() { return this.getAttribute('title') || ''; }
  set title(value) { this.setAttribute('title', value); }
  get innerHTML() { return __host.innerHTMLGet(this.__id); }
  set innerHTML(value) { __host.innerHTMLSet(this.__id, String(value)); }
  get outerHTML() { return __host.outerHTMLGet(this.__id); }
  set outerHTML(value) { __host.outerHTMLSet(this.__id, String(value)); }
  get innerText() { return this.textContent; }
  set innerText(value) { this.textContent = value; }
  get value() { return __host.valueGet(this.__id); }
  set value(value) { __host.valueSet(this.__id, String(value)); }
  get checked() { return __host.checkedGet(this.__id); }
  set checked(value) { __host.checkedSet(this.__id, Boolean(value)); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(value) { value ? this.setAttribute('disabled', '') : this.removeAttribute('disabled'); }
  get form() { return this.closest('form'); }
  get offsetWidth() { return Math.round(__rect(this.__id).width); }
  get offsetHeight() { return Math.round(__rect(this.__id).height); }
  get clientWidth() { return Math.round(__rect(this.__id).width); }
  get clientHeight() { return Math.round(__rect(this.__id).height); }
  get scrollWidth() { return __host.scrollSize(this.__id).width; }
  get scrollHeight() { return __host.scrollSize(this.__id).height; }
  getAttribute(name) { return __host.attributeGet(this.__id, String(name)); }
  hasAttribute(name) { return __host.attributeHas(this.__id, String(name)); }
  setAttribute(name, value) { __host.attributeSet(this.__id, String(name), String(value)); }
  removeAttribute(name) { __host.attributeRemove(this.__id, String(name)); }
  toggleAttribute(name, force) { return __host.attributeToggle(this.__id, String(name), force === undefined ? null : Boolean(force)); }
  getAttributeNames() { return __host.attributeNames(this.__id); }
  matches(selector) { return __host.matches(this.__id, String(selector)); }
  closest(selector) { return __wrap(__host.closest(this.__id, String(selector))); }
  querySelector(selector) { return __wrap(__host.querySelector(this.__id, String(selector))); }
  querySelectorAll(selector) { return __host.querySelectorAll(this.__id, String(selector)).map(__wrap); }
  insertAdjacentHTML(position, html) { __host.insertAdjacentHTML(this.__id, String(position), String(html)); }
  insertAdjacentElement(position, element) { __host.insertAdjacentElement(this.__id, String(position), element.__id); return element; }
  focus() { __host.focus(this.__id); }
  blur() { __host.blur(this.__id); }
  click() { __host.click(this.__id); }
  scrollIntoView(options = {}) { __host.scrollIntoView(this.__id, JSON.stringify(options)); }
  getBoundingClientRect() { return __rect(this.__id); }
  showModal() { this.setAttribute('open', ''); }
  close() { this.removeAttribute('open'); }
  reset() { __host.resetForm(this.__id); }
}

class DOMTokenList {
  constructor(element) { this.element = element; }
  add(...tokens) { __host.classList(this.element.__id, 'add', tokens.join(' ')); }
  remove(...tokens) { __host.classList(this.element.__id, 'remove', tokens.join(' ')); }
  contains(token) { return __host.classList(this.element.__id, 'contains', String(token)); }
  toggle(token, force) { return __host.classList(this.element.__id, 'toggle', [String(token), force === undefined ? '' : String(Boolean(force))].join(' ')); }
  replace(oldToken, newToken) { return __host.classList(this.element.__id, 'replace', String(oldToken) + ' ' + String(newToken)); }
  get value() { return this.element.className; }
  set value(value) { this.element.className = value; }
  get length() { return this.value.split(/\s+/).filter(Boolean).length; }
  item(index) { return this.value.split(/\s+/).filter(Boolean)[index] || null; }
  toString() { return this.value; }
  [Symbol.iterator]() { return this.value.split(/\s+/).filter(Boolean)[Symbol.iterator](); }
}
class Dataset {
  constructor(element) { this.element = element; }
  _key(key) { return String(key).replace(/[A-Z]/g, c => '-' + c.toLowerCase()); }
  get(key) { return __host.dataset(this.element.__id, this._key(key)); }
  set(key, value) { __host.datasetSet(this.element.__id, this._key(key), String(value)); }
  remove(key) { __host.datasetRemove(this.element.__id, this._key(key)); }
  has(key) { return this.get(key) !== undefined; }
}
class StyleDeclaration {
  constructor(element) { this.element = element; }
  getPropertyValue(name) { return __host.styleGet(this.element.__id, String(name)); }
  setProperty(name, value, priority = '') { __host.styleSet(this.element.__id, String(name), String(value), String(priority)); }
  removeProperty(name) { return __host.styleRemove(this.element.__id, String(name)); }
  get cssText() { return this.getPropertyValue('cssText'); }
  set cssText(value) { __host.styleCssText(this.element.__id, String(value)); }
}
for (const property of ['color','backgroundColor','display','position','width','height','minHeight','maxWidth','opacity','transform','transformOrigin','transition','animation','overflow','overflowX','overflowY','border','borderRadius','padding','margin','gap','fontSize','fontWeight','zIndex','visibility','alignItems','justifyContent','flexDirection','gridTemplateColumns']) {
  const cssName = property.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
  Object.defineProperty(StyleDeclaration.prototype, property, {
    get() { return this.getPropertyValue(cssName); },
    set(value) { this.setProperty(cssName, value); },
    enumerable: true,
  });
}

class Document extends Node {
  constructor(id) { super(id); }
  get documentElement() { return __wrap(__host.documentElement(this.__id)); }
  get head() { return __wrap(__host.head(this.__id)); }
  get body() { return __wrap(__host.body(this.__id)); }
  get readyState() { return __host.readyState(this.__id); }
  get title() { return __host.titleGet(this.__id); }
  set title(value) { __host.titleSet(this.__id, String(value)); }
  get activeElement() { return __wrap(__host.activeElement(this.__id)); }
  get forms() { return this.querySelectorAll('form'); }
  get images() { return this.querySelectorAll('img'); }
  get scripts() { return this.querySelectorAll('script'); }
  get location() { return __location; }
  get URL() { return __location.href; }
  get documentURI() { return __location.href; }
  get compatMode() { return 'CSS1Compat'; }
  createElement(name) { return __wrap(__host.createElement(this.__id, String(name))); }
  createElementNS(namespace, name) { return __wrap(__host.createElementNS(this.__id, String(namespace), String(name))); }
  createTextNode(data) { return __wrap(__host.createTextNode(this.__id, String(data))); }
  createComment(data) { return __wrap(__host.createComment(this.__id, String(data))); }
  createDocumentFragment() { return __wrap(__host.createFragment(this.__id)); }
  createEvent() { return new Event(''); }
  getElementById(id) { return __wrap(__host.getElementById(this.__id, String(id))); }
  getElementsByTagName(name) { return __host.elementsByTagName(this.__id, String(name)).map(__wrap); }
  getElementsByClassName(name) { return __host.elementsByClassName(this.__id, String(name)).map(__wrap); }
  querySelector(selector) { return __wrap(__host.querySelector(this.__id, String(selector))); }
  querySelectorAll(selector) { return __host.querySelectorAll(this.__id, String(selector)).map(__wrap); }
  write(...parts) { this.body.insertAdjacentHTML('beforeend', parts.join('')); }
  writeln(...parts) { this.write(parts.join('') + '\n'); }
}

const __location = {
  get href() { return __host.locationGet('href'); },
  get hash() { return __host.locationGet('hash'); },
  get pathname() { return __host.locationGet('pathname'); },
  get origin() { return __host.locationGet('origin'); },
  assign(url) { __host.locationAssign(String(url)); },
  replace(url) { __host.locationAssign(String(url)); },
  reload() { __host.reload(); },
  toString() { return this.href; },
};
const __storage = {
  getItem(key) { return __host.storageGet(String(key)); },
  setItem(key, value) { __host.storageSet(String(key), String(value)); },
  removeItem(key) { __host.storageRemove(String(key)); },
  clear() { __host.storageClear(); },
  key(index) { return __host.storageKey(Number(index)); },
  get length() { return __host.storageLength(); },
};
const console = {
  log(...args) { __host.console('log', args.map(String).join(' ')); },
  info(...args) { __host.console('info', args.map(String).join(' ')); },
  warn(...args) { __host.console('warn', args.map(String).join(' ')); },
  error(...args) { __host.console('error', args.map(String).join(' ')); },
  debug(...args) { __host.console('debug', args.map(String).join(' ')); },
};
const performance = { now() { return __host.now(); } };
const navigator = { get userAgent() { return 'WebRender/QuickJS'; }, get language() { return 'es'; }, get onLine() { return true; } };
const localStorage = __storage;
const sessionStorage = __storage;
const innerWidth = __host.viewport().width;
const innerHeight = __host.viewport().height;
const devicePixelRatio = __host.viewport().dpr || 1;
const scrollX = 0;
const scrollY = 0;
function setTimeout(callback, delay = 0, ...args) { return __host.setTimeout(callback, Math.max(0, Number(delay) || 0), args.length ? JSON.stringify(args) : ''); }
function clearTimeout(id) { __host.clearTimer(Number(id)); }
function setInterval(callback, delay = 0, ...args) { return __host.setInterval(callback, Math.max(1, Number(delay) || 1), args.length ? JSON.stringify(args) : ''); }
function clearInterval(id) { __host.clearTimer(Number(id)); }
function requestAnimationFrame(callback) { return __host.raf(callback); }
function cancelAnimationFrame(id) { __host.cancelRaf(Number(id)); }
function getComputedStyle(element) { return __json(__host.computedStyle(element.__id)); }
function addEventListener(type, callback, options = {}) { document.addEventListener(type, callback, options); }
function removeEventListener(type, callback) { document.removeEventListener(type, callback); }
function dispatchEvent(event) { return document.dispatchEvent(event); }
function alert(message) { __host.alert(String(message)); }
function fetch(url, options = {}) {
  return __host.fetch(String(url), JSON.stringify(options || {})).then(text => ({
    ok: true, status: 200, statusText: 'OK', url: String(url),
    text() { return Promise.resolve(text); },
    json() { return Promise.resolve(JSON.parse(text)); },
  }));
}
class FormData {
  constructor(form) { this._entries = []; if (form) for (const field of form.querySelectorAll('input,select,textarea')) if (field.name) this._entries.push([field.name, field.value]); }
  append(name, value) { this._entries.push([String(name), String(value)]); }
  get(name) { const entry = this._entries.find(([key]) => key === name); return entry ? entry[1] : null; }
  getAll(name) { return this._entries.filter(([key]) => key === name).map(([, value]) => value); }
  has(name) { return this._entries.some(([key]) => key === name); }
  entries() { return this._entries[Symbol.iterator](); }
}

const document = new Document(__host.documentId());
function __makeEvent(type, targetId, initJSON, eventId) {
  const event = new Event(type, JSON.parse(initJSON || '{}'));
  event.target = __wrap(targetId);
  event._id = Number(eventId);
  return event;
}
globalThis.__makeEvent = __makeEvent;
const window = globalThis;
const self = globalThis;
const top = globalThis;
const parent = globalThis;
globalThis.document = document;
globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.Event = Event;
globalThis.CustomEvent = CustomEvent;
globalThis.KeyboardEvent = KeyboardEvent;
globalThis.MouseEvent = MouseEvent;
globalThis.Node = Node;
globalThis.Element = Element;
globalThis.HTMLElement = Element;
globalThis.Document = Document;
globalThis.FormData = FormData;
globalThis.location = __location;
globalThis.localStorage = localStorage;
globalThis.sessionStorage = sessionStorage;
globalThis.console = console;
globalThis.performance = performance;
globalThis.navigator = navigator;
globalThis.innerWidth = innerWidth;
globalThis.innerHeight = innerHeight;
globalThis.devicePixelRatio = devicePixelRatio;
globalThis.setTimeout = setTimeout;
globalThis.clearTimeout = clearTimeout;
globalThis.setInterval = setInterval;
globalThis.clearInterval = clearInterval;
globalThis.requestAnimationFrame = requestAnimationFrame;
globalThis.cancelAnimationFrame = cancelAnimationFrame;
globalThis.getComputedStyle = getComputedStyle;
globalThis.addEventListener = addEventListener;
globalThis.removeEventListener = removeEventListener;
globalThis.dispatchEvent = dispatchEvent;
globalThis.alert = alert;
globalThis.fetch = fetch;
`;
