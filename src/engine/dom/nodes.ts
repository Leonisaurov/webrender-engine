// DOM Engine — representación propia del árbol de documento.
// Implementa las APIs DOM más usadas por páginas modernas, con integración
// al motor (invalidación de render, estado de pseudo-clases, listeners).


import { chargeSelectorMatchBudget, matchesSelector, parseSelectorList, type SelectorMatchBudget } from '../css/matcher';
import { InlineStyleDeclaration } from '../css/styledecl';
import { EngineEvent, dispatchEvent } from '../events/events';
import { hasMutationObservers, queueMutationRecord } from './mutation';
import { MAX_DOM_CLONE_STRING_BYTES, MAX_DOM_EQUALITY_STRING_BYTES, MAX_DOM_NORMALIZE_TEXT_BYTES, MAX_DOM_TRAVERSAL_NODES } from './limits';
const FORM_ASSOCIATED_CONTROL_TAGS = new Set(['button', 'fieldset', 'input', 'object', 'output', 'select', 'textarea']);
export { MAX_DOM_CLONE_STRING_BYTES, MAX_DOM_EQUALITY_STRING_BYTES, MAX_DOM_NORMALIZE_TEXT_BYTES, MAX_DOM_TRAVERSAL_NODES } from './limits';

export const ELEMENT_NODE = 1;
export const TEXT_NODE = 3;
export const COMMENT_NODE = 8;
export const DOCUMENT_NODE = 9;
export const DOCUMENT_TYPE_NODE = 10;
export const DOCUMENT_FRAGMENT_NODE = 11;

export function measureUtf8BytesAtMost(value: string, maximumBytes: number): number | null {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x7f) bytes++;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index++;
      } else bytes += 3;
    } else bytes += 3;
    if (bytes > maximumBytes) return null;
  }
  return bytes;
}

let uidCounter = 1;
export function nextUid(): number { return uidCounter++; }

// ---------------------------------------------------------------------------
// Hooks para romper dependencias circulares (parser CSS/HTML ↔ DOM)
// ---------------------------------------------------------------------------
export interface DomHooks {
  parseHtmlIntoElement(el: Element, html: string): void;
  serializeElementChildren(el: Element): string;
  serializeElement(el: Element): string;
  serializeElementChildrenBounded?(el: Element, maxVisitedNodes: number, maxBytes: number): string;
  serializeElementBounded?(el: Element, maxVisitedNodes: number, maxBytes: number): string;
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
  get nodeValue(): string | null {
    return this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE ? String((this as any).data ?? '') : null;
  }
  set nodeValue(value: string | null) {
    if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) (this as any).data = String(value ?? '');
  }

  // --- Estructura básica ---
  get firstChild(): DomNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): DomNode | null { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get parentElement(): Element | null {
    const parent = this.parentNode;
    return parent?.nodeType === ELEMENT_NODE ? parent as Element : null;
  }
  hasChildNodes(): boolean { return this.childNodes.length > 0; }
  indexOfChild(node: DomNode): number { return this.childNodes.indexOf(node); }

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
    if (node instanceof DocumentFragment) {
      if ((node as DomNode) === this) throw new Error('HierarchyRequestError: a DocumentFragment cannot contain itself');
      const insertedNodes = node.childNodes.slice();
      if (insertedNodes.length === 0) return node;
      const pending = insertedNodes.slice();
      let visited = 0;
      while (pending.length > 0) {
        if (++visited > MAX_DOM_TRAVERSAL_NODES) {
          throw new Error(`DOM DocumentFragment insertion exceeds the ${MAX_DOM_TRAVERSAL_NODES}-node limit`);
        }
        const current = pending.pop()!;
        for (const child of current.childNodes) pending.push(child);
      }
      const insertionIndex = ref && ref.parentNode === this ? this.indexOfChild(ref) : this.childNodes.length;
      const previousSibling = insertionIndex > 0 ? this.childNodes[insertionIndex - 1] : null;
      const nextSibling = insertionIndex < this.childNodes.length ? this.childNodes[insertionIndex] : null;
      const ownerDocument = this.ownerDocument ?? (this as any);
      node.childNodes.length = 0;
      node._elChildren = null;
      for (const child of insertedNodes) {
        child.parentNode = this;
        const adopt = (current: DomNode) => {
          current.ownerDocument = ownerDocument;
          for (const descendant of current.childNodes) adopt(descendant);
        };
        adopt(child);
      }
      this.childNodes.splice(insertionIndex, 0, ...insertedNodes);
      this._elChildren = null;
      queueMutationRecord({
        type: 'childList', target: node, addedNodes: [], removedNodes: insertedNodes,
        previousSibling: null, nextSibling: null,
      });
      queueMutationRecord({
        type: 'childList', target: this, addedNodes: insertedNodes, removedNodes: [],
        previousSibling, nextSibling,
      });
      for (const child of insertedNodes) this._invalidateSubtree(child);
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

  getRootNode(): DomNode {
    let root: DomNode = this;
    while (root.parentNode) root = root.parentNode;
    return root;
  }

  get isConnected(): boolean {
    return this.getRootNode().nodeType === DOCUMENT_NODE;
  }

  normalize(): void {
    let visitedNodes = 0;
    let textBytes = 0;
    const preflight: Array<{ parent: DomNode; index: number }> = [{ parent: this, index: 0 }];
    while (preflight.length > 0) {
      const frame = preflight[preflight.length - 1];
      if (frame.index >= frame.parent.childNodes.length) {
        preflight.pop();
        continue;
      }
      const child = frame.parent.childNodes[frame.index++];
      if (++visitedNodes > MAX_DOM_TRAVERSAL_NODES) {
        throw new Error(`DOM normalize exceeds the ${MAX_DOM_TRAVERSAL_NODES}-node traversal limit`);
      }
      if (child.nodeType === TEXT_NODE) {
        const bytes = measureUtf8BytesAtMost(
          (child as Text).data,
          MAX_DOM_NORMALIZE_TEXT_BYTES - textBytes,
        );
        if (bytes === null) {
          throw new Error(`DOM normalize exceeds the ${MAX_DOM_NORMALIZE_TEXT_BYTES}-byte text limit`);
        }
        textBytes += bytes;
      }
      if (child.childNodes.length > 0) preflight.push({ parent: child, index: 0 });
    }

    type NormalizeOperation =
      | { kind: 'remove'; parent: DomNode; node: DomNode; previousSibling: DomNode | null; nextSibling: DomNode | null }
      | { kind: 'data'; node: Text; oldValue: string; newValue: string };
    interface NormalizeParentPlan {
      parent: DomNode;
      nextChildren: DomNode[];
      removedChildren: DomNode[];
    }
    interface NormalizeFrame extends NormalizeParentPlan {
      index: number;
      changed: boolean;
    }

    const operations: NormalizeOperation[] = [];
    const plans: NormalizeParentPlan[] = [];
    const makeFrame = (parent: DomNode): NormalizeFrame => ({
      parent,
      nextChildren: [],
      removedChildren: [],
      index: 0,
      changed: false,
    });
    const frames: NormalizeFrame[] = [makeFrame(this)];

    // Build all edits iteratively, in descendant order, without changing the
    // live child arrays. This keeps observer order deterministic and atomic.
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      const snapshot = frame.parent.childNodes;
      if (frame.index >= snapshot.length) {
        frames.pop();
        if (frame.changed) plans.push(frame);
        continue;
      }

      const child = snapshot[frame.index];
      if (child.nodeType === TEXT_NODE) {
        const text = child as Text;
        if (text.data.length === 0) {
          const nextSibling = snapshot[frame.index + 1] ?? null;
          operations.push({
            kind: 'remove', parent: frame.parent, node: text,
            previousSibling: frame.nextChildren[frame.nextChildren.length - 1] ?? null,
            nextSibling,
          });
          frame.removedChildren.push(text);
          frame.changed = true;
          frame.index++;
          continue;
        }

        frame.nextChildren.push(text);
        const oldValue = text.data;
        const textParts = [oldValue];
        const emptyTextRemovals: Array<{ node: Text; index: number; previousSibling: DomNode }> = [];
        const nonEmptyTextRemovals: Array<{ node: Text; index: number }> = [];
        let previousLiveSibling: DomNode = text;
        let endIndex = frame.index + 1;
        while (endIndex < snapshot.length && snapshot[endIndex].nodeType === TEXT_NODE) {
          const sibling = snapshot[endIndex] as Text;
          if (sibling.data.length === 0) {
            emptyTextRemovals.push({ node: sibling, index: endIndex, previousSibling: previousLiveSibling });
          } else {
            textParts.push(sibling.data);
            nonEmptyTextRemovals.push({ node: sibling, index: endIndex });
            previousLiveSibling = sibling;
          }
          endIndex++;
        }

        // Empty Text nodes disappear as encountered. Merge the remaining
        // non-empty run once, then remove its siblings from left to right.
        for (const removal of emptyTextRemovals) {
          operations.push({
            kind: 'remove', parent: frame.parent, node: removal.node,
            previousSibling: removal.previousSibling,
            nextSibling: snapshot[removal.index + 1] ?? null,
          });
          frame.removedChildren.push(removal.node);
        }
        const newValue = textParts.length === 1 ? oldValue : textParts.join('');
        if (newValue !== oldValue) operations.push({ kind: 'data', node: text, oldValue, newValue });
        for (let index = 0; index < nonEmptyTextRemovals.length; index++) {
          const removal = nonEmptyTextRemovals[index];
          operations.push({
            kind: 'remove', parent: frame.parent, node: removal.node,
            previousSibling: text,
            nextSibling: nonEmptyTextRemovals[index + 1]?.node ?? snapshot[endIndex] ?? null,
          });
          frame.removedChildren.push(removal.node);
        }
        if (emptyTextRemovals.length > 0 || nonEmptyTextRemovals.length > 0) frame.changed = true;
        frame.index = endIndex;
        continue;
      }

      frame.nextChildren.push(child);
      frame.index++;
      if (child.childNodes.length > 0) frames.push(makeFrame(child));
    }

    if (operations.length === 0) return;

    // Queue records against the original tree so subtree observers still see
    // characterData changes on Text nodes that are removed by normalization.
    for (const operation of operations) {
      if (operation.kind === 'remove') {
        queueMutationRecord({
          type: 'childList', target: operation.parent, removedNodes: [operation.node],
          previousSibling: operation.previousSibling, nextSibling: operation.nextSibling,
        });
      } else {
        queueMutationRecord({ type: 'characterData', target: operation.node, oldValue: operation.oldValue });
      }
    }

    for (const operation of operations) {
      if (operation.kind === 'data') operation.node._setDataForNormalize(operation.newValue);
    }

    let engine = this._engine;
    for (let ancestor = this.parentNode; !engine && ancestor; ancestor = ancestor.parentNode) {
      engine = ancestor._engine;
    }
    for (const plan of plans) {
      for (const removed of plan.removedChildren) removed.parentNode = null;
      const childNodes = plan.parent.childNodes;
      childNodes.length = plan.nextChildren.length;
      for (let index = 0; index < plan.nextChildren.length; index++) {
        childNodes[index] = plan.nextChildren[index];
      }
      plan.parent._elChildren = null;
      engine?.invalidate?.('layout');
    }
  }

  /**
   * Compare the structure represented by Aurora's current DOM node model.
   * Each subtree is preflighted before any names, data, or attribute strings
   * are compared; the shared walk budget counts nodes plus attributes.
   */
  isEqualNode(otherNode: DomNode | null): boolean {
    if (!otherNode) return false;
    if (otherNode === this) return true;

    interface NodeFrame {
      node: DomNode;
      childIndex: number;
      entered: boolean;
    }
    const nodeName = (node: DomNode): string => {
      switch (node.nodeType) {
        case ELEMENT_NODE: return (node as Element).nodeName;
        case TEXT_NODE: return '#text';
        case COMMENT_NODE: return '#comment';
        case DOCUMENT_NODE: return '#document';
        case DOCUMENT_TYPE_NODE: return (node as DocumentType).name;
        case DOCUMENT_FRAGMENT_NODE: return '#document-fragment';
        default: return '';
      }
    };
    const preflight = (root: DomNode): number => {
      let visitedNodes = 0;
      let workItems = 0;
      let stringBytes = 0;
      const chargeItem = (): void => {
        if (++workItems > MAX_DOM_TRAVERSAL_NODES) {
          throw new Error(`DOM isEqualNode exceeds the ${MAX_DOM_TRAVERSAL_NODES}-item work limit`);
        }
      };
      const measureString = (value: string): void => {
        const bytes = measureUtf8BytesAtMost(value, MAX_DOM_EQUALITY_STRING_BYTES - stringBytes);
        if (bytes === null) {
          throw new Error(`DOM isEqualNode exceeds the ${MAX_DOM_EQUALITY_STRING_BYTES}-byte UTF-8 string limit`);
        }
        stringBytes += bytes;
      };
      const stack: NodeFrame[] = [{ node: root, childIndex: 0, entered: false }];
      while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        if (!frame.entered) {
          frame.entered = true;
          visitedNodes++;
          chargeItem();
          const current = frame.node;
          switch (current.nodeType) {
            case ELEMENT_NODE: {
              const element = current as Element;
              measureString(nodeName(current));
              measureString(element.tagName);
              if (element.namespaceURI !== null) measureString(element.namespaceURI);
              for (const [name, value] of element._attrs) {
                chargeItem();
                measureString(name);
                measureString(value);
                const namespace = element._attributeNamespaces.get(name);
                if (namespace) measureString(namespace);
              }
              break;
            }
            case TEXT_NODE:
              measureString(nodeName(current));
              measureString((current as Text).data);
              break;
            case COMMENT_NODE:
              measureString(nodeName(current));
              measureString((current as Comment).data);
              break;
            case DOCUMENT_TYPE_NODE:
              measureString(nodeName(current));
              break;
            case DOCUMENT_NODE:
            case DOCUMENT_FRAGMENT_NODE:
              measureString(nodeName(current));
              break;
            default:
              break;
          }
        }
        if (frame.childIndex < frame.node.childNodes.length) {
          const child = frame.node.childNodes[frame.childIndex++];
          stack.push({ node: child, childIndex: 0, entered: false });
        } else {
          stack.pop();
        }
      }
      return visitedNodes;
    };

    // Check both full subtrees and all compared string data before doing any
    // structural equality work. A limit failure therefore cannot return a
    // misleading partial comparison result.
    const leftNodeCount = preflight(this);
    const rightNodeCount = preflight(otherNode);
    if (leftNodeCount !== rightNodeCount) return false;

    const equalAttributes = (left: Element, right: Element): boolean => {
      if (left._attrs.size !== right._attrs.size) return false;
      const localName = (qualifiedName: string): string => {
        const colon = qualifiedName.indexOf(':');
        return colon < 0 ? qualifiedName : qualifiedName.slice(colon + 1);
      };
      const rightAttributes = new Map<string | null, Map<string, Map<string, number>>>();
      for (const [qualifiedName, value] of right._attrs) {
        const namespace = right._attributeNamespaces.get(qualifiedName) ?? null;
        let byLocalName = rightAttributes.get(namespace);
        if (!byLocalName) {
          byLocalName = new Map();
          rightAttributes.set(namespace, byLocalName);
        }
        const name = localName(qualifiedName);
        let byValue = byLocalName.get(name);
        if (!byValue) {
          byValue = new Map();
          byLocalName.set(name, byValue);
        }
        byValue.set(value, (byValue.get(value) ?? 0) + 1);
      }
      for (const [qualifiedName, value] of left._attrs) {
        const namespace = left._attributeNamespaces.get(qualifiedName) ?? null;
        const byValue = rightAttributes.get(namespace)?.get(localName(qualifiedName));
        const count = byValue?.get(value) ?? 0;
        if (count === 0) return false;
        if (count === 1) byValue!.delete(value);
        else byValue!.set(value, count - 1);
      }
      return true;
    };
    const equalNodeFields = (left: DomNode, right: DomNode): boolean => {
      if (left.nodeType !== right.nodeType || nodeName(left) !== nodeName(right)) return false;
      switch (left.nodeType) {
        case ELEMENT_NODE: {
          const leftElement = left as Element;
          const rightElement = right as Element;
          return leftElement.tagName === rightElement.tagName &&
            leftElement.namespaceURI === rightElement.namespaceURI &&
            equalAttributes(leftElement, rightElement);
        }
        case TEXT_NODE:
          return (left as Text).data === (right as Text).data;
        case COMMENT_NODE:
          return (left as Comment).data === (right as Comment).data;
        case DOCUMENT_TYPE_NODE:
          return (left as DocumentType).name === (right as DocumentType).name;
        case DOCUMENT_NODE:
        case DOCUMENT_FRAGMENT_NODE:
          return true;
        default:
          // Aurora does not currently model the remaining WHATWG Node types.
          return false;
      }
    };

    const pairs: Array<[DomNode, DomNode]> = [[this, otherNode]];
    let comparedNodes = 0;
    while (pairs.length > 0) {
      const [left, right] = pairs.pop()!;
      if (++comparedNodes > MAX_DOM_TRAVERSAL_NODES) {
        throw new Error(`DOM isEqualNode exceeds the ${MAX_DOM_TRAVERSAL_NODES}-node comparison limit`);
      }
      if (left === right) continue;
      if (!equalNodeFields(left, right) || left.childNodes.length !== right.childNodes.length) return false;
      for (let index = left.childNodes.length - 1; index >= 0; index--) {
        pairs.push([left.childNodes[index], right.childNodes[index]]);
      }
    }
    return true;
  }

  isSameNode(otherNode: DomNode | null): boolean {
    return otherNode === this;
  }

  compareDocumentPosition(otherNode: DomNode | null): number {
    if (!otherNode || otherNode === this) return 0;
    const rootAndPath = (node: DomNode): { root: DomNode; path: DomNode[] } => {
      const path: DomNode[] = [];
      let root = node;
      for (let parent = node.parentNode; parent; parent = parent.parentNode) {
        path.unshift(root);
        root = parent;
      }
      path.unshift(root);
      return { root, path };
    };
    const left = rootAndPath(this), right = rootAndPath(otherNode);
    if (left.root !== right.root) return 1 | 4 | 32;
    let index = 0;
    while (index < left.path.length && index < right.path.length && left.path[index] === right.path[index]) index++;
    if (index === left.path.length) return 4 | 16;
    if (index === right.path.length) return 2 | 8;
    const parent = left.path[index - 1];
    return parent.childNodes.indexOf(right.path[index]) > parent.childNodes.indexOf(left.path[index]) ? 4 : 2;
  }

  lookupNamespaceURI(prefix: string | null): string | null {
    const wanted = prefix == null ? '' : String(prefix);
    for (let node: DomNode | null = this; node; node = node.parentNode) {
      if (!(node instanceof Element)) continue;
      const nodePrefix = node.nodeName.includes(':') ? node.nodeName.slice(0, node.nodeName.indexOf(':')) : null;
      if ((wanted === nodePrefix || wanted === '' && nodePrefix === null) && node.namespaceURI) return node.namespaceURI;
      const attribute = wanted ? `xmlns:${wanted}` : 'xmlns';
      const value = node.getAttribute(attribute);
      if (value !== null) return value || null;
    }
    if (wanted === 'xml') return 'http://www.w3.org/XML/1998/namespace';
    if (wanted === 'xmlns') return 'http://www.w3.org/2000/xmlns/';
    return null;
  }

  lookupPrefix(namespace: string | null): string | null {
    if (namespace == null) return null;
    for (let node: DomNode | null = this; node; node = node.parentNode) {
      if (!(node instanceof Element)) continue;
      const nodePrefix = node.nodeName.includes(':') ? node.nodeName.slice(0, node.nodeName.indexOf(':')) : null;
      if (nodePrefix && node.namespaceURI === namespace) return nodePrefix;
      for (const attribute of node.getAttributeNames()) {
        if (attribute.startsWith('xmlns:') && node.getAttribute(attribute) === namespace) return attribute.slice(6);
      }
    }
    if (namespace === 'http://www.w3.org/XML/1998/namespace') return 'xml';
    if (namespace === 'http://www.w3.org/2000/xmlns/') return 'xmlns';
    return null;
  }

  isDefaultNamespace(namespace: string | null): boolean {
    return this.lookupNamespaceURI(null) === namespace;
  }

  /** Clone a represented DOM subtree without mutating or observing either tree. */
  cloneNode(deep = false): DomNode {
    let workItems = 0;
    let stringBytes = 0;
    const chargeWorkItems = (count: number): void => {
      if (workItems + count > MAX_DOM_TRAVERSAL_NODES) {
        throw new Error(`DOM cloneNode exceeds the ${MAX_DOM_TRAVERSAL_NODES}-item work limit`);
      }
      workItems += count;
    };
    const measureString = (value: string): void => {
      const bytes = measureUtf8BytesAtMost(value, MAX_DOM_CLONE_STRING_BYTES - stringBytes);
      if (bytes === null) {
        throw new Error(`DOM cloneNode exceeds the ${MAX_DOM_CLONE_STRING_BYTES}-byte UTF-8 clone data limit`);
      }
      stringBytes += bytes;
    };
    const preflightNode = (node: DomNode): void => {
      chargeWorkItems(1);
      switch (node.nodeType) {
        case ELEMENT_NODE: {
          const element = node as Element;
          const styleLength = element.style && typeof element.style.length === 'number' ? element.style.length : 0;
          chargeWorkItems(element._attrs.size + element.classList.length + styleLength);
          measureString(element.tagName);
          if (element.namespaceURI !== null) measureString(element.namespaceURI);
          for (const [name, value] of element._attrs) {
            measureString(name);
            measureString(value);
            const namespace = element._attributeNamespaces.get(name);
            if (namespace !== null && namespace !== undefined) measureString(namespace);
          }
          for (const token of element.classList) measureString(token);
          if (element.style && typeof element.style.entries === 'function') {
            for (const [name, value] of element.style.entries() as Array<[string, string]>) {
              measureString(name);
              measureString(value);
            }
          }
          if (element._value !== null) measureString(element._value);
          break;
        }
        case TEXT_NODE:
          measureString((node as Text).data);
          break;
        case COMMENT_NODE:
          measureString((node as Comment).data);
          break;
        case DOCUMENT_TYPE_NODE:
          measureString((node as DocumentType).name);
          break;
        case DOCUMENT_NODE: {
          const document = node as Document;
          measureString(document._title);
          measureString(document.compatMode);
          measureString(document.readyState);
          break;
        }
        case DOCUMENT_FRAGMENT_NODE:
          break;
        default:
          throw new Error(`NotSupportedError: DOM cloneNode does not support node type ${node.nodeType}`);
      }
    };

    // Check the complete requested copy before allocating clones so quota
    // failures cannot leave partly copied subtrees or side effects. The work
    // count includes nodes, attributes, class tokens, and inline declarations.
    const preflight: Array<{ node: DomNode; childIndex: number; entered: boolean }> = [
      { node: this, childIndex: 0, entered: false },
    ];
    while (preflight.length > 0) {
      const frame = preflight[preflight.length - 1];
      if (!frame.entered) {
        frame.entered = true;
        preflightNode(frame.node);
      }
      if (deep && frame.childIndex < frame.node.childNodes.length) {
        const child = frame.node.childNodes[frame.childIndex++];
        preflight.push({ node: child, childIndex: 0, entered: false });
      } else {
        preflight.pop();
      }
    }

    const shallowClone = (source: DomNode): DomNode => {
      switch (source.nodeType) {
        case ELEMENT_NODE:
          return (source as Element).cloneShallowForNode();
        case TEXT_NODE: {
          const clone = new Text('');
          clone._setDataForClone((source as Text).data);
          return clone;
        }
        case COMMENT_NODE: {
          const clone = new Comment('');
          clone._setDataForClone((source as Comment).data);
          return clone;
        }
        case DOCUMENT_TYPE_NODE:
          return new DocumentType((source as DocumentType).name);
        case DOCUMENT_NODE: {
          const document = source as Document;
          const clone = new Document();
          clone._title = document._title;
          clone.compatMode = document.compatMode;
          clone.readyState = document.readyState;
          return clone;
        }
        case DOCUMENT_FRAGMENT_NODE:
          return new DocumentFragment(source.ownerDocument);
        default:
          throw new Error(`NotSupportedError: DOM cloneNode does not support node type ${source.nodeType}`);
      }
    };

    const clone = shallowClone(this);
    const clonedOwnerDocument = this instanceof Document ? clone as Document : this.ownerDocument;
    clone.ownerDocument = this instanceof Document ? clone as Document : clonedOwnerDocument;
    const sourceToClone = new Map<DomNode, DomNode>([[this, clone]]);
    if (deep) {
      const pending: Array<{ source: DomNode; clone: DomNode; childIndex: number }> = [
        { source: this, clone, childIndex: 0 },
      ];
      while (pending.length > 0) {
        const frame = pending[pending.length - 1];
        if (frame.childIndex >= frame.source.childNodes.length) {
          pending.pop();
          continue;
        }
        const sourceChild = frame.source.childNodes[frame.childIndex++];
        const childClone = shallowClone(sourceChild);
        childClone.parentNode = frame.clone;
        childClone.ownerDocument = childClone instanceof Document ? childClone : clonedOwnerDocument;
        frame.clone.childNodes.push(childClone);
        sourceToClone.set(sourceChild, childClone);
        pending.push({ source: sourceChild, clone: childClone, childIndex: 0 });
      }
    }
    for (const [source, childClone] of sourceToClone) {
      if (!(source instanceof Document) || !(childClone instanceof Document)) continue;
      childClone.documentElement = source.documentElement
        ? sourceToClone.get(source.documentElement) as Element | undefined ?? null
        : null;
      childClone.head = source.head ? sourceToClone.get(source.head) as Element | undefined ?? null : null;
      childClone.body = source.body ? sourceToClone.get(source.body) as Element | undefined ?? null : null;
    }
    return clone;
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
    if (this.nodeType === TEXT_NODE) out = (this as unknown as Text).data;
    return out;
  }
  textContentBounded(maxVisitedNodes: number, maxBytes: number): string {
    if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) {
      const value = String((this as any).data ?? '');
      if (measureUtf8BytesAtMost(value, maxBytes) === null) {
        throw new Error(`DOM textContent exceeds the ${maxBytes}-byte output limit`);
      }
      return value;
    }
    const parts: string[] = [];
    let totalBytes = 0;
    const stack: Array<{ node: DomNode; childIndex: number }> = [{ node: this, childIndex: 0 }];
    let visited = 0;
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame.childIndex >= frame.node.childNodes.length) {
        stack.pop();
        continue;
      }
      if (visited >= maxVisitedNodes) throw new Error(`DOM traversal exceeds the ${maxVisitedNodes}-node limit`);
      const node = frame.node.childNodes[frame.childIndex++];
      visited++;
      if (node.nodeType === TEXT_NODE) {
        const value = String((node as Text).data ?? '');
        const bytes = measureUtf8BytesAtMost(value, maxBytes - totalBytes);
        if (bytes === null) throw new Error(`DOM textContent exceeds the ${maxBytes}-byte output limit`);
        totalBytes += bytes;
        parts.push(value);
      }
      stack.push({ node, childIndex: 0 });
    }
    return parts.join('');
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

export class Text extends DomNode {
  private _data = '';
  get nodeName(): string { return '#text'; }
  constructor(data: string) {
    super(TEXT_NODE);
    this.data = data;
  }
  get data(): string { return this._data; }
  set data(value: string) {
    const next = String(value);
    const previous = this._data;
    this._data = next;
    if (previous !== next) {
      queueMutationRecord({ type: 'characterData', target: this, oldValue: previous });
      this._invalidateTextOnly(previous, next);
    }
  }
  get length(): number { return this.data.length; }
  /** @internal Apply normalize's preflighted edit without duplicate invalidation. */
  _setDataForNormalize(value: string): void { this._data = value; }
  /** @internal Initialize a clone without queuing mutation records. */
  _setDataForClone(value: string): void { this._data = value; }
  get textContent(): string { return this.data; }
  set textContent(v: string) {
    this.data = v;
  }
  get wholeText(): string {
    let first: DomNode = this;
    while (first.previousSibling?.nodeType === TEXT_NODE) first = first.previousSibling;
    let text = '';
    for (let current: DomNode | null = first; current?.nodeType === TEXT_NODE; current = current.nextSibling) {
      text += (current as Text).data;
    }
    return text;
  }
  appendData(value: string): void { this.data = this.data + String(value); }
  deleteData(offset: number, count: number): void { this.replaceData(offset, count, ''); }
  insertData(offset: number, value: string): void { this.replaceData(offset, 0, value); }
  replaceData(offset: number, count: number, value: string): void {
    const data = this.data;
    const start = Math.max(0, Math.min(data.length, Math.trunc(Number(offset) || 0)));
    const remove = Math.max(0, Math.trunc(Number(count) || 0));
    this.data = data.slice(0, start) + String(value) + data.slice(Math.min(data.length, start + remove));
  }
  substringData(offset: number, count: number): string {
    const start = Math.max(0, Math.min(this.data.length, Math.trunc(Number(offset) || 0)));
    const length = Math.max(0, Math.trunc(Number(count) || 0));
    return this.data.slice(start, start + length);
  }
  splitText(offset: number): Text {
    const numericOffset = Number(offset);
    const data = this.data;
    const index = Math.trunc(numericOffset);
    if (!Number.isFinite(numericOffset) || index < 0 || index > data.length) {
      throw new RangeError('IndexSizeError: Text.splitText offset is outside the character data');
    }
    const remainder = new Text(data.slice(index));
    remainder.ownerDocument = this.ownerDocument;
    remainder._engine = this._engine;
    this.data = data.slice(0, index);
    this.parentNode?.insertBefore(remainder, this.nextSibling);
    return remainder;
  }
}

export class Comment extends DomNode {
  private _data = '';
  get nodeName(): string { return '#comment'; }
  constructor(data: string) {
    super(COMMENT_NODE);
    this.data = data;
  }
  get data(): string { return this._data; }
  set data(value: string) {
    const next = String(value);
    const previous = this._data;
    this._data = next;
    if (previous !== next) queueMutationRecord({ type: 'characterData', target: this, oldValue: previous });
  }
  get length(): number { return this.data.length; }
  get textContent(): string { return this.data; }
  set textContent(value: string) { this.data = String(value); }
  appendData(value: string): void { this.data = this.data + String(value); }
  deleteData(offset: number, count: number): void { this.replaceData(offset, count, ''); }
  insertData(offset: number, value: string): void { this.replaceData(offset, 0, value); }
  replaceData(offset: number, count: number, value: string): void {
    const data = this.data;
    const start = Math.max(0, Math.min(data.length, Math.trunc(Number(offset) || 0)));
    const remove = Math.max(0, Math.trunc(Number(count) || 0));
    this.data = data.slice(0, start) + String(value) + data.slice(Math.min(data.length, start + remove));
  }
  substringData(offset: number, count: number): string {
    const start = Math.max(0, Math.min(this.data.length, Math.trunc(Number(offset) || 0)));
    const length = Math.max(0, Math.trunc(Number(count) || 0));
    return this.data.slice(start, start + length);
  }
  /** @internal Initialize a clone without queuing mutation records. */
  _setDataForClone(value: string): void { this._data = value; }
}

export class DocumentType extends DomNode {
  name: string;
  get nodeName(): string { return this.name; }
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
export interface ValidityStateSnapshot {
  valid: boolean;
  valueMissing: boolean;
  typeMismatch: boolean;
  patternMismatch: boolean;
  tooLong: boolean;
  tooShort: boolean;
  stepMismatch: boolean;
  rangeUnderflow: boolean;
  rangeOverflow: boolean;
  badInput: boolean;
  customError: boolean;
}

export class Element extends DomNode {
  namespace: 'html' | 'svg' | 'math' = 'html';
  private _namespaceURIOverride: string | null | undefined;
  private _qualifiedName: string | null = null;
  _attributeNamespaces = new Map<string, string | null>();
  tagName: string;
  _attrs: Map<string, string>;
  _settingStyleAttribute = false;
  /** Dynamic HTML scripts default to async until explicitly disabled. */
  _scriptAsync = false;
  classList: ClassList;
  style: any; // InlineStyleDeclaration (css/styledecl.ts) — evita import circular
  // Estado del motor
  _computedStyle: any = undefined;
  _boxes: any = undefined;
  _cascadeDirty?: boolean;
  _state: { hover: boolean; active: boolean; focus: boolean; checked: boolean | undefined; disabled: boolean | undefined; modal?: boolean; modalOrder?: number; returnValue?: string } = {
    hover: false, active: false, focus: false, checked: undefined, disabled: undefined,
  };
  _value: string | null = null;
  private _valueWasChangedByUser = false;
  private _customValidityMessage = '';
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

  get localName(): string { return this.tagName; }
  get prefix(): string | null {
    const colon = this._qualifiedName?.indexOf(':') ?? -1;
    return colon > 0 ? this._qualifiedName!.slice(0, colon) : null;
  }
  get async(): boolean { return this.namespaceURI === 'http://www.w3.org/1999/xhtml' && this.tagName === 'script' && (this._scriptAsync || this.hasAttribute('async')); }
  set async(value: boolean) {
    this._scriptAsync = !!value;
    if (this.namespaceURI !== 'http://www.w3.org/1999/xhtml' || this.tagName !== 'script') return;
    if (this._scriptAsync) {
      if (!this.hasAttribute('async')) this.setAttribute('async', '');
    } else if (this.hasAttribute('async')) {
      this.removeAttribute('async');
    }
  }
  get nodeName(): string {
    if (this.namespaceURI === 'http://www.w3.org/1999/xhtml') return this.tagName.toUpperCase();
    return this._qualifiedName ?? this.tagName;
  }
  get namespaceURI(): string | null {
    if (this._namespaceURIOverride !== undefined) return this._namespaceURIOverride;
    if (this.namespace === 'svg') return 'http://www.w3.org/2000/svg';
    if (this.namespace === 'math') return 'http://www.w3.org/1998/Math/MathML';
    return 'http://www.w3.org/1999/xhtml';
  }
  _setNamespaceURI(value: string | null): void { this._namespaceURIOverride = value; }
  _setQualifiedName(value: string): void { this._qualifiedName = value; }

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
    const namespace = ns || null;
    const norm = this.namespaceURI === 'http://www.w3.org/1999/xhtml' ? name.toLowerCase() : name;
    const localName = (qualifiedName: string) => {
      const colon = qualifiedName.indexOf(':');
      return colon < 0 ? qualifiedName : qualifiedName.slice(colon + 1);
    };
    const requestedLocalName = localName(norm);
    const matchesLocalName = (candidate: string) => this.namespaceURI === 'http://www.w3.org/1999/xhtml'
      ? candidate.toLowerCase() === requestedLocalName.toLowerCase()
      : candidate === requestedLocalName;
    let existingName: string | undefined;
    for (const qualifiedName of this._attrs.keys()) {
      const attributeNamespace = this._attributeNamespaces.get(qualifiedName) ?? null;
      if (attributeNamespace === namespace && matchesLocalName(localName(qualifiedName))) {
        existingName = qualifiedName;
        break;
      }
    }
    const oldValue = existingName === undefined ? null : this._attrs.get(existingName) ?? null;
    if (existingName !== undefined && existingName !== norm) {
      this._attrs.delete(existingName);
      this._attributeNamespaces.delete(existingName);
    }
    if ((!namespace || namespace === 'http://www.w3.org/1999/xhtml') && norm.toLowerCase() === 'style' && this.style) {
      this._settingStyleAttribute = true;
      try { (this.style as any).cssText = String(value); } catch { /* decl inválida */ }
      this._settingStyleAttribute = false;
    }
    this._attrs.set(norm, String(value));
    this._attributeNamespaces.set(norm, namespace);
    this._onAttrsChanged(norm, { oldValue }, namespace);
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
  innerHTMLBounded(maxVisitedNodes: number, maxBytes: number): string {
    const serialize = domHooks.serializeElementChildrenBounded;
    if (!serialize) throw new Error('Bounded HTML serialization is unavailable');
    return serialize(this, maxVisitedNodes, maxBytes);
  }
  get outerHTML(): string {
    return domHooks.serializeElement?.(this) ?? '';
  }
  outerHTMLBounded(maxVisitedNodes: number, maxBytes: number): string {
    const serialize = domHooks.serializeElementBounded;
    if (!serialize) throw new Error('Bounded HTML serialization is unavailable');
    return serialize(this, maxVisitedNodes, maxBytes);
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
  get value(): string {
    if (this.tagName === 'input' && (this.type === 'checkbox' || this.type === 'radio')) return this._value ?? this.getAttribute('value') ?? 'on';
    if (this.tagName === 'select') {
      if (this._value !== null) return this._value;
      const selected = this.querySelectorAll('option').find((option) => (option as any).selected && !option.disabled);
      return selected?.value ?? '';
    }
    if (this.tagName === 'textarea') return this._value ?? this.defaultValue;
    return this._value ?? this.getAttribute('value') ?? '';
  }
  set value(v: string) {
    this._value = String(v);
    this._valueWasChangedByUser = false;
    // el value no participa en la cascada (solo en el layout del control)
    if (this._engine) { if (this._engine.invalidateGuard > 0) return; this._engine.invalidateScopedDom(); }
  }
  /** @internal Record a value edit produced by the host input controller. */
  _setValueFromUserInput(value: string): void {
    this._value = String(value);
    this._valueWasChangedByUser = true;
    if (this._engine) { if (this._engine.invalidateGuard > 0) return; this._engine.invalidateScopedDom(); }
  }
  get checked(): boolean {
    if (this._state.checked !== undefined) return this._state.checked;
    return this.hasAttribute('checked');
  }
  set checked(v: boolean) {
    this._state.checked = !!v;
    if (v && this.tagName === 'input' && this.type.toLowerCase() === 'radio') this.uncheckRadioGroup();
    // pseudo-clases de estado pueden afectar hermanos (`:checked + label`)
    this._onAttrsChanged();
  }
  private uncheckRadioGroup(): void {
    const name = this.getAttribute('name') ?? '';
    if (!name) return;
    const form = this.form;
    const root = this.getRootNode();
    const candidates: Iterable<DomNode> = form
      ? getAssociatedFormControls(form, MAX_DOM_TRAVERSAL_NODES)
      : root.descendants();
    let visited = 0;
    for (const candidateNode of candidates) {
      if (++visited > MAX_DOM_TRAVERSAL_NODES) {
        throw new RangeError(`Radio group traversal exceeded ${MAX_DOM_TRAVERSAL_NODES}-node limit`);
      }
      if (!(candidateNode instanceof Element) || candidateNode === this
        || candidateNode.tagName !== 'input' || candidateNode.type.toLowerCase() !== 'radio'
        || candidateNode.getAttribute('name') !== name || candidateNode.form !== form || !candidateNode.checked) continue;
      candidateNode._state.checked = false;
      candidateNode._onAttrsChanged();
    }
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
  get minLength(): number {
    const attribute = this.getAttribute('minlength');
    if (attribute === null || !/^\s*\+?\d/.test(attribute)) return -1;
    const parsed = parseInt(attribute, 10);
    return parsed >= 0 && parsed <= 0x7fffffff ? parsed : -1;
  }

  get defaultValue(): string {
    if (this.tagName === 'input') return this.getAttribute('value') ?? '';
    if (this.tagName === 'textarea') return this.textContent;
    return '';
  }
  set defaultValue(value: string) {
    const next = String(value);
    if (this.tagName === 'input') this.setAttribute('value', next);
    else if (this.tagName === 'textarea') this.textContent = next;
  }
  get defaultChecked(): boolean { return this.tagName === 'input' && this.hasAttribute('checked'); }
  set defaultChecked(value: boolean) {
    if (this.tagName !== 'input') return;
    if (value) {
      this.setAttribute('checked', '');
      if (this._state.checked === undefined && this.type.toLowerCase() === 'radio') this.uncheckRadioGroup();
    } else this.removeAttribute('checked');
  }

  get willValidate(): boolean {
    if (!['input', 'select', 'textarea', 'button'].includes(this.tagName) || this.disabled) return false;
    if ((this.tagName === 'input' || this.tagName === 'textarea') && this.readOnly) return false;
    if (this.tagName === 'input' && ['hidden', 'button', 'reset', 'image'].includes(this.type.toLowerCase())) return false;
    return true;
  }
  get validationMessage(): string { return this.willValidate ? this._customValidityMessage : ''; }
  setCustomValidity(message: string): void {
    const next = String(message);
    if (next === this._customValidityMessage) return;
    this._customValidityMessage = next;
    this._onAttrsChanged();
  }
  get validity(): ValidityStateSnapshot {
    const flags = {
      valueMissing: false, typeMismatch: false, patternMismatch: false,
      tooLong: false, tooShort: false, stepMismatch: false,
      rangeUnderflow: false, rangeOverflow: false, badInput: false,
      customError: this._customValidityMessage !== '',
    };
    if (!this.willValidate) return { valid: !flags.customError, ...flags };
    const type = (this.tagName === 'textarea' ? 'text' : this.type).toLowerCase();
    const value = this.value ?? '';
    if (this.required && value.trim() === '') flags.valueMissing = true;
    if (value !== '') {
      if (this.hasAttribute('pattern')) {
        const pattern = this.getAttribute('pattern') ?? '';
        try { if (!new RegExp('^(?:' + pattern + ')$').test(value)) flags.patternMismatch = true; }
        catch { /* Invalid pattern attributes do not make the control invalid. */ }
      }
      if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) flags.typeMismatch = true;
      if (type === 'url' && !/^https?:\/\/\S+\.\S+/.test(value)) flags.typeMismatch = true;
      const supportsLength = this.tagName === 'textarea'
        || (this.tagName === 'input' && ['text', 'search', 'url', 'tel', 'email', 'password'].includes(type));
      if (supportsLength && this._valueWasChangedByUser) {
        if (this.minLength >= 0 && value.length < this.minLength) flags.tooShort = true;
        if (this.maxLength >= 0 && value.length > this.maxLength) flags.tooLong = true;
      }
      if (type === 'number') {
        const parse = (candidate: string | null): number | null =>
          candidate !== null && /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(candidate)
            && Number.isFinite(Number(candidate)) ? Number(candidate) : null;
        const number = parse(value);
        if (number === null) flags.badInput = true;
        const min = parse(this.getAttribute('min'));
        const max = parse(this.getAttribute('max'));
        if (number !== null && min !== null && number < min) flags.rangeUnderflow = true;
        if (number !== null && max !== null && number > max) flags.rangeOverflow = true;
        if (number !== null && this.getAttribute('step') !== 'any') {
          const parsedStep = parse(this.getAttribute('step'));
          const step = parsedStep !== null && parsedStep > 0 ? parsedStep : 1;
          const base = min ?? parse(this.getAttribute('value')) ?? 0;
          const quotient = (number - base) / step;
          if (Number.isFinite(quotient)) {
            const nearest = Math.round(quotient);
            const tolerance = Number.EPSILON * 8 * Math.max(1, Math.abs(quotient));
            if (Math.abs(quotient - nearest) > tolerance) flags.stepMismatch = true;
          }
        }
      }
    }
    return { valid: !Object.values(flags).some(Boolean), ...flags };
  }
  checkValidity(): boolean { return !this.willValidate || this.validity.valid; }

  show(): void {
    if (this.tagName !== 'dialog' || this.hasAttribute('open')) return;
    this.setAttribute('open', '');
  }

  get form(): Element | null {
    if (this.tagName === 'option') {
      let select = this.parentElement;
      while (select && select.tagName !== 'select') select = select.parentElement;
      return select?.form ?? null;
    }
    if (!FORM_ASSOCIATED_CONTROL_TAGS.has(this.tagName)) return null;
    const explicitFormId = this.getAttribute('form');
    if (explicitFormId !== null) {
      if (!explicitFormId) return null;
      const root = this.getRootNode();
      if (root.nodeType === ELEMENT_NODE && (root as Element).tagName === 'form'
        && (root as Element).id === explicitFormId) return root as Element;
      const stack: Array<{ node: DomNode; childIndex: number }> = [{ node: root, childIndex: 0 }];
      let visited = 0;
      while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        if (frame.childIndex >= frame.node.childNodes.length) {
          stack.pop();
          continue;
        }
        if (visited >= MAX_DOM_TRAVERSAL_NODES) {
          throw new Error(`Form owner search exceeds the ${MAX_DOM_TRAVERSAL_NODES}-node limit`);
        }
        const node = frame.node.childNodes[frame.childIndex++];
        visited++;
        if (node.nodeType === ELEMENT_NODE) {
          const candidate = node as Element;
          if (candidate.tagName === 'form' && candidate.id === explicitFormId) return candidate;
        }
        stack.push({ node, childIndex: 0 });
      }
      return null;
    }
    let p = this.parentElement;
    while (p && p.tagName !== 'form') p = p.parentElement;
    return p;
  }

  getFormElements(
    maxResults = MAX_DOM_TRAVERSAL_NODES,
    maxVisitedNodes = MAX_DOM_TRAVERSAL_NODES,
  ): Element[] {
    if (this.tagName !== 'form') return [];
    const results: Element[] = [];
    for (const control of getAssociatedFormControls(this, maxVisitedNodes)) {
      if (control.tagName === 'option') continue;
      if (results.length >= maxResults) {
        throw new Error(`DOM result exceeds the ${maxResults}-item sequence limit`);
      }
      results.push(control);
    }
    return results;
  }

  /** reset() — restaura los campos del formulario a sus valores iniciales.
   * Se guardan los valores de atributo (o vacío) como estado inicial. */
  reset(): void {
    if (this.tagName === 'form') {
      const event = new EngineEvent('reset', { bubbles: true, cancelable: true });
      if (!dispatchEvent(this, event)) return;
    }
    const fields = this.tagName === 'form'
      ? getAssociatedFormControls(this, MAX_DOM_TRAVERSAL_NODES)
        .filter((field) => ['button', 'input', 'select', 'textarea'].includes(field.tagName))
      : [this];
    const defaultCheckedRadios = new Map<string, Element>();
    for (const field of fields) {
      field._value = null;
      field._valueWasChangedByUser = false;
      field._state.checked = undefined;
      if (field.tagName === 'input' && field.type.toLowerCase() === 'checkbox') {
        (field as any).indeterminate = false;
      }
      field._onAttrsChanged?.();
      if (field.tagName === 'select') {
        const options = field.querySelectorAll('option', MAX_DOM_TRAVERSAL_NODES);
        let selected = options.filter((option) => (option as any).defaultSelected ?? option.hasAttribute('selected'));
        if (selected.length === 0 && !field.hasAttribute('multiple') && options.length > 0) selected = [options[0]];
        for (const option of options) (option as any).selected = selected.includes(option);
      }
      if (this.tagName === 'form' && field.tagName === 'input'
        && field.type.toLowerCase() === 'radio' && field.checked) {
        const name = field.getAttribute('name') ?? '';
        if (name) {
          const previouslyChecked = defaultCheckedRadios.get(name);
          if (previouslyChecked) {
            previouslyChecked._state.checked = false;
            previouslyChecked._onAttrsChanged();
          }
          defaultCheckedRadios.set(name, field);
        }
      }
    }
    const engine = this._engine ?? this.ownerDocument?._engine;
    engine?.invalidate('layout');
    engine?.requestPaint();
  }

  // --- Selección y coincidencia (delegado al matcher CSS) ---
  matches(selector: string, budget?: SelectorMatchBudget): boolean {
    return matchesSelector(this, selector, undefined, this, undefined, budget);
  }
  closest(selector: string, budget?: SelectorMatchBudget): Element | null {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let el: Element | null = this;
    while (el) {
      chargeSelectorMatchBudget(budget);
      if (matchesSelector(el, selector, undefined, this, undefined, budget)) return el;
      el = el.parentElement;
    }
    return null;
  }
  querySelector(selector: string, maxVisitedNodes?: number, _limitLabel?: number, budget?: SelectorMatchBudget): Element | null {
    chargeSelectorMatchBudget(budget, selector.length);
    const ast = parseSelectorList(selector);
    if (!ast) return null;
    const root = this as DomNode;
    return collectBoundedElements(root, undefined, maxVisitedNodes,
      element => matchesSelector(element, selector, ast, root as Element, undefined, budget),
      budget, true, _limitLabel ?? maxVisitedNodes)[0] ?? null;
  }
  querySelectorAll(
    selector: string,
    maxResults?: number,
    maxVisitedNodes?: number,
    _limitLabel?: number,
    budget?: SelectorMatchBudget,
  ): Element[] {
    chargeSelectorMatchBudget(budget, selector.length);
    const ast = parseSelectorList(selector);
    if (!ast) return [];
    const root = this as DomNode;
    return collectBoundedElements(root, maxResults, maxVisitedNodes,
      element => matchesSelector(element, selector, ast, root as Element, undefined, budget),
      budget, false, _limitLabel ?? maxVisitedNodes);
  }

  /** Returns a live-compatible, bounded descendant collection for Element. */
  getElementsByTagName(
    tag: string,
    maxResults = MAX_DOM_TRAVERSAL_NODES,
    maxVisitedNodes = MAX_DOM_TRAVERSAL_NODES,
  ): Element[] {
    const lower = tag.toLowerCase();
    return collectBoundedElements(this, maxResults, maxVisitedNodes,
      element => lower === '*' || element.tagName === lower);
  }

  getElementsByClassName(
    cls: string,
    maxResults = MAX_DOM_TRAVERSAL_NODES,
    maxVisitedNodes = MAX_DOM_TRAVERSAL_NODES,
  ): Element[] {
    const tokens = cls.split(/\s+/).filter(Boolean);
    return collectBoundedElements(this, maxResults, maxVisitedNodes,
      element => tokens.every(token => element.classList.contains(token)));
  }

  /** @internal Create the shallow element state used by the bounded Node clone. */
  cloneShallowForNode(): Element {
    const clone = new Element(this.tagName, this.namespace);
    clone._namespaceURIOverride = this._namespaceURIOverride;
    clone._qualifiedName = this._qualifiedName;
    clone._attrs = new Map(this._attrs);
    clone._attributeNamespaces = new Map(this._attributeNamespaces);
    (clone.classList as any)._set = new Set((this.classList as any)._set);
    if (this.style) clone.style = this.style.cloneFor(clone);
    clone._value = this._value;
    clone._state.checked = this._state.checked;
    clone._state.disabled = this._state.disabled;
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
    const parent = this.parentNode;
    if (!parent) return;
    const reference = this.nextSibling;
    for (const n of nodes) parent.insertBefore(typeof n === 'string' ? new Text(n) : n, reference);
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
function collectBoundedElements(
  root: DomNode,
  maxResults: number | undefined,
  maxVisitedNodes: number | undefined,
  matches: (element: Element) => boolean,
  budget?: SelectorMatchBudget,
  stopAtFirst = false,
  limitLabel = maxVisitedNodes,
): Element[] {
  const results: Element[] = [];
  const stack: Array<{ node: DomNode; childIndex: number }> = [{ node: root, childIndex: 0 }];
  let visited = 0;
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.childIndex >= frame.node.childNodes.length) {
      stack.pop();
      continue;
    }
    if (maxVisitedNodes !== undefined && visited >= maxVisitedNodes) {
      throw new Error(`DOM traversal exceeds the ${limitLabel ?? maxVisitedNodes}-node limit`);
    }
    const node = frame.node.childNodes[frame.childIndex++];
    visited++;
    chargeSelectorMatchBudget(budget);
    if (node.nodeType === ELEMENT_NODE) {
      const element = node as Element;
      if (matches(element)) {
        if (maxResults !== undefined && results.length >= maxResults) {
          throw new Error(`DOM result exceeds the ${maxResults}-item sequence limit`);
        }
        results.push(element);
        if (stopAtFirst) return results;
      }
    }
    stack.push({ node, childIndex: 0 });
  }
  return results;
}

export class Document extends DomNode {
  get nodeName(): string { return '#document'; }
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
    if (ns === 'html' && lower === 'script') el._scriptAsync = true;
    el.ownerDocument = this;
    return el;
  }
  createElementNS(ns: string | null, qualifiedName: string): Element {
    const localName = qualifiedName.includes(':') ? qualifiedName.slice(qualifiedName.indexOf(':') + 1) : qualifiedName;
    const namespace = ns === 'http://www.w3.org/2000/svg' ? 'svg'
      : ns === 'http://www.w3.org/1998/Math/MathML' ? 'math'
        : ns === 'http://www.w3.org/1999/xhtml' ? 'html' : 'html';
    const el = elementWithStyle(namespace === 'html' && ns && ns !== 'http://www.w3.org/1999/xhtml' ? localName :
      namespace === 'html' ? localName.toLowerCase() : localName, namespace);
    el._setNamespaceURI(ns);
    el._setQualifiedName(qualifiedName);
    el.ownerDocument = this;
    return el;
  }
  createTextNode(data: string): Text {
    const text = new Text(data);
    text.ownerDocument = this;
    return text;
  }
  createComment(data: string): Comment {
    const comment = new Comment(data);
    comment.ownerDocument = this;
    return comment;
  }
  createDocumentFragment(): DocumentFragment { return new DocumentFragment(this); }
  createEvent(): any { return {}; }

  getElementById(id: string, maxVisitedNodes = MAX_DOM_TRAVERSAL_NODES): Element | null {
    const stack: Array<{ node: DomNode; childIndex: number }> = [{ node: this, childIndex: 0 }];
    let visited = 0;
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame.childIndex >= frame.node.childNodes.length) {
        stack.pop();
        continue;
      }
      if (visited >= maxVisitedNodes) throw new Error(`DOM traversal exceeds the ${maxVisitedNodes}-node limit`);
      const node = frame.node.childNodes[frame.childIndex++];
      visited++;
      if (node.nodeType === ELEMENT_NODE && (node as Element).getAttribute('id') === id) return node as Element;
      stack.push({ node, childIndex: 0 });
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
  getElementsByTagName(
    tag: string,
    maxResults = MAX_DOM_TRAVERSAL_NODES,
    maxVisitedNodes = MAX_DOM_TRAVERSAL_NODES,
  ): Element[] {
    const lower = tag.toLowerCase();
    return collectBoundedElements(this, maxResults, maxVisitedNodes,
      element => lower === '*' || element.tagName === lower);
  }
  getElementsByName(
    name: string,
    maxResults = MAX_DOM_TRAVERSAL_NODES,
    maxVisitedNodes = MAX_DOM_TRAVERSAL_NODES,
  ): Element[] {
    return collectBoundedElements(this, maxResults, maxVisitedNodes,
      element => element.getAttribute('name') === name);
  }
  getElementsByClassName(
    cls: string,
    maxResults = MAX_DOM_TRAVERSAL_NODES,
    maxVisitedNodes = MAX_DOM_TRAVERSAL_NODES,
  ): Element[] {
    const tokens = cls.split(/\s+/).filter(Boolean);
    return collectBoundedElements(this, maxResults, maxVisitedNodes,
      element => tokens.every(token => element.classList.contains(token)));
  }
  querySelector(
    selector: string,
    maxVisitedNodes?: number,
    budget?: SelectorMatchBudget,
  ): Element | null {
    chargeSelectorMatchBudget(budget, selector.length);
    const root = this.documentElement;
    if (!root) return null;
    if (maxVisitedNodes !== undefined && maxVisitedNodes <= 0) {
      throw new Error(`DOM traversal exceeds the ${maxVisitedNodes}-node limit`);
    }
    const ast = parseSelectorList(selector);
    if (!ast) return null;
    chargeSelectorMatchBudget(budget);
    if (matchesSelector(root, selector, ast, root, undefined)) return root;
    const remainingNodes = maxVisitedNodes === undefined ? undefined : maxVisitedNodes - 1;
    return root.querySelector(selector, remainingNodes, maxVisitedNodes, budget);
  }
  querySelectorAll(
    selector: string,
    maxResults?: number,
    maxVisitedNodes?: number,
    budget?: SelectorMatchBudget,
  ): Element[] {
    chargeSelectorMatchBudget(budget, selector.length);
    const root = this.documentElement;
    if (!root) return [];
    if (maxVisitedNodes !== undefined && maxVisitedNodes <= 0) {
      throw new Error(`DOM traversal exceeds the ${maxVisitedNodes}-node limit`);
    }
    const ast = parseSelectorList(selector);
    if (!ast) return [];
    const results: Element[] = [];
    chargeSelectorMatchBudget(budget);
    if (matchesSelector(root, selector, ast, root, undefined)) {
      if (maxResults !== undefined && results.length >= maxResults) {
        throw new Error(`DOM result exceeds the ${maxResults}-item sequence limit`);
      }
      results.push(root);
    }
    const remainingResults = maxResults === undefined ? undefined : maxResults - results.length;
    const remainingNodes = maxVisitedNodes === undefined ? undefined : maxVisitedNodes - 1;
    return results.concat(root.querySelectorAll(selector, remainingResults, remainingNodes, maxVisitedNodes, budget));
  }

  get scripts(): Element[] { return this.getElementsByTagName('script'); }
  get doctype(): DocumentType | null {
    return (this.childNodes.find(node => node.nodeType === DOCUMENT_TYPE_NODE) as DocumentType | undefined) ?? null;
  }
  get styleSheets(): any[] { return this._engine?.styleSheets ?? []; }
  get activeElement(): Element | null { return this._engine?.focusedElement ?? this.body; }
  get scrollingElement(): Element | null {
    if (this.compatMode === 'CSS1Compat') return this.documentElement;
    const body = this.body;
    if (!body || !(body as Element & { _primaryBox?: unknown })._primaryBox) return body;
    const style = body._computedStyle;
    const parentStyle = body.parentElement?._computedStyle;
    const parentAllowsScroll = parentStyle && (parentStyle.overflowX !== 'visible' || parentStyle.overflowY !== 'visible');
    const allowsScroll = style && [style.overflowX, style.overflowY].some(value => value !== 'visible' && value !== 'clip');
    return parentAllowsScroll && allowsScroll ? null : body;
  }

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
export function prepareElementChildNodes(target: Element, values: readonly unknown[]): DomNode[] {
  const targetAncestors = new Set<DomNode>();
  for (let current: DomNode | null = target; current; current = current.parentNode) {
    if (targetAncestors.has(current)) {
      throw new Error('HierarchyRequestError: cyclic parent chain');
    }
    targetAncestors.add(current);
  }

  const prepared: DomNode[] = [];
  let workItems = 0;
  for (const value of values) {
    const node = typeof value === 'string' ? new Text(value) : value;
    if (!(node instanceof DomNode)) {
      throw new Error('expected Node userdata or string');
    }

    // A fragment contributes its children, not the fragment node itself.
    // Validate every candidate and subtree before the caller mutates the DOM.
    const roots = node instanceof DocumentFragment ? node.childNodes : [node];
    const pending = roots.slice();
    const visited = new Set<DomNode>();
    while (pending.length) {
      const current = pending.pop()!;
      if (visited.has(current)) throw new Error('HierarchyRequestError: cyclic child tree');
      visited.add(current);
      if (targetAncestors.has(current)) {
        throw new Error('HierarchyRequestError: a node cannot contain one of its ancestors');
      }
      if (!(current instanceof Element || current instanceof Text || current instanceof Comment)) {
        throw new Error('HierarchyRequestError: only Element, Text, Comment, and DocumentFragment children are supported');
      }
      if (++workItems > MAX_DOM_TRAVERSAL_NODES) {
        throw new Error(`DOM child insertion exceeds the ${MAX_DOM_TRAVERSAL_NODES}-node preflight limit`);
      }
      for (const child of current.childNodes) pending.push(child);
    }
    prepared.push(node);
  }
  return prepared;
}

export function getAssociatedFormControls(
  form: Element,
  maxVisitedNodes = MAX_DOM_TRAVERSAL_NODES,
): Element[] {
  if (form.tagName !== 'form') return [];
  const root = form.getRootNode();
  const firstFormById = new Map<string, Element>();
  const rootForm = root.nodeType === ELEMENT_NODE && (root as Element).tagName === 'form'
    ? root as Element
    : null;
  if (rootForm?.id) firstFormById.set(rootForm.id, rootForm);

  const candidates: Array<{ control: Element; ancestorForm: Element | null; explicitFormId: string | null }> = [];
  const stack: Array<{ node: DomNode; ancestorForm: Element | null; childIndex: number }> = [
    { node: root, ancestorForm: rootForm, childIndex: 0 },
  ];
  let visited = 0;
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.childIndex >= frame.node.childNodes.length) {
      stack.pop();
      continue;
    }
    if (visited >= maxVisitedNodes) {
      throw new Error(`DOM traversal exceeds the ${maxVisitedNodes}-node limit`);
    }
    visited++;
    const node = frame.node.childNodes[frame.childIndex++]!;
    let descendantForm = frame.ancestorForm;
    if (node.nodeType === ELEMENT_NODE) {
      const element = node as Element;
      if (element.tagName === 'form') {
        if (element.id && !firstFormById.has(element.id)) firstFormById.set(element.id, element);
        descendantForm = element;
      }
      if (FORM_ASSOCIATED_CONTROL_TAGS.has(element.tagName)) {
        candidates.push({
          control: element,
          ancestorForm: frame.ancestorForm,
          explicitFormId: element.getAttribute('form'),
        });
      }
    }
    stack.push({ node, ancestorForm: descendantForm, childIndex: 0 });
  }

  return candidates
    .filter(({ control, ancestorForm, explicitFormId }) => explicitFormId === null
      ? ancestorForm === form
      : explicitFormId !== '' && explicitFormId === form.id && firstFormById.get(explicitFormId) === form)
    .map(({ control }) => control);
}

export function elementWithStyle(tag: string, namespace: 'html' | 'svg' | 'math' = 'html'): Element {
  const el = new Element(tag, namespace);
  el.style = new InlineStyleDeclaration(el);
  return el;
}
