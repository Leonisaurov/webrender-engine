import { matchesSelector, querySelectorAll } from './selectors.js';
import { parseDeclarations } from './css/parser.js';

let nextNodeId = 1;

export class Node {
  constructor(nodeType, nodeName, ownerDocument = null) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._id = nextNodeId++;
    this._listeners = new Map();
  }

  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }

  get children() {
    return this.childNodes.filter((node) => node.nodeType === 1);
  }

  get firstChild() {
    return this.childNodes[0] || null;
  }

  hasChildNodes() { return this.childNodes.length > 0; }

  get lastChild() {
    return this.childNodes.at(-1) || null;
  }

  get firstElementChild() {
    return this.children[0] || null;
  }

  get lastElementChild() {
    return this.children.at(-1) || null;
  }

  get nextSibling() {
    if (!this.parentNode) return null;
    return this.parentNode.childNodes[this.parentNode.childNodes.indexOf(this) + 1] || null;
  }

  get previousSibling() {
    if (!this.parentNode) return null;
    return this.parentNode.childNodes[this.parentNode.childNodes.indexOf(this) - 1] || null;
  }

  get nextElementSibling() {
    let node = this.nextSibling;
    while (node && node.nodeType !== 1) node = node.nextSibling;
    return node;
  }

  get previousElementSibling() {
    let node = this.previousSibling;
    while (node && node.nodeType !== 1) node = node.previousSibling;
    return node;
  }

  get isConnected() {
    return Boolean(this.ownerDocument?.documentElement && this._root() === this.ownerDocument);
  }

  appendChild(node) {
    return this.insertBefore(node, null);
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }

  prepend(...nodes) {
    for (let i = nodes.length - 1; i >= 0; i--) this.insertBefore(nodes[i], this.firstChild);
  }

  insertBefore(node, referenceNode) {
    if (node === this) throw new Error('HierarchyRequestError: a node cannot be inserted into itself');
    if (node.nodeType === 11) {
      for (const child of [...node.childNodes]) this.insertBefore(child, referenceNode);
      return node;
    }
    if (referenceNode && referenceNode.parentNode !== this) {
      throw new Error('NotFoundError: reference node is not a child');
    }
    node.remove();
    const index = referenceNode ? this.childNodes.indexOf(referenceNode) : this.childNodes.length;
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    this.ownerDocument?._notifyMutation('childList', this);
    return node;
  }

  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index === -1) throw new Error('NotFoundError: node is not a child');
    this.childNodes.splice(index, 1);
    node.parentNode = null;
    this.ownerDocument?._notifyMutation('childList', this);
    return node;
  }

  remove() {
    this.parentNode?.removeChild(this);
  }

  replaceChild(newNode, oldNode) {
    this.insertBefore(newNode, oldNode);
    this.removeChild(oldNode);
    return oldNode;
  }

  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) child.remove();
    this.append(...nodes);
  }

  before(...nodes) {
    if (!this.parentNode) return;
    for (const node of nodes) this.parentNode.insertBefore(node, this);
  }

  after(...nodes) {
    if (!this.parentNode) return;
    let reference = this.nextSibling;
    for (const node of nodes) {
      this.parentNode.insertBefore(node, reference);
      reference = node.nextSibling;
    }
  }

  replaceWith(...nodes) {
    this.before(...nodes);
    this.remove();
  }

  cloneNode(deep = false) {
    let clone;
    if (this.nodeType === 3) clone = new Text(this.data, this.ownerDocument);
    else if (this.nodeType === 8) clone = new Comment(this.data, this.ownerDocument);
    else if (this.nodeType === 11) clone = new DocumentFragment(this.ownerDocument);
    else if (this.nodeType === 1) clone = new Element(this.localName, this.ownerDocument, this.namespaceURI);
    else clone = new Node(this.nodeType, this.nodeName, this.ownerDocument);
    if (this.nodeType === 1) {
      clone.attributes = new Map(this.attributes);
      clone.namespaceURI = this.namespaceURI;
      clone.value = this.value;
      clone.checked = this.checked;
      clone.style._parse(clone.getAttribute('style') || '');
    }
    if (deep) for (const child of this.childNodes) clone.appendChild(child.cloneNode(true));
    return clone;
  }

  contains(node) {
    for (let current = node; current; current = current.parentNode) {
      if (current === this) return true;
    }
    return false;
  }

  getRootNode() {
    return this._root();
  }

  _root() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node;
  }

  addEventListener(type, callback, options = {}) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    const normalized = options == null ? {} : typeof options === 'boolean' ? { capture: options } : options;
    this._listeners.get(type).push({ callback, options: normalized });
  }

  removeEventListener(type, callback, options = {}) {
    const capture = options == null ? false : typeof options === 'boolean' ? options : Boolean(options.capture);
    const listeners = this._listeners.get(type) || [];
    this._listeners.set(type, listeners.filter((entry) => entry.callback !== callback || Boolean(entry.options.capture) !== capture));
  }

  dispatchEvent(event) {
    event.target ||= this;
    return this.ownerDocument?._dispatchEvent(event, this) ?? true;
  }

  get textContent() {
    if (this.nodeType === 3 || this.nodeType === 8) return this.data;
    return this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(value) {
    if (this.nodeType === 3 || this.nodeType === 8) {
      this.data = String(value);
    } else {
      this.replaceChildren(this.ownerDocument.createTextNode(String(value)));
    }
    this.ownerDocument?._notifyMutation('characterData', this);
  }
}

export class Text extends Node {
  constructor(data, ownerDocument) {
    super(3, '#text', ownerDocument);
    this.data = String(data);
  }

  get nodeValue() { return this.data; }
  set nodeValue(value) { this.data = String(value); this.ownerDocument?._notifyMutation('characterData', this); }
  get length() { return this.data.length; }
}

export class Comment extends Node {
  constructor(data, ownerDocument) {
    super(8, '#comment', ownerDocument);
    this.data = String(data);
  }
  get nodeValue() { return this.data; }
  set nodeValue(value) { this.data = String(value); }
}

export class DocumentFragment extends Node {
  constructor(ownerDocument) { super(11, '#document-fragment', ownerDocument); }
}

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr',
]);

const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes']);
const RCDATA_ELEMENTS = new Set(['title', 'textarea']);

export class Element extends Node {
  constructor(tagName, ownerDocument, namespaceURI = 'http://www.w3.org/1999/xhtml') {
    super(1, String(tagName).toUpperCase(), ownerDocument);
    this.localName = String(tagName).toLowerCase();
    this.tagName = this.nodeName;
    this.namespaceURI = namespaceURI;
    this.attributes = new Map();
    this.style = new StyleDeclaration(this);
    this.dataset = new Dataset(this);
    this.value = '';
    this.checked = false;
    this._animationStates = new Map();
  }

  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }

  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }

  get classList() {
    return new ClassList(this);
  }

  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { value ? this.setAttribute('hidden', '') : this.removeAttribute('hidden'); }

  get title() { return this.getAttribute('title') || ''; }
  set title(value) { this.setAttribute('title', value); }

  get innerHTML() { return serializeChildren(this); }
  set innerHTML(html) {
    const fragment = parseFragment(String(html), this.ownerDocument, this.localName);
    this.replaceChildren(...fragment.childNodes);
  }

  get outerHTML() { return serializeNode(this); }
  set outerHTML(html) {
    if (!this.parentNode) return;
    const fragment = parseFragment(String(html), this.ownerDocument);
    this.replaceWith(...fragment.childNodes);
  }

  get innerText() { return this.textContent; }
  set innerText(value) { this.textContent = value; }

  getAttribute(name) { return this.attributes.get(String(name).toLowerCase()) ?? null; }
  hasAttribute(name) { return this.attributes.has(String(name).toLowerCase()); }

  setAttribute(name, value) {
    name = String(name).toLowerCase();
    const stringValue = String(value);
    this.attributes.set(name, stringValue);
    if (name === 'value') this.value = stringValue;
    if (name === 'checked') this.checked = true;
    if (name === 'style') this.style._parse(stringValue);
    this.ownerDocument?._notifyMutation('attributes', this, name);
  }

  removeAttribute(name) {
    name = String(name).toLowerCase();
    const removed = this.attributes.delete(name);
    if (name === 'checked') this.checked = false;
    if (name === 'style') this.style._parse('');
    if (removed) this.ownerDocument?._notifyMutation('attributes', this, name);
  }

  toggleAttribute(name, force) {
    const shouldAdd = force === undefined ? !this.hasAttribute(name) : Boolean(force);
    shouldAdd ? this.setAttribute(name, '') : this.removeAttribute(name);
    return shouldAdd;
  }

  getAttributeNames() { return [...this.attributes.keys()]; }

  matches(selector) { return matchesSelector(this, selector); }
  closest(selector) {
    let current = this;
    while (current?.nodeType === 1) {
      if (matchesSelector(current, selector)) return current;
      current = current.parentElement;
    }
    return null;
  }

  querySelector(selector) { return querySelectorAll(this, selector, false)[0] || null; }
  querySelectorAll(selector) { return querySelectorAll(this, selector, true); }

  insertAdjacentHTML(position, html) {
    const fragment = parseFragment(String(html), this.ownerDocument, this.localName);
    const nodes = [...fragment.childNodes];
    switch (position.toLowerCase()) {
      case 'beforebegin': this.before(...nodes); break;
      case 'afterbegin': this.prepend(...nodes); break;
      case 'beforeend': this.append(...nodes); break;
      case 'afterend': this.after(...nodes); break;
      default: throw new Error('SyntaxError: invalid position');
    }
  }

  insertAdjacentElement(position, element) {
    switch (position.toLowerCase()) {
      case 'beforebegin': this.before(element); break;
      case 'afterbegin': this.prepend(element); break;
      case 'beforeend': this.append(element); break;
      case 'afterend': this.after(element); break;
      default: throw new Error('SyntaxError: invalid position');
    }
    return element;
  }

  focus() { this.ownerDocument?.activeElement !== this && (this.ownerDocument.activeElement = this); }
  blur() { if (this.ownerDocument?.activeElement === this) this.ownerDocument.activeElement = null; }
  click() { this.dispatchEvent(new CustomEvent('click', { bubbles: true })); }

  showModal() { this.setAttribute('open', ''); }
  close() { this.removeAttribute('open'); }
}

export class ClassList {
  constructor(element) { this.element = element; }
  _tokens() { return this.element.className.split(/\s+/).filter(Boolean); }
  _write(tokens) { this.element.className = [...new Set(tokens)].join(' '); }
  add(...tokens) { const values = this._tokens(); for (const token of tokens) for (const part of String(token).split(/\s+/)) if (part) values.push(part); this._write(values); }
  remove(...tokens) { const remove = new Set(tokens.flatMap((token) => String(token).split(/\s+/))); this._write(this._tokens().filter((token) => !remove.has(token))); }
  contains(token) { return this._tokens().includes(token); }
  toggle(token, force) { const has = this.contains(token); const add = force === undefined ? !has : Boolean(force); add ? this.add(token) : this.remove(token); return add; }
  replace(oldToken, newToken) { if (!this.contains(oldToken)) return false; this.remove(oldToken); this.add(newToken); return true; }
  get value() { return this.element.className; }
  set value(value) { this.element.className = value; }
  [Symbol.iterator]() { return this._tokens()[Symbol.iterator](); }
}

export class Dataset {
  constructor(element) { this.element = element; }
  _name(key) { return `data-${String(key).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`; }
  get(key) { return this.element.getAttribute(this._name(key)) ?? undefined; }
  set(key, value) { this.element.setAttribute(this._name(key), value); }
  remove(key) { this.element.removeAttribute(this._name(key)); }
  has(key) { return this.element.hasAttribute(this._name(key)); }
}

export class StyleDeclaration {
  constructor(element) { this.element = element; this._properties = new Map(); }
  _parse(cssText) {
    this._properties = new Map(parseDeclarations(cssText).map((declaration) => [declaration.property, declaration.value]));
  }
  getPropertyValue(name) { return this._properties.get(name) || ''; }
  getPropertyPriority(name) { return ''; }
  setProperty(name, value, priority = '') { this._properties.set(name, String(value)); this._serialize(); }
  removeProperty(name) { const existed = this._properties.delete(name); if (existed) this._serialize(); return existed; }
  _serialize() {
    const cssText = [...this._properties].map(([name, value]) => `${name}: ${value};`).join(' ');
    this.element.attributes.set('style', cssText);
    this.element.ownerDocument?._notifyMutation('attributes', this.element, 'style');
  }
  get cssText() { return this.element.getAttribute('style') || ''; }
  set cssText(value) { this._parse(value); this.element.setAttribute('style', value); }
}

export class CustomEvent {
  constructor(type, options = {}) {
    this.type = type;
    this.bubbles = options.bubbles ?? false;
    this.cancelable = options.cancelable ?? false;
    this.detail = options.detail;
    this.defaultPrevented = false;
    this._propagationStopped = false;
    this.target = null;
    this.currentTarget = null;
  }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this._propagationStopped = true; }
}

export class Document extends Node {
  constructor() {
    super(9, '#document', null);
    this.ownerDocument = this;
    this.readyState = 'loading';
    this.activeElement = null;
    this.currentScript = null;
    this.onMutation = null;
    this._dispatchEvent = () => true;
    const html = this.createElement('html');
    const head = this.createElement('head');
    const body = this.createElement('body');
    this.appendChild(html);
    html.appendChild(head);
    html.appendChild(body);
  }

  get documentElement() { return this.children.find((node) => node.localName === 'html') || null; }
  get head() { return this.documentElement?.children.find((node) => node.localName === 'head') || null; }
  get body() { return this.documentElement?.children.find((node) => node.localName === 'body') || null; }
  get title() { return this.head?.querySelector('title')?.textContent || ''; }
  set title(value) {
    let title = this.head?.querySelector('title');
    if (!title) { title = this.createElement('title'); this.head?.appendChild(title); }
    title.textContent = value;
  }
  createElement(name) { return new Element(name, this); }
  createElementNS(namespace, name) { return new Element(name, this, namespace); }
  createTextNode(data) { return new Text(data, this); }
  createComment(data) { return new Comment(data, this); }
  createDocumentFragment() { return new DocumentFragment(this); }
  createEvent() { return new CustomEvent(''); }
  getElementById(id) { return querySelectorAll(this, `#${escapeIdentifier(String(id))}`, false)[0] || null; }
  getElementsByTagName(name) { return querySelectorAll(this, name === '*' ? '*' : escapeIdentifier(String(name).toLowerCase()), true); }
  getElementsByClassName(name) { return querySelectorAll(this, `.${escapeIdentifier(name)}`, true); }
  querySelector(selector) { return querySelectorAll(this, selector, false)[0] || null; }
  querySelectorAll(selector) { return querySelectorAll(this, selector, true); }
  _notifyMutation(type, target, attributeName) {
    if (this.readyState !== 'loading') this.onMutation?.(type, target, attributeName);
  }
}

export function parseDocument(html) {
  const document = new Document();
  document.readyState = 'loading';
  const stack = [document.documentElement];
  let current = document.documentElement;
  let index = 0;

  while (index < html.length) {
    if (html[index] !== '<') {
      const next = html.indexOf('<', index);
      const end = next === -1 ? html.length : next;
      appendText(current, decodeEntities(html.slice(index, end)), document);
      index = end;
      continue;
    }

    if (html.startsWith('<!--', index)) {
      const end = html.indexOf('-->', index + 4);
      const stop = end === -1 ? html.length : end;
      current.appendChild(new Comment(html.slice(index + 4, stop), document));
      index = end === -1 ? html.length : end + 3;
      continue;
    }

    if (/^<!doctype\b/i.test(html.slice(index, index + 12))) {
      const end = html.indexOf('>', index);
      index = end === -1 ? html.length : end + 1;
      continue;
    }

    if (html.startsWith('</', index)) {
      const end = html.indexOf('>', index + 2);
      const stop = end === -1 ? html.length : end;
      const name = html.slice(index + 2, stop).trim().split(/\s/)[0].toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].localName === name) { stack.length = i; break; }
      }
      current = stack.at(-1);
      index = end === -1 ? html.length : end + 1;
      continue;
    }

    if (html.startsWith('<![CDATA[', index)) {
      const end = html.indexOf(']]>', index + 9);
      const stop = end === -1 ? html.length : end;
      appendText(current, html.slice(index + 9, stop), document);
      index = end === -1 ? html.length : end + 3;
      continue;
    }

    if (html[index + 1] === '!' || html[index + 1] === '?') {
      const end = html.indexOf('>', index + 2);
      index = end === -1 ? html.length : end + 1;
      continue;
    }

    const token = readTag(html, index);
    if (!token) {
      appendText(current, '<', document);
      index++;
      continue;
    }
    index = token.end;

    const implied = IMPLIED_END_TAGS[current.localName];
    if (token.closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].localName === token.name) { stack.length = i; break; }
      }
      current = stack.at(-1);
      continue;
    }

    if (token.name === 'html') {
      for (const [name, value] of token.attributes) document.documentElement.setAttribute(name, value);
      current = document.documentElement;
      continue;
    }
    if (token.name === 'head' || token.name === 'body') {
      current = token.name === 'head' ? document.head : document.body;
      for (const [name, value] of token.attributes) current.setAttribute(name, value);
      continue;
    }

    const openImplied = shouldAutoClose(current.localName, token.name);
    if (openImplied) {
      while (stack.length > 1 && shouldAutoClose(stack.at(-1).localName, token.name)) stack.pop();
      current = stack.at(-1);
    }

    let parent = current;
    if (parent === document.documentElement && ['head', 'body'].includes(token.name)) parent = document.documentElement;
    if (parent.localName === 'html' && !['head', 'body'].includes(token.name)) {
      parent = !HEAD_ELEMENTS.has(token.name) ? document.body : document.head;
    }
    if (parent === document.head && !HEAD_ELEMENTS.has(token.name)) parent = document.body;

    const element = new Element(token.name, document);
    for (const [name, value] of token.attributes) element.setAttribute(name, value);
    parent.appendChild(element);

    if (!VOID_ELEMENTS.has(token.name) && !token.selfClosing) {
      stack.push(element);
      current = element;
    }

    if (RAW_TEXT_ELEMENTS.has(token.name) || RCDATA_ELEMENTS.has(token.name)) {
      const closePattern = new RegExp(`</${token.name}\\s*>`, 'ig');
      closePattern.lastIndex = index;
      const match = closePattern.exec(html);
      const contentEnd = match ? match.index : html.length;
      const data = html.slice(index, contentEnd);
      element.appendChild(new Text(RCDATA_ELEMENTS.has(token.name) ? decodeEntities(data) : data, document));
      index = match ? closePattern.lastIndex : html.length;
      stack.pop();
      current = stack.at(-1);
    }
  }

  document.readyState = 'interactive';
  return document;
}

export function parseFragment(html, document, context = 'div') {
  const fragment = document.createDocumentFragment();
  const parsed = parseDocument(`<!doctype html><html><head></head><body>${html}</body></html>`);
  const source = parsed.body.childNodes;
  for (const node of source) fragment.appendChild(node.cloneNode(true));
  return fragment;
}

function readTag(html, start) {
  let index = start + 1;
  let closing = false;
  if (html[index] === '/') { closing = true; index++; }
  if (!/[A-Za-z]/.test(html[index] || '')) return null;
  const nameStart = index;
  while (index < html.length && /[^\s/>]/.test(html[index])) index++;
  const name = html.slice(nameStart, index).toLowerCase();
  const attributes = [];
  let selfClosing = false;
  let quote = null;

  while (index < html.length) {
    while (/\s/.test(html[index] || '')) index++;
    if (html[index] === '>') return { name, closing, attributes, selfClosing, end: index + 1 };
    if (html[index] === '/' && html[index + 1] === '>') {
      selfClosing = true;
      return { name, closing, attributes, selfClosing, end: index + 2 };
    }
    const attrStart = index;
    while (index < html.length && !/[\s=/>]/.test(html[index])) index++;
    const attrName = html.slice(attrStart, index).toLowerCase();
    if (!attrName) { index++; continue; }
    while (/\s/.test(html[index] || '')) index++;
    let value = '';
    if (html[index] === '=') {
      index++;
      while (/\s/.test(html[index] || '')) index++;
      if (html[index] === '"' || html[index] === "'") {
        quote = html[index++];
        const valueStart = index;
        while (index < html.length && html[index] !== quote) index++;
        value = html.slice(valueStart, index);
        if (html[index] === quote) index++;
      } else {
        const valueStart = index;
        while (index < html.length && !/[\s>]/.test(html[index])) index++;
        value = html.slice(valueStart, index).replace(/\/$/, '');
        if (value !== html.slice(valueStart, index)) selfClosing = true;
      }
    }
    if (!attributes.some(([existing]) => existing === attrName)) attributes.push([attrName, decodeEntities(value)]);
    quote = null;
  }
  return { name, closing, attributes, selfClosing, end: html.length };
}

function appendText(parent, data, document) {
  if (!data) return;
  const last = parent.lastChild;
  if (last?.nodeType === 3) last.data += data;
  else parent.appendChild(new Text(data, document));
}

const HEAD_ELEMENTS = new Set(['base', 'link', 'meta', 'title', 'style', 'script', 'noscript', 'template']);
const IMPLIED_END_TAGS = {
  li: new Set(['li']), p: new Set(['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']),
  td: new Set(['td', 'th', 'tr']), th: new Set(['td', 'th', 'tr']), tr: new Set(['tr']), option: new Set(['option', 'optgroup']),
};
function shouldAutoClose(open, next) { return Boolean(IMPLIED_END_TAGS[open]?.has(next)); }

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™',
  mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»', times: '×', divide: '÷',
  euro: '€', pound: '£', yen: '¥', cent: '¢', middot: '·', bull: '•', rarr: '→', larr: '←',
  check: '✓', star: '★', ne: '≠', le: '≤', ge: '≥', plusmn: '±', deg: '°', micro: 'µ',
};
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);?/gi, (match, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1].toLowerCase() === 'x';
      const code = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '\ufffd';
      return String.fromCodePoint(code);
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function escapeHTML(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function serializeChildren(node) {
  return node.childNodes.map(serializeNode).join('');
}

export function serializeNode(node) {
  if (node.nodeType === 3) return escapeHTML(node.data);
  if (node.nodeType === 8) return `<!--${node.data}-->`;
  if (node.nodeType !== 1) return serializeChildren(node);
  const attrs = [...node.attributes].map(([name, value]) => ` ${name}="${escapeHTML(value)}"`).join('');
  const tag = node.localName;
  if (VOID_ELEMENTS.has(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${serializeChildren(node)}</${tag}>`;
}

export function walk(node, callback) {
  callback(node);
  for (const child of node.childNodes) walk(child, callback);
}

function escapeIdentifier(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character.codePointAt(0).toString(16)} `);
}
