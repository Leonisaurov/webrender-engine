// DOM Engine — representación propia del árbol de documento.
// Implementa las APIs DOM más usadas por páginas modernas, con integración
// al motor (invalidación de render, estado de pseudo-clases, listeners).


import { matchesSelector, parseSelectorList } from '../css/matcher';
import { InlineStyleDeclaration } from '../css/styledecl';
import { hasMutationObservers, queueMutationRecord } from './mutation';

export const ELEMENT_NODE = 1;
export const TEXT_NODE = 3;
export const COMMENT_NODE = 8;
export const DOCUMENT_NODE = 9;
export const DOCUMENT_TYPE_NODE = 10;
export const DOCUMENT_FRAGMENT_NODE = 11;

let uidCounter = 1;
export function nextUid(): number { return uidCounter++; }

// ---------------------------------------------------------------------------
// Hooks para romper dependencias circulares (parser CSS/HTML ↔ DOM)
// ---------------------------------------------------------------------------
export interface DomHooks {
  parseHtmlIntoElement(el: Element, html: string): void;
  serializeElementChildren(el: Element): string;
  serializeElement(el: Element): string;
  parseFragment(html: string, ownerDoc: Document): DocumentFragment;
}
export const domHooks: Partial<DomHooks> = {};

// ---------------------------------------------------------------------------
// Listeners y eventos (almacenamiento en nodo; la lógica de dispatch vive en
// events/dispatch.ts)
// ---------------------------------------------------------------------------
export interface ListenerRecord {
  fn: (ev: any) => void;
  capture: boolean;
  once: boolean;
  removed?: boolean;
}

export class DomNode {
  nodeType: number;
  parentNode: DomNode | null = null;
  childNodes: DomNode[] = [];
  /** Caché de hijos elemento (se invalida en mutaciones del árbol). */
  _elChildren: Element[] | null = null;
  ownerDocument: Document | null = null;
  uid = nextUid();

  // Estado interno del motor (asignado externamente)
  _listeners: Map<string, ListenerRecord[]> | null = null;
  _engine: any = null;

  constructor(nodeType: number) {
    this.nodeType = nodeType;
  }

  // --- Estructura básica ---
  get firstChild(): DomNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): DomNode | null { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nodeName(): string {
    switch (this.nodeType) {
      case DOCUMENT_NODE: return '#document';
      case DOCUMENT_TYPE_NODE: return String((this as unknown as DocumentType).name ?? '');
      case DOCUMENT_FRAGMENT_NODE: return '#document-fragment';
      case TEXT_NODE: return '#text';
      case COMMENT_NODE: return '#comment';
      default: return '';
    }
  }
  get nodeValue(): string | null {
    return this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE
      ? String((this as unknown as { data: string }).data)
      : null;
  }
  set nodeValue(value: string | null) {
    if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) {
      (this as unknown as { data: string }).data = value == null ? '' : String(value);
    }
  }
  get parentElement(): Element | null {
    const parent = this.parentNode;
    return parent?.nodeType === ELEMENT_NODE ? parent as Element : null;
  }
  hasChildNodes(): boolean { return this.childNodes.length > 0; }
  indexOfChild(node: DomNode): number { return this.childNodes.indexOf(node); }

  cloneNode(deep = false): DomNode {
    let clone: DomNode;
    switch (this.nodeType) {
      case DOCUMENT_NODE: {
        const source = this as unknown as Document;
        const document = new Document();
        document.compatMode = source.compatMode;
        document._title = source._title;
        document.readyState = source.readyState;
        document._location = source._location;
        clone = document;
        break;
      }
      case DOCUMENT_TYPE_NODE:
        clone = new DocumentType(String((this as unknown as DocumentType).name ?? ''));
        break;
      case DOCUMENT_FRAGMENT_NODE:
        clone = new DocumentFragment(this.ownerDocument);
        break;
      case TEXT_NODE:
        clone = new Text(String((this as unknown as Text).data ?? ''));
        break;
      case COMMENT_NODE:
        clone = new Comment(String((this as unknown as Comment).data ?? ''));
        break;
      default:
        clone = new DomNode(this.nodeType);
    }
    if (clone.nodeType !== DOCUMENT_NODE) clone.ownerDocument = this.ownerDocument;
    if (deep) {
      for (const child of this.childNodes) clone.appendChild(child.cloneNode(true));
    }
    if (clone.nodeType === DOCUMENT_NODE) {
      const document = clone as Document;
      const root = document.childNodes.find(child => child.nodeType === ELEMENT_NODE) as Element | undefined;
      document.documentElement = root ?? null;
      document.head = root?.children.find(child => child.tagName === 'head') ?? null;
      document.body = root?.children.find(child => child.tagName === 'body') ?? null;
    }
    return clone;
  }

  get previousSibling(): DomNode | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.indexOfChild(this);
    return i > 0 ? this.parentNode.childNodes[i - 1] : null;
  }
  get nextSibling(): DomNode | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.indexOfChild(this);
    return i >= 0 && i < this.parentNode.childNodes.length - 1 ? this.parentNode.childNodes[i + 1] : null;
  }
  get previousElementSibling(): Element | null {
    let n = this.previousSibling;
    while (n && n.nodeType !== ELEMENT_NODE) n = n.previousSibling;
    return n as Element | null;
  }
  get nextElementSibling(): Element | null {
    let n = this.nextSibling;
    while (n && n.nodeType !== ELEMENT_NODE) n = n.nextSibling;
    return n as Element | null;
  }

  // --- Mutación del árbol ---
  appendChild<T extends DomNode>(child: T): T {
    this.insertBefore(child, null);
    return child;
  }
  insertBefore<T extends DomNode>(node: T, ref: DomNode | null): T {
    if (node === ref) return node;
    // A DocumentFragment is a temporary container: its children move into the
    // receiving tree in order, and the fragment itself never becomes a child.
    if (node.nodeType === DOCUMENT_FRAGMENT_NODE) {
      for (const child of [...node.childNodes]) this.insertBefore(child, ref);
      return node;
    }
    if (node.parentNode) node.parentNode.removeChild(node);
    const requestedIndex = ref && ref.parentNode === this ? this.indexOfChild(ref) : this.childNodes.length;
    const previousSibling = requestedIndex > 0 ? this.childNodes[requestedIndex - 1] : null;
    const nextSibling = requestedIndex < this.childNodes.length ? this.childNodes[requestedIndex] : null;
    node.parentNode = this;
    const ownerDocument = this.ownerDocument ?? (this as any);
    // Adoptar recursivamente evita que nodos parseados por innerHTML/fragmentos
    // conserven un documento nulo o ajeno y fallen selectores dependientes del
    // documento activo, como :focus-within.
    const adopt = (current: DomNode) => {
      current.ownerDocument = ownerDocument;
      for (const descendant of current.childNodes) adopt(descendant);
    };
    adopt(node);
    this.childNodes.splice(requestedIndex, 0, node);
    this._elChildren = null;
    queueMutationRecord({ type: 'childList', target: this, addedNodes: [node], removedNodes: [], previousSibling, nextSibling });
    this._invalidateSubtree(node);
    return node;
  }
  removeChild<T extends DomNode>(child: T): T {
    const i = this.indexOfChild(child);
    if (i < 0) throw new Error('NotFoundError: el nodo no es hijo de este nodo');
    const previousSibling = i > 0 ? this.childNodes[i - 1] : null;
    const nextSibling = i + 1 < this.childNodes.length ? this.childNodes[i + 1] : null;
    this.childNodes.splice(i, 1);
    this._elChildren = null;
    child.parentNode = null;
    queueMutationRecord({ type: 'childList', target: this, addedNodes: [], removedNodes: [child], previousSibling, nextSibling });
    this._invalidateSubtree(child);
    return child;
  }
  replaceChild(newChild: DomNode, oldChild: DomNode): DomNode {
    if (newChild === oldChild) return oldChild;
    this.insertBefore(newChild, oldChild);
    this.removeChild(oldChild);
    return oldChild;
  }
  remove(): void {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  contains(node: DomNode | null): boolean {
    let n: DomNode | null = node;
    while (n) {
      if (n === this) return true;
      n = n.parentNode;
    }
    return false;
  }

  isSameNode(otherNode: DomNode | null): boolean {
    return this === otherNode;
  }

  isEqualNode(otherNode: DomNode | null): boolean {
    if (this === otherNode) return true;
    if (!otherNode || this.nodeType !== otherNode.nodeType || this.nodeName !== otherNode.nodeName ||
        this.nodeValue !== otherNode.nodeValue || this.childNodes.length !== otherNode.childNodes.length) return false;
    if (this.nodeType === ELEMENT_NODE) {
      const left = this as unknown as Element;
      const right = otherNode as Element;
      if (left.namespaceURI !== right.namespaceURI || left.localName !== right.localName ||
          left._attrs.size !== right._attrs.size) return false;
      for (const [name, value] of left._attrs) {
        if (right._attrs.get(name) !== value ||
            (right._attributeNamespaces.get(name) ?? null) !== (left._attributeNamespaces.get(name) ?? null)) return false;
      }
    }
    return this.childNodes.every((child, index) => child.isEqualNode(otherNode.childNodes[index]));
  }

  /** DOM Node.compareDocumentPosition() bit flags for nodes in Aurora's tree. */
  compareDocumentPosition(otherNode: DomNode): number {
    if (!(otherNode instanceof DomNode)) throw new TypeError('compareDocumentPosition requires a Node');
    if (this === otherNode) return 0;
    const root = (node: DomNode): DomNode => {
      let current = node;
      while (current.parentNode) current = current.parentNode;
      return current;
    };
    const DISCONNECTED = 1, PRECEDING = 2, FOLLOWING = 4, CONTAINS = 8, CONTAINED_BY = 16,
      IMPLEMENTATION_SPECIFIC = 32;
    if (root(this) !== root(otherNode)) {
      return DISCONNECTED | IMPLEMENTATION_SPECIFIC | (this.uid < otherNode.uid ? FOLLOWING : PRECEDING);
    }
    const containsNode = (ancestor: DomNode, node: DomNode): boolean => {
      let current: DomNode | null = node.parentNode;
      while (current) {
        if (current === ancestor) return true;
        current = current.parentNode;
      }
      return false;
    };
    if (containsNode(this, otherNode)) return FOLLOWING | CONTAINED_BY;
    if (containsNode(otherNode, this)) return PRECEDING | CONTAINS;
    const path = (node: DomNode): DomNode[] => {
      const nodes: DomNode[] = [];
      let current: DomNode | null = node;
      while (current) { nodes.push(current); current = current.parentNode; }
      return nodes.reverse();
    };
    const leftPath = path(this), rightPath = path(otherNode);
    let index = 0;
    while (index < leftPath.length && leftPath[index] === rightPath[index]) index++;
    const leftIndex = leftPath[index - 1].indexOfChild(leftPath[index]);
    const rightIndex = rightPath[index - 1].indexOfChild(rightPath[index]);
    return leftIndex < rightIndex ? FOLLOWING : PRECEDING;
  }

  lookupNamespaceURI(prefix: string | null): string | null {
    const requestedPrefix = prefix == null || prefix === '' ? null : String(prefix);
    if (requestedPrefix === 'xml') return 'http://www.w3.org/XML/1998/namespace';
    if (requestedPrefix === 'xmlns') return 'http://www.w3.org/2000/xmlns/';
    let element: Element | null = this.nodeType === ELEMENT_NODE
      ? this as unknown as Element
      : this.nodeType === DOCUMENT_NODE
        ? (this as unknown as Document).documentElement
        : this.parentElement;
    while (element) {
      const declarationName = requestedPrefix === null ? 'xmlns' : `xmlns:${requestedPrefix}`;
      const declaration = element.getAttribute(declarationName);
      if (declaration !== null) return declaration || null;
      if ((element.prefix ?? null) === requestedPrefix) return element.namespaceURI;
      element = element.parentElement;
    }
    return null;
  }

  lookupPrefix(namespace: string | null): string | null {
    if (!namespace) return null;
    const requestedNamespace = String(namespace);
    if (requestedNamespace === 'http://www.w3.org/XML/1998/namespace') return 'xml';
    if (requestedNamespace === 'http://www.w3.org/2000/xmlns/') return 'xmlns';
    let element: Element | null = this.nodeType === ELEMENT_NODE
      ? this as unknown as Element
      : this.nodeType === DOCUMENT_NODE
        ? (this as unknown as Document).documentElement
        : this.parentElement;
    while (element) {
      for (const name of element.getAttributeNames()) {
        if (!name.startsWith('xmlns:') || element.getAttribute(name) !== requestedNamespace) continue;
        const prefix = name.slice(6);
        if (prefix && element.lookupNamespaceURI(prefix) === requestedNamespace) return prefix;
      }
      const prefix = element.prefix;
      if (prefix && element.namespaceURI === requestedNamespace && element.lookupNamespaceURI(prefix) === requestedNamespace) {
        return prefix;
      }
      element = element.parentElement;
    }
    return null;
  }

  isDefaultNamespace(namespace: string | null): boolean {
    return this.lookupNamespaceURI(null) === (namespace == null || namespace === '' ? null : String(namespace));
  }

  /**
   * Merge adjacent text nodes and remove empty text nodes throughout this
   * subtree. Keep the mutations on the normal DOM path so layout invalidation
   * and MutationObserver records stay consistent with other tree edits.
   */
  normalize(): void {
    let previousText: Text | null = null;
    for (const child of [...this.childNodes]) {
      if (child.nodeType === TEXT_NODE) {
        const text = child as Text;
        if (!text.data) {
          this.removeChild(text);
          continue;
        }
        if (previousText) {
          previousText.data += text.data;
          this.removeChild(text);
          continue;
        }
        previousText = text;
        continue;
      }
      previousText = null;
      child.normalize();
    }
  }

  /** Recorre en profundidad (preorden) todos los descendientes. */
  *descendants(): Generator<DomNode> {
    for (const child of this.childNodes) {
      yield child;
      yield* child.descendants();
    }
  }

  _invalidateSubtree(node: DomNode): void {
    // recascada ACOTADA: solo se limpian los computed del subárbol del nodo,
    // de sus hermanos (nth/only-child y combinadores adyacentes pueden cambiar)
    // y del padre (:empty). El resto del documento no se re-evalúa.
    let eng = this._engine;
    if (!eng) {
      let p: DomNode | null = this.parentNode;
      while (p) { if (p._engine) { eng = p._engine; break; } p = p.parentNode; }
    }
    const affected: Element[] = [];
    const collectAffected = (n: DomNode) => {
      if (n.nodeType === ELEMENT_NODE) affected.push(n as Element);
      for (const c of n.childNodes) collectAffected(c);
    };
    collectAffected(node);
    // anfitrión de hermanos: el padre real del nodo, o this si el nodo ya fue
    // desmontado (removeChild lo desvincula antes de invalidar)
    const siblingHost = node.parentNode ?? (this !== node && this.nodeType === ELEMENT_NODE ? (this as unknown as Element) : null);
    if (siblingHost) collectAffected(siblingHost);
    eng?.captureTransitionSnapshotsBeforeMutation?.(affected);
    const clearSubtree = (n: DomNode) => {
      if (n.nodeType === ELEMENT_NODE) {
        const el = n as Element;
        el._computedStyle = undefined;
        el._boxes = undefined;
        el._cascadeDirty = true;
      }
      for (const c of n.childNodes) clearSubtree(c);
    };
    clearSubtree(node);
    if (siblingHost) {
      for (const sib of siblingHost.childNodes) {
        if (sib !== node && sib.nodeType === ELEMENT_NODE) clearSubtree(sib);
      }
      // padre: :empty y contadores de hijos pueden cambiar
      clearSubtree(siblingHost);
    }
    if (eng) {
      if (eng.invalidateGuard > 0) return;
      eng.invalidateScopedDom();
    }
  }

  // --- textContent ---
  get textContent(): string {
    let out = '';
    for (const d of this.descendants()) {
      if (d.nodeType === TEXT_NODE) out += (d as Text).data;
    }
    if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) {
      out = (this as unknown as { data: string }).data;
    }
    return out;
  }
  set textContent(value: string) {
    if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) {
      (this as any).data = String(value);
      return;
    }
    // ruta rápida: sin observadores activos, conserva el nodo texto único y evita
    // invalidar estructura para contadores/relojes que escriben cada frame.
    if (this.nodeType === ELEMENT_NODE && this.childNodes.length === 1 &&
        this.childNodes[0].nodeType === TEXT_NODE && !hasMutationObservers()) {
      const t = this.childNodes[0] as Text;
      if (t.data !== value) {
        t.data = value;
      }
      return;
    }
    const eng = (this as any)._engine as any;
    if (eng) eng.invalidateGuard++;
    try {
      for (const c of [...this.childNodes]) this.removeChild(c);
      if (value) this.appendChild(new Text(value));
    } finally {
      if (eng) eng.invalidateGuard--;
    }
    this._invalidateSubtree(this);
  }

  /** Cambio solo de texto: conserva estilos y usa repaint en runs de ancho estable. */
  _invalidateTextOnly(previous?: string, next?: string): void {
    // Los comentarios no pintan ni intervienen en el layout.
    if (this.nodeType === COMMENT_NODE) return;
    let eng = this._engine;
    if (!eng) {
      let p: DomNode | null = this.parentNode;
      while (p) { if (p._engine) { eng = p._engine; break; } p = p.parentNode; }
    }
    if (eng) {
      if (eng.invalidateGuard > 0) return;
      if (previous !== undefined && next !== undefined &&
          eng.updateStableNumericText?.(this, previous, next)) return;
      // El texto no altera selectores ni estilos computados. Conserva la
      // recascada y vuelve a medir el layout por si el ancho o los saltos
      // cambian; el pintado se programa mediante invalidate('layout').
      eng.invalidate('layout');
    }
  }

  // --- Listeners ---
  addEventListener(type: string, fn: (ev: any) => void, options?: boolean | { capture?: boolean; once?: boolean }): void {
    if (!this._listeners) this._listeners = new Map();
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const once = typeof options === 'object' ? !!options?.once : false;
    let list = this._listeners.get(type);
    if (!list) { list = []; this._listeners.set(type, list); }
    if (!list.some(r => r.fn === fn && r.capture === capture)) {
      list.push({ fn, capture, once });
    }
  }
  removeEventListener(type: string, fn: (ev: any) => void, options?: boolean | { capture?: boolean }): void {
    if (!this._listeners) return;
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const list = this._listeners.get(type);
    if (!list) return;
    const idx = list.findIndex(r => r.fn === fn && r.capture === capture);
    if (idx >= 0) list.splice(idx, 1);
  }
}

abstract class CharacterData extends DomNode {
  private _data = '';
  protected constructor(nodeType: number, data: string) {
    super(nodeType);
    this.data = data;
  }
  get data(): string { return this._data; }
  set data(value: string) {
    const next = String(value);
    const previous = this._data;
    this._data = next;
    if (previous !== next) {
      queueMutationRecord({ type: 'characterData', target: this, oldValue: previous });
      if (this.nodeType === TEXT_NODE) this._invalidateTextOnly(previous, next);
    }
  }
  get length(): number { return this.data.length; }
  substringData(offset: number, count: number): string {
    const start = this.checkedOffset(offset);
    return this.data.slice(start, start + this.checkedCount(count));
  }
  appendData(data: string): void { this.data += String(data); }
  deleteData(offset: number, count: number): void {
    const start = this.checkedOffset(offset);
    const length = this.checkedCount(count);
    this.data = this.data.slice(0, start) + this.data.slice(start + length);
  }
  insertData(offset: number, data: string): void {
    const start = this.checkedOffset(offset);
    this.data = this.data.slice(0, start) + String(data) + this.data.slice(start);
  }
  replaceData(offset: number, count: number, data: string): void {
    const start = this.checkedOffset(offset);
    const length = this.checkedCount(count);
    this.data = this.data.slice(0, start) + String(data) + this.data.slice(start + length);
  }
  protected checkedOffset(rawOffset: number): number {
    const offset = Number(rawOffset);
    if (!Number.isInteger(offset) || offset < 0 || offset > this.data.length) {
      throw new RangeError('IndexSizeError: character data offset is outside the node');
    }
    return offset;
  }
  private checkedCount(rawCount: number): number {
    const count = Number(rawCount);
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError('IndexSizeError: character data count must be a non-negative integer');
    }
    return count;
  }
}

export class Text extends CharacterData {
  constructor(data: string) { super(TEXT_NODE, data); }
  get wholeText(): string {
    const siblings = this.parentNode?.childNodes;
    if (!siblings) return this.data;
    const index = siblings.indexOf(this);
    if (index < 0) return this.data;
    let start = index;
    let end = index;
    while (start > 0 && siblings[start - 1].nodeType === TEXT_NODE) start--;
    while (end + 1 < siblings.length && siblings[end + 1].nodeType === TEXT_NODE) end++;
    return siblings.slice(start, end + 1).map(node => (node as Text).data).join('');
  }
  splitText(offset: number): Text {
    const splitAt = this.checkedOffset(offset);
    const remainder = new Text(this.data.slice(splitAt));
    remainder.ownerDocument = this.ownerDocument;
    this.data = this.data.slice(0, splitAt);
    this.parentNode?.insertBefore(remainder, this.nextSibling);
    return remainder;
  }
}

export class Comment extends CharacterData {
  constructor(data: string) { super(COMMENT_NODE, data); }
}

export class DocumentType extends DomNode {
  name: string;
  constructor(name: string) {
    super(DOCUMENT_TYPE_NODE);
    this.name = name;
  }
}

export class DocumentFragment extends DomNode {
  constructor(doc: Document | null = null) {
    super(DOCUMENT_FRAGMENT_NODE);
    this.ownerDocument = doc;
  }
}

// ---------------------------------------------------------------------------
// classList
// ---------------------------------------------------------------------------
/** Atributos que siempre pueden cambiar el resultado de la cascada. */
const CASCADE_ATTRS = new Set(['id', 'class', 'style', 'hidden', 'type', 'disabled', 'checked',
  'readonly', 'required', 'selected', 'multiple', 'open', 'value', 'width', 'height', 'align',
  'bgcolor', 'color', 'size', 'border', 'cellpadding', 'cellspacing', 'valign', 'nowrap']);

export class ClassList {
  private _set: Set<string> = new Set();
  owner: Element;

  constructor(owner: Element, initial?: string) {
    this.owner = owner;
    if (initial) for (const t of initial.split(/\s+/)) if (t) this._set.add(t);
  }
  get length(): number { return this._set.size; }
  item(i: number): string | null { return [...this._set][i] ?? null; }
  contains(token: string): boolean { return this._set.has(token); }
  add(...tokens: string[]): void {
    let changed = false;
    for (const t of tokens) {
      const clean = String(t).trim();
      if (clean && !this._set.has(clean)) { this._set.add(clean); changed = true; }
    }
    if (changed) this._sync();
  }
  remove(...tokens: string[]): void {
    let changed = false;
    for (const t of tokens) {
      if (this._set.delete(String(t).trim())) changed = true;
    }
    if (changed) this._sync();
  }
  toggle(token: string, force?: boolean): boolean {
    const has = this._set.has(token);
    const target = force === undefined ? !has : force;
    if (target === has) return target;
    if (target) this.add(token); else this.remove(token);
    return target;
  }
  replace(oldToken: string, newToken: string): boolean {
    if (!this._set.has(oldToken)) return false;
    this.remove(oldToken);
    this.add(newToken);
    return true;
  }
  get value(): string { return [...this._set].join(' '); }
  set value(v: string) {
    this._set.clear();
    for (const t of String(v).split(/\s+/)) if (t) this._set.add(t);
    this._sync();
  }
  forEach(fn: (t: string) => void): void { [...this._set].forEach(fn); }
  toString(): string { return this.value; }
  [Symbol.iterator]() { return this._set[Symbol.iterator](); }

  private _sync(): void {
    // Escribir de vuelta al atributo class sin pasar por classList.value (recursión)
    const serialized = [...this._set].join(' ');
    const attrs = (this.owner as any)._attrs as Map<string, string>;
    const oldValue = attrs.get('class') ?? null;
    if (serialized) attrs.set('class', serialized);
    else attrs.delete('class');
    this.owner._onAttrsChanged('class', { oldValue });
  }
}

// ---------------------------------------------------------------------------
// Element
// ---------------------------------------------------------------------------
export class Element extends DomNode {
  namespace: 'html' | 'svg' | 'math' = 'html';
  private _namespaceURIOverride: string | null | undefined;
  private _prefixOverride: string | null | undefined;
  _attributeNamespaces = new Map<string, string | null>();
  tagName: string;
  _attrs: Map<string, string>;
  _settingStyleAttribute = false;
  classList: ClassList;
  style: any; // InlineStyleDeclaration (css/styledecl.ts) — evita import circular
  // Estado del motor
  _computedStyle: any = undefined;
  _boxes: any = undefined;
  _cascadeDirty?: boolean;
  _state: { hover: boolean; active: boolean; focus: boolean; checked: boolean | undefined; selected?: boolean; indeterminate?: boolean; disabled: boolean | undefined; modal?: boolean; modalOrder?: number; returnValue?: string } = {
    hover: false, active: false, focus: false, checked: undefined, disabled: undefined,
  };
  _value: string | null = null;
  _svgTree: any = null; // árbol SVG parseado para <svg> inline
  _loadedImage: any = null; // Image del host cargada
  _imageFailed = false;
  _fontFamilyUsed = false;
  _usedRules?: Array<{ rule: any; specificity: [number, number, number]; declarations: any[] }>;

  constructor(tag: string, namespace: 'html' | 'svg' | 'math' = 'html') {
    super(ELEMENT_NODE);
    this.tagName = tag;
    this.namespace = namespace;
    this._attrs = new Map();
    this.classList = new ClassList(this);
    // style se asigna por el motor (InlineStyleDeclaration); aquí placeholder
    this.style = null;
  }

  get localName(): string {
    const colon = this.tagName.indexOf(':');
    return colon < 0 ? this.tagName : this.tagName.slice(colon + 1);
  }
  get prefix(): string | null {
    if (this._prefixOverride !== undefined) return this._prefixOverride;
    const colon = this.tagName.indexOf(':');
    return colon < 0 ? null : this.tagName.slice(0, colon);
  }
  get nodeName(): string {
    const qualifiedName = this.prefix ? `${this.prefix}:${this.localName}` : this.localName;
    return this.namespaceURI === 'http://www.w3.org/1999/xhtml' ? qualifiedName.toUpperCase() : qualifiedName;
  }
  get namespaceURI(): string | null {
    if (this._namespaceURIOverride !== undefined) return this._namespaceURIOverride;
    if (this.namespace === 'svg') return 'http://www.w3.org/2000/svg';
    if (this.namespace === 'math') return 'http://www.w3.org/1998/Math/MathML';
    return 'http://www.w3.org/1999/xhtml';
  }
  _setNamespaceURI(value: string | null): void { this._namespaceURIOverride = value; }
  _setNamespacePrefix(value: string | null): void { this._prefixOverride = value; }

  // --- Atributos ---
  getAttribute(name: string): string | null {
    // lookup exacto para SVG (case-preserving) con fallback minúsculas
    const v = this._attrs.get(name) ?? (this.namespaceURI === 'http://www.w3.org/1999/xhtml' ? this._attrs.get(name.toLowerCase()) : undefined);
    return v === undefined ? null : v;
  }
  setAttribute(name: string, value: string): void {
    // los elementos SVG conservan la capitalización de sus atributos
    // (viewBox, gradientUnits…); HTML los minúsculiza
    const norm = this.namespaceURI !== 'http://www.w3.org/1999/xhtml' ? name : name.toLowerCase();
    const oldValue = this._attrs.get(norm) ?? null;
    this._attributeNamespaces.delete(norm);
    // style="..." en el markup → InlineStyleDeclaration (los estilos inline
    // estáticos de páginas reales deben llegar a la cascada)
    if (norm === 'style' && this.style) {
      this._settingStyleAttribute = true;
      try { (this.style as any).cssText = String(value); } catch { /* decl inválida */ }
      this._settingStyleAttribute = false;
    }
    this._attrs.set(norm, String(value));
    this._onAttrsChanged(norm, { oldValue });
  }
  setAttributeNS(ns: string | null, name: string, value: string): void {
    const norm = this.namespaceURI === 'http://www.w3.org/1999/xhtml' ? name.toLowerCase() : name;
    const oldValue = this._attrs.get(norm) ?? null;
    if ((!ns || ns === 'http://www.w3.org/1999/xhtml') && norm.toLowerCase() === 'style' && this.style) {
      this._settingStyleAttribute = true;
      try { (this.style as any).cssText = String(value); } catch { /* decl inválida */ }
      this._settingStyleAttribute = false;
    }
    this._attrs.set(norm, String(value));
    this._attributeNamespaces.set(norm, ns || null);
    this._onAttrsChanged(norm, { oldValue }, ns || null);
  }
  removeAttribute(name: string): void {
    const norm = this.namespaceURI === 'http://www.w3.org/1999/xhtml' ? name.toLowerCase() : name;
    const oldValue = this._attrs.get(norm);
    this._attributeNamespaces.delete(norm);
    if (norm === 'style' && this.style) {
      this._settingStyleAttribute = true;
      try { (this.style as any).cssText = ''; } catch { /* noop */ }
      this._settingStyleAttribute = false;
    }
    this._attrs.delete(norm);
    this._onAttrsChanged(norm, oldValue === undefined ? undefined : { oldValue });
  }
  hasAttribute(name: string): boolean {
    return this._attrs.has(this.namespaceURI === 'http://www.w3.org/1999/xhtml' ? name.toLowerCase() : name);
  }
  getAttributeNS(ns: string | null, localName: string): string | null {
    const expected = ns || null;
    for (const [qualifiedName, value] of this._attrs) {
      const colon = qualifiedName.indexOf(':');
      const local = colon < 0 ? qualifiedName : qualifiedName.slice(colon + 1);
      const namespace = this._attributeNamespaces.get(qualifiedName) ?? null;
      const localMatches = this.namespaceURI === 'http://www.w3.org/1999/xhtml'
        ? local.toLowerCase() === localName.toLowerCase()
        : local === localName;
      if (namespace === expected && localMatches) return value;
    }
    return null;
  }
  hasAttributeNS(ns: string | null, localName: string): boolean {
    return this.getAttributeNS(ns, localName) !== null;
  }
  removeAttributeNS(ns: string | null, localName: string): void {
    const expected = ns || null;
    for (const [qualifiedName] of this._attrs) {
      const colon = qualifiedName.indexOf(':');
      const local = colon < 0 ? qualifiedName : qualifiedName.slice(colon + 1);
      const namespace = this._attributeNamespaces.get(qualifiedName) ?? null;
      const localMatches = this.namespaceURI === 'http://www.w3.org/1999/xhtml'
        ? local.toLowerCase() === localName.toLowerCase()
        : local === localName;
      if (namespace === expected && localMatches) {
        const oldValue = this._attrs.get(qualifiedName) ?? null;
        this._attrs.delete(qualifiedName);
        this._attributeNamespaces.delete(qualifiedName);
        if (expected === null && qualifiedName.toLowerCase() === 'style' && this.style) {
          this._settingStyleAttribute = true;
          try { (this.style as any).cssText = ''; } catch { /* noop */ }
          this._settingStyleAttribute = false;
        }
        this._onAttrsChanged(qualifiedName, { oldValue }, expected);
        return;
      }
    }
  }
  /** toggleAttribute(name, force?) — alterna el atributo; devuelve su presencia final. */
  toggleAttribute(name: string, force?: boolean): boolean {
    const present = this.hasAttribute(name);
    const next = force === undefined ? !present : !!force;
    if (next && !present) this.setAttribute(name, '');
    else if (!next && present) this.removeAttribute(name);
    return next;
  }
  hasAttributes(): boolean { return this._attrs.size > 0; }
  getAttributeNames(): string[] { return [...this._attrs.keys()]; }
  get attributes(): { length: number; getNamedItem: (n: string) => { name: string; value: string } | null } {
    const list = [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
    return {
      length: list.length,
      getNamedItem: (n: string) => list.find(a => a.name === n) ?? null,
    };
  }
  get id(): string { return this._attrs.get('id') ?? ''; }
  set id(v: string) { this.setAttribute('id', v); }
  get className(): string { return this._attrs.get('class') ?? ''; }
  set className(v: string) { this.setAttribute('class', v); }
  get hidden(): boolean { return this.hasAttribute('hidden'); }
  set hidden(v: boolean) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }

  get dataset(): any {
    const proxy = new Proxy({} as Record<string, string>, {
      get: (_t, prop: string) => {
        if (typeof prop !== 'string') return undefined;
        return this._attrs.get('data-' + prop.replace(/[A-Z]/g, m => '-' + m.toLowerCase())) ?? undefined;
      },
      set: (_t, prop: string, value: any) => {
        if (typeof prop === 'string') {
          this.setAttribute('data-' + prop.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), String(value));
        }
        return true;
      },
      has: (_t, prop: string) => typeof prop === 'string' && this.hasAttribute('data-' + prop),
      deleteProperty: (_t, prop: string) => {
        if (typeof prop === 'string') this.removeAttribute('data-' + prop);
        return true;
      },
    });
    return proxy;
  }

  _onAttrsChanged(name?: string, mutation?: { oldValue: string | null }, attributeNamespace: string | null = null): void {
    const unprefixed = !!name && !name.includes(':');
    const localName = name?.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
    if (name && mutation) {
      queueMutationRecord({ type: 'attributes', target: this, attributeName: name, attributeNamespace, oldValue: mutation.oldValue });
    }
    // Un atributo open escrito directamente abre un diálogo no modal. El
    // estado modal solo lo establecen showModal() y su acción de teclado.
    if (name === 'open' && this.tagName === 'dialog') this._state.modal = false;
    // classList debe reflejar el atributo class (parse externo o setAttribute)
    const cls = this._attrs.get('class');
    const current = this.classList.value;
    if (name === 'class' && cls !== current) {
      // re-sincronizar el set interno sin reescribir el atributo
      (this.classList as any)._set.clear();
      if (cls) for (const t of cls.split(/\s+/)) if (t) (this.classList as any)._set.add(t);
    }
    let engine = this._engine;
    if (!engine) {
      let parent = this.parentNode;
      while (parent) {
        if (parent._engine) { engine = parent._engine; break; }
        parent = parent.parentNode;
      }
    }
    if (!engine) engine = (this.ownerDocument as any)?._engine;
    // Muchos atributos no participan en la cascada (href, src, alt, data-*,
    // aria-*, title…). Con un selector de atributo [attr] sí pueden hacerlo, así
    // que solo se evita la recascada cuando NINGUNA regla usa ese atributo.
    // `hidden` es especial: la hoja del UA lo oculta siempre.
    if (name && !CASCADE_ATTRS.has(name) && !(unprefixed && (name === 'hidden' || name === 'style' || name === 'class'))) {
      if (!(engine as any)?.styleEngine?.usesAttributeSelector?.(localName ?? name)) {
        // Solo se re-sincroniza el valor; el cálculo queda intacto.
        return;
      }
    }
    if (engine && this.nodeType === ELEMENT_NODE) {
      const affected: Element[] = [this];
      const collectDescendants = (n: DomNode) => {
        for (const c of n.childNodes) {
          if (c.nodeType === ELEMENT_NODE) affected.push(c as Element);
          collectDescendants(c);
        }
      };
      collectDescendants(this);
      const parent = this.parentNode;
      if (parent) for (const sibling of parent.childNodes) {
        if (sibling !== this) collectDescendants(sibling);
        if (sibling !== this && sibling.nodeType === ELEMENT_NODE) affected.push(sibling as Element);
      }
      engine.captureTransitionSnapshotsBeforeMutation?.(affected);
    }
    // recascada acotada: este subárbol + hermanos (`.a + .b` puede cambiar)
    this._computedStyle = undefined;
    this._boxes = undefined;
    (this as any)._cascadeDirty = true;
    const clearSubtree = (n: DomNode) => {
      if (n.nodeType === ELEMENT_NODE) {
        const el = n as Element;
        el._computedStyle = undefined;
        el._boxes = undefined;
        el._cascadeDirty = true;
      }
      for (const c of n.childNodes) clearSubtree(c);
    };
    for (const c of this.childNodes) clearSubtree(c);
    const p = this.parentNode;
    if (p) {
      for (const sib of p.childNodes) {
        if (sib !== this && sib.nodeType === ELEMENT_NODE) clearSubtree(sib);
      }
    }
    if (engine) {
      if (engine.invalidateGuard > 0) return;
      engine.invalidateScopedDom();
    }
  }

  _onStyleDeclarationChanged(previousCssText: string): void {
    if (this._settingStyleAttribute) return;
    const oldValue = this._attrs.get('style') ?? null;
    const cssText = this.style?.cssText ?? '';
    if (cssText) this._attrs.set('style', cssText);
    else this._attrs.delete('style');
    if (oldValue !== cssText || previousCssText !== cssText) {
      this._onAttrsChanged('style', { oldValue });
    }
  }

  // --- Estructura de elementos ---
  get children(): Element[] {
    // Se consulta en cada recorrido de layout, pintado y eventos; filtrar
    // childNodes una y otra vez creaba arrays nuevos constantemente.
    let c = this._elChildren;
    if (!c) {
      c = this.childNodes.filter(n => n.nodeType === ELEMENT_NODE) as Element[];
      this._elChildren = c;
    }
    return c;
  }
  get firstElementChild(): Element | null { return this.children[0] ?? null; }
  get lastElementChild(): Element | null { const c = this.children; return c[c.length - 1] ?? null; }
  get childElementCount(): number { return this.children.length; }

  // --- textContent / innerHTML ---
  set innerHTML(html: string) {
    const eng = (this as any)._engine as any;
    if (eng) eng.invalidateGuard++;
    try {
      for (const c of [...this.childNodes]) this.removeChild(c);
      domHooks.parseHtmlIntoElement?.(this, html);
    } finally {
      if (eng) eng.invalidateGuard--;
    }
    this._invalidateSubtree(this);
  }
  get innerHTML(): string {
    return domHooks.serializeElementChildren?.(this) ?? '';
  }
  get outerHTML(): string {
    return domHooks.serializeElement?.(this) ?? '';
  }
  set outerHTML(html: string) {
    const frag = domHooks.parseFragment?.(html, this.ownerDocument!);
    if (frag && this.parentNode) this.parentNode.replaceChild(frag, this);
  }
  insertAdjacentHTML(position: 'beforebegin' | 'afterbegin' | 'beforeend' | 'afterend', html: string): void {
    const frag = domHooks.parseFragment?.(html, this.ownerDocument!);
    if (!frag) return;
    switch (position) {
      case 'beforebegin': this.parentNode?.insertBefore(frag, this); break;
      case 'afterbegin': this.insertBefore(frag, this.firstChild); break;
      case 'beforeend': this.appendChild(frag); break;
      case 'afterend': this.parentNode?.insertBefore(frag, this.nextSibling); break;
    }
  }

  // --- Formularios (elementos de entrada) ---
  get type(): string { return this.getAttribute('type') ?? (this.tagName === 'input' ? 'text' : this.tagName); }
  set type(v: string) { this.setAttribute('type', v); }
  get name(): string { return this.getAttribute('name') ?? ''; }
  set name(v: string) { this.setAttribute('name', v); }
  get defaultValue(): string {
    if (this.tagName === 'textarea') return this.textContent ?? '';
    return this.getAttribute('value') ?? '';
  }
  set defaultValue(v: string) {
    const value = String(v);
    if (this.tagName === 'textarea') this.textContent = value;
    else this.setAttribute('value', value);
  }
  get value(): string {
    if (this.tagName === 'input' && (this.type === 'checkbox' || this.type === 'radio')) return this._value ?? this.getAttribute('value') ?? 'on';
    if (this.tagName === 'select') {
      const options = this.querySelectorAll('option');
      const selected = options.filter(option => option.selected && !option.disabled);
      const option = this.multiple ? selected[0] : selected[selected.length - 1];
      if (!option) return '';
      return option.value;
    }
    if (this.tagName === 'option') {
      return this.getAttribute('value') ?? (this.textContent ?? '').trim().replace(/\s+/g, ' ');
    }
    if (this.tagName === 'textarea') return this._value ?? this.textContent ?? '';
    return this._value ?? this.getAttribute('value') ?? '';
  }
  set value(v: string) {
    const value = String(v);
    if (this.tagName === 'select') {
      const options = this.querySelectorAll('option');
      let matched = false;
      for (const option of options) {
        const selected = !matched && option.value === value;
        option._state.selected = selected;
        if (selected) matched = true;
      }
      this._value = null;
    } else if (this.tagName === 'option') {
      this.setAttribute('value', value);
    } else if (this.tagName === 'input' && (this.type === 'checkbox' || this.type === 'radio')) {
      this.setAttribute('value', value);
      this._value = null;
    } else {
      this._value = value;
    }
    // el value no participa en la cascada (solo en el layout del control)
    if (this._engine) { if (this._engine.invalidateGuard > 0) return; this._engine.invalidateScopedDom(); }
  }
  get checked(): boolean {
    if (this._state.checked !== undefined) return this._state.checked;
    return this.hasAttribute('checked');
  }
  set checked(v: boolean) {
    this._state.checked = !!v;
    // pseudo-clases de estado pueden afectar hermanos (`:checked + label`)
    this._onAttrsChanged();
  }
  get defaultChecked(): boolean { return this.hasAttribute('checked'); }
  set defaultChecked(v: boolean) {
    if (v) this.setAttribute('checked', '');
    else this.removeAttribute('checked');
  }
  get indeterminate(): boolean { return this.tagName === 'input' && this._state.indeterminate === true; }
  set indeterminate(v: boolean) {
    if (this.tagName !== 'input') return;
    this._state.indeterminate = !!v;
    this._onAttrsChanged();
  }
  get selected(): boolean {
    if (this._state.selected !== undefined) return this._state.selected;
    if (this.tagName !== 'option') return this.hasAttribute('selected');
    if (this.hasAttribute('selected')) return true;
    let select = this.parentElement;
    while (select && select.tagName !== 'select') select = select.parentElement;
    if (!select || select.multiple) return false;
    const options = select.querySelectorAll('option');
    const marked = options.filter(option => option._state.selected ?? option.hasAttribute('selected'));
    if (marked.length) return marked[marked.length - 1] === this;
    return options.find(option => !option.disabled) === this;
  }
  set selected(v: boolean) {
    const selected = !!v;
    if (this.tagName === 'option' && selected) {
      let select = this.parentElement;
      while (select && select.tagName !== 'select') select = select.parentElement;
      if (select && !select.multiple) {
        for (const option of select.querySelectorAll('option')) {
          if (option !== this) option._state.selected = false;
        }
      }
    }
    this._state.selected = selected;
    this._onAttrsChanged();
  }
  get defaultSelected(): boolean { return this.hasAttribute('selected'); }
  set defaultSelected(v: boolean) {
    if (v) this.setAttribute('selected', '');
    else this.removeAttribute('selected');
  }
  get multiple(): boolean { return this.hasAttribute('multiple'); }
  set multiple(v: boolean) {
    if (v) this.setAttribute('multiple', '');
    else this.removeAttribute('multiple');
  }
  get selectedIndex(): number {
    if (this.tagName !== 'select') return -1;
    return this.querySelectorAll('option').findIndex(option => option.selected);
  }
  set selectedIndex(value: number) {
    if (this.tagName !== 'select') return;
    const index = Math.trunc(Number(value));
    const options = this.querySelectorAll('option');
    for (let optionIndex = 0; optionIndex < options.length; optionIndex++) {
      options[optionIndex]._state.selected = optionIndex === index;
    }
    this._value = null;
    this._engine?.invalidate('style');
  }
  get index(): number {
    if (this.tagName !== 'option') return -1;
    let select = this.parentElement;
    while (select && select.tagName !== 'select') select = select.parentElement;
    return select ? select.querySelectorAll('option').indexOf(this) : -1;
  }
  get disabled(): boolean { return this._state.disabled ?? this.hasAttribute('disabled'); }
  set disabled(v: boolean) { this._state.disabled = !!v; this._onAttrsChanged(); }
  get readOnly(): boolean { return this.hasAttribute('readonly'); }
  set readOnly(v: boolean) { if (v) this.setAttribute('readonly', ''); else this.removeAttribute('readonly'); }
  get required(): boolean { return this.hasAttribute('required'); }
  set required(v: boolean) { if (v) this.setAttribute('required', ''); else this.removeAttribute('required'); }
  get placeholder(): string { return this.getAttribute('placeholder') ?? ''; }
  set placeholder(v: string) { this.setAttribute('placeholder', v); }
  get maxLength(): number { return parseInt(this.getAttribute('maxlength') ?? '-1', 10); }

  /** Validación básica de formularios (required, pattern, type=email/url/number, min/max/maxlength). */
  checkValidity(): boolean {
    const type = this.tagName === 'textarea' ? 'text' : this.type;
    const v = this.value ?? '';
    if (this.disabled || this.readOnly) return true;
    if (this.required && v.trim() === '') return false;
    if (v !== '') {
      if (this.hasAttribute('pattern')) {
        const re = new RegExp('^(?:' + this.getAttribute('pattern') + ')$');
        if (!re.test(v)) return false;
      }
      if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return false;
      if (type === 'url' && !/^https?:\/\/\S+\.\S+/.test(v)) return false;
      if (type === 'number') {
        const n = parseFloat(v);
        if (isNaN(n)) return false;
        const min = this.getAttribute('min'), max = this.getAttribute('max');
        if (min !== null && n < parseFloat(min)) return false;
        if (max !== null && n > parseFloat(max)) return false;
      }
      const ml = this.maxLength;
      if (ml >= 0 && v.length > ml) return false;
    }
    return true;
  }
  get validity(): { valid: boolean } { return { valid: this.checkValidity() }; }

  get form(): Element | null {
    if (this.tagName === 'option') {
      let select = this.parentElement;
      while (select && select.tagName !== 'select') select = select.parentElement;
      return select?.form ?? null;
    }
    const formId = this.getAttribute('form');
    if (formId !== null) {
      const owner = this.ownerDocument?.getElementById(formId) ?? null;
      return owner?.tagName === 'form' ? owner : null;
    }
    let p = this.parentElement;
    while (p && p.tagName !== 'form') p = p.parentElement;
    return p;
  }

  /** reset() — restaura los campos del formulario a sus valores iniciales.
   * Se guardan los valores de atributo (o vacío) como estado inicial. */
  reset(): void {
    const fields = this.tagName === 'form'
      ? [...new Set([
        ...(this.ownerDocument?.querySelectorAll('input,select,textarea') ?? []),
        ...this.querySelectorAll('input,select,textarea'),
      ])].filter((field: any) => field.form === this)
      : [this];
    for (const field of fields) {
      field._value = null;
      field._state.checked = field.hasAttribute('checked');
      field._state.indeterminate = false;
      if (field.tagName === 'select') {
        const options = field.querySelectorAll('option');
        if (field.multiple) {
          for (const option of options) option._state.selected = undefined;
        } else {
          const selectedDefault = options.filter(option => option.hasAttribute('selected')).at(-1);
          for (const option of options) option._state.selected = selectedDefault ? option === selectedDefault : undefined;
        }
      }
      field._onAttrsChanged?.();
    }
    this._engine?.invalidate('style');
  }

  // --- Selección y coincidencia (delegado al matcher CSS) ---
  matches(selector: string): boolean {
    return matchesSelector(this, selector);
  }
  closest(selector: string): Element | null {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let el: Element | null = this;
    while (el) {
      if (matchesSelector(el, selector)) return el;
      el = el.parentElement;
    }
    return null;
  }
  querySelector(selector: string): Element | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  querySelectorAll(selector: string): Element[] {
    const ast = parseSelectorList(selector);
    if (!ast) return [];
    const out: Element[] = [];
    const root = this as DomNode;
    const visit = (node: DomNode) => {
      for (const child of node.childNodes) {
        if (child.nodeType === ELEMENT_NODE) {
          const c = child as Element;
          // el propio root no se incluye; los descendientes sí
          if (c !== root && matchesSelector(c, selector, ast, root as Element)) out.push(c);
          visit(c);
        }
      }
    };
    visit(root);
    return out;
  }

  getElementsByTagName(tag: string): Element[] {
    const lower = String(tag).toLowerCase();
    return [...this.descendants()].filter(node => node.nodeType === ELEMENT_NODE &&
      (lower === '*' || (node as Element).tagName === lower)) as Element[];
  }

  getElementsByClassName(classNames: string): Element[] {
    const tokens = String(classNames).split(/\s+/).filter(Boolean);
    return [...this.descendants()].filter(node => node.nodeType === ELEMENT_NODE &&
      tokens.every(token => (node as Element).classList.contains(token))) as Element[];
  }

  cloneNode(deep = false): DomNode {
    const clone = new Element(this.tagName, this.namespace);
    clone.ownerDocument = this.ownerDocument;
    clone._namespaceURIOverride = this._namespaceURIOverride;
    clone._prefixOverride = this._prefixOverride;
    clone._state = { ...this._state };
    clone._attrs = new Map(this._attrs);
    clone._attributeNamespaces = new Map(this._attributeNamespaces);
    (clone.classList as any)._set = new Set((this.classList as any)._set);
    if (this.style) clone.style = this.style.cloneFor(clone);
    if (!deep) return clone;
    for (const child of this.childNodes) {
      if (child.nodeType === TEXT_NODE) clone.appendChild(new Text((child as Text).data));
      else if (child.nodeType === COMMENT_NODE) clone.appendChild(new Comment((child as Comment).data));
      else if (child.nodeType === ELEMENT_NODE) clone.appendChild((child as Element).cloneNode(true));
    }
    return clone;
  }

  // --- Inserciones convenientes ---
  append(...nodes: (DomNode | string)[]): void {
    for (const n of nodes) this.appendChild(typeof n === 'string' ? new Text(n) : n);
  }
  prepend(...nodes: (DomNode | string)[]): void {
    const frag = nodes.map(n => (typeof n === 'string' ? new Text(n) : n));
    let ref: DomNode | null = this.firstChild;
    for (const n of frag) { this.insertBefore(n, ref); ref = null; }
  }
  before(...nodes: (DomNode | string)[]): void {
    for (const n of nodes) this.parentNode?.insertBefore(typeof n === 'string' ? new Text(n) : n, this);
  }
  after(...nodes: (DomNode | string)[]): void {
    for (const n of nodes) this.parentNode?.insertBefore(typeof n === 'string' ? new Text(n) : n, this.nextSibling);
  }
  replaceWith(...nodes: (DomNode | string)[]): void {
    for (const n of nodes) this.parentNode?.insertBefore(typeof n === 'string' ? new Text(n) : n, this);
    this.remove();
  }
  /** replaceChildren(...nodes) — vacía el nodo y añade los nuevos hijos. */
  replaceChildren(...nodes: (DomNode | string)[]): void {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.append(...nodes);
  }
  /** insertAdjacentElement(pos, el) — inserta un nodo respecto a este. */
  insertAdjacentElement(
    position: 'beforebegin' | 'afterbegin' | 'beforeend' | 'afterend',
    element: DomNode,
  ): DomNode | null {
    switch (position) {
      case 'beforebegin': this.parentNode?.insertBefore(element, this); break;
      case 'afterbegin': this.insertBefore(element, this.firstChild); break;
      case 'beforeend': this.appendChild(element); break;
      case 'afterend': this.parentNode?.insertBefore(element, this.nextSibling); break;
      default: return null;
    }
    return element;
  }
  /** getRootNode() — raíz del árbol (documento o fragmento). */
  getRootNode(): DomNode {
    let root: DomNode = this;
    while (root.parentNode) root = root.parentNode;
    return root;
  }
  /** isConnected — el nodo pertenece al documento. */
  get isConnected(): boolean {
    return this.getRootNode().nodeType === DOCUMENT_NODE;
  }

  focus(_options?: any): void { this._engine?.requestFocus(this); }
  blur(): void { this._engine?.requestFocus(null); }
  click(): void {
    const engine = (this as any)._engine ?? (this.ownerDocument as any)?._engine;
    engine?.events?.synthesizeClick(this);
  }
}

// ---------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------
export class Document extends DomNode {
  documentElement: Element | null = null;
  head: Element | null = null;
  body: Element | null = null;
  compatMode: 'BackCompat' | 'CSS1Compat' = 'CSS1Compat';
  _title = '';
  readyState = 'loading';
  _location: any = null; // asignado por el motor
  _engine: any = null;

  constructor() {
    super(DOCUMENT_NODE);
    this.ownerDocument = this;
  }

  createElement(tag: string, namespace?: 'html' | 'svg' | 'math'): Element {
    const lower = tag.toLowerCase();
    const ns = namespace ?? (lower === 'svg' || lower.startsWith('svg:') ? 'svg' : 'html');
    const el = elementWithStyle(ns === 'svg' ? tag : lower, ns);
    if (ns === 'svg' && tag.includes(':')) el.tagName = tag.split(':')[1];
    el.ownerDocument = this;
    return el;
  }
  createElementNS(ns: string | null, qualifiedName: string): Element {
    const localName = qualifiedName.includes(':') ? qualifiedName.slice(qualifiedName.indexOf(':') + 1) : qualifiedName;
    const prefix = qualifiedName.includes(':') ? qualifiedName.slice(0, qualifiedName.indexOf(':')) : null;
    const namespace = ns === 'http://www.w3.org/2000/svg' ? 'svg'
      : ns === 'http://www.w3.org/1998/Math/MathML' ? 'math'
        : ns === 'http://www.w3.org/1999/xhtml' ? 'html' : 'html';
    const el = elementWithStyle(namespace === 'html' && ns && ns !== 'http://www.w3.org/1999/xhtml' ? localName :
      namespace === 'html' ? localName.toLowerCase() : localName, namespace);
    el._setNamespaceURI(ns);
    el._setNamespacePrefix(prefix);
    el.ownerDocument = this;
    return el;
  }
  createTextNode(data: string): Text { const node = new Text(data); node.ownerDocument = this; return node; }
  createComment(data: string): Comment { const node = new Comment(data); node.ownerDocument = this; return node; }
  createDocumentFragment(): DocumentFragment { return new DocumentFragment(this); }
  createEvent(): any { return {}; }

  getElementById(id: string): Element | null {
    for (const d of this.descendants()) {
      if (d.nodeType === ELEMENT_NODE && (d as Element).getAttribute('id') === id) return d as Element;
    }
    return null;
  }
  elementFromPoint(x: number, y: number): Element | null {
    const engine = this._engine;
    const clientX = Number(x), clientY = Number(y);
    const viewport = engine?.viewport;
    if (!engine || !Number.isFinite(clientX + clientY) || !viewport ||
        clientX < 0 || clientY < 0 || clientX >= viewport.width || clientY >= viewport.height) return null;
    engine.flushLayout?.();
    const scroll = engine.rootScroll ?? { x: 0, y: 0 };
    const hit = engine.input?.hit({
      clientX, clientY,
      docX: clientX + scroll.x,
      docY: clientY + scroll.y,
    });
    return hit?.element ?? null;
  }
  elementsFromPoint(x: number, y: number): Element[] {
    const engine = this._engine;
    const clientX = Number(x), clientY = Number(y);
    const viewport = engine?.viewport;
    if (!engine || !Number.isFinite(clientX + clientY) || !viewport ||
        clientX < 0 || clientY < 0 || clientX >= viewport.width || clientY >= viewport.height) return [];
    engine.flushLayout?.();
    const scroll = engine.rootScroll ?? { x: 0, y: 0 };
    return (engine.input?.hits({
      clientX, clientY,
      docX: clientX + scroll.x,
      docY: clientY + scroll.y,
    }) ?? []).map((hit: { element: Element }) => hit.element);
  }
  getElementsByTagName(tag: string): Element[] {
    const lower = tag.toLowerCase();
    return [...this.descendants()].filter(n =>
      n.nodeType === ELEMENT_NODE && (lower === '*' || (n as Element).tagName === lower)) as Element[];
  }
  getElementsByClassName(cls: string): Element[] {
    const tokens = cls.split(/\s+/).filter(Boolean);
    return [...this.descendants()].filter(n =>
      n.nodeType === ELEMENT_NODE && tokens.every(t => (n as Element).classList.contains(t))) as Element[];
  }
  querySelector(selector: string): Element | null { return this.querySelectorAll(selector)[0] ?? null; }
  querySelectorAll(selector: string): Element[] {
    const root = this.documentElement;
    if (!root) return [];
    const ast = parseSelectorList(selector);
    if (!ast) return [];
    const matches = matchesSelector(root, selector, ast, root) ? [root] : [];
    return matches.concat(root.querySelectorAll(selector));
  }

  get scripts(): Element[] { return this.getElementsByTagName('script'); }
  get doctype(): DocumentType | null {
    return (this.childNodes.find(node => node.nodeType === DOCUMENT_TYPE_NODE) as DocumentType | undefined) ?? null;
  }
  get styleSheets(): any[] { return this._engine?.styleSheets ?? []; }
  get activeElement(): Element | null { return this._engine?.focusedElement ?? this.body; }

  set title(v: string) {
    this._title = v;
    const t = this.head?.querySelector('title');
    if (t) t.textContent = v;
  }
  get title(): string {
    const t = this.head?.querySelector('title');
    return t?.textContent ?? this._title;
  }
}

/** Crea un Element con su InlineStyleDeclaration asignada (usado por parser y createElement del engine). */
export function elementWithStyle(tag: string, namespace: 'html' | 'svg' | 'math' = 'html'): Element {
  const el = new Element(tag, namespace);
  el.style = new InlineStyleDeclaration(el);
  return el;
}
