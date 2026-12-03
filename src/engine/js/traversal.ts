/** TreeWalker and NodeIterator DOM traversal APIs for the guest QuickJS realm. */
export const NODE_TRAVERSAL_API_SOURCE = String.raw`(() => {
  const doc = globalThis.document;
  const ACCEPT = 1, REJECT = 2, SKIP = 3;
  const SHOW_ALL = 0xFFFFFFFF;
  const NodeFilter = Object.freeze({
    FILTER_ACCEPT: ACCEPT,
    FILTER_REJECT: REJECT,
    FILTER_SKIP: SKIP,
    SHOW_ALL,
    SHOW_ELEMENT: 0x1,
    SHOW_ATTRIBUTE: 0x2,
    SHOW_TEXT: 0x4,
    SHOW_CDATA_SECTION: 0x8,
    SHOW_ENTITY_REFERENCE: 0x10,
    SHOW_ENTITY: 0x20,
    SHOW_PROCESSING_INSTRUCTION: 0x40,
    SHOW_COMMENT: 0x80,
    SHOW_DOCUMENT: 0x100,
    SHOW_DOCUMENT_TYPE: 0x200,
    SHOW_DOCUMENT_FRAGMENT: 0x400,
    SHOW_NOTATION: 0x800
  });
  globalThis.NodeFilter = NodeFilter;

  const children = node => {
    const list = node?.childNodes;
    if (!list) return [];
    const result = [];
    for (let i = 0; i < list.length; i++) result.push(list[i]);
    return result;
  };
  const decisionFor = (node, mask, filter) => {
    const type = Number(node?.nodeType) || 0;
    if (type < 1 || type > 32 || ((mask >>> (type - 1)) & 1) === 0) return SKIP;
    if (!filter) return ACCEPT;
    const result = typeof filter === 'function'
      ? filter.call(filter, node)
      : filter.acceptNode(node);
    const value = Number(result);
    return value === ACCEPT || value === REJECT || value === SKIP ? value : REJECT;
  };
  const nextAfter = (node, root, skipChildren = false) => {
    if (!skipChildren) {
      const child = node?.firstChild;
      if (child) return child;
    }
    while (node && node !== root) {
      if (node.nextSibling) return node.nextSibling;
      node = node.parentNode;
    }
    return null;
  };
  const previousInTree = (node, root) => {
    if (!node || node === root) return null;
    if (node.previousSibling) {
      node = node.previousSibling;
      while (node.lastChild) node = node.lastChild;
      return node;
    }
    return node.parentNode === root ? null : node.parentNode;
  };
  const previousVisible = (node, root, mask, filter) => {
    if (!node || node === root) return null;
    let sibling = node.previousSibling;
    while (sibling) {
      const found = lastVisible(sibling, mask, filter);
      if (found) return found;
      sibling = sibling.previousSibling;
    }
    let parent = node.parentNode;
    while (parent && parent !== root) {
      if (decisionFor(parent, mask, filter) === ACCEPT) return parent;
      parent = parent.parentNode;
    }
    return null;
  };
  const firstVisible = (node, mask, filter) => {
    const result = decisionFor(node, mask, filter);
    if (result === ACCEPT) return node;
    if (result === REJECT) return null;
    for (const child of children(node)) {
      const found = firstVisible(child, mask, filter);
      if (found) return found;
    }
    return null;
  };
  const lastVisible = (node, mask, filter) => {
    const result = decisionFor(node, mask, filter);
    if (result === REJECT) return null;
    if (result !== REJECT) {
      const list = children(node);
      for (let i = list.length - 1; i >= 0; i--) {
        const found = lastVisible(list[i], mask, filter);
        if (found) return found;
      }
    }
    return result === ACCEPT ? node : null;
  };
  const toUnsignedLong = value => Number(value) >>> 0;
  const validateRoot = root => {
    if (!root || typeof root.nodeType !== 'number') throw new TypeError('The root must be a Node');
  };

  class TreeWalker {
    constructor(root, whatToShow = SHOW_ALL, filter = null) {
      validateRoot(root);
      this.root = root;
      this.whatToShow = toUnsignedLong(whatToShow);
      this.filter = filter ?? null;
      this.currentNode = root;
    }
    parentNode() {
      let node = this.currentNode?.parentNode;
      while (node) {
        if (node === this.root) return null;
        if (decisionFor(node, this.whatToShow, this.filter) === ACCEPT) {
          this.currentNode = node; return node;
        }
        node = node.parentNode;
      }
      return null;
    }
    firstChild() { return this._child(false); }
    lastChild() { return this._child(true); }
    _child(reverse) {
      const list = children(this.currentNode);
      if (reverse) list.reverse();
      for (const child of list) {
        const found = reverse
          ? lastVisible(child, this.whatToShow, this.filter)
          : firstVisible(child, this.whatToShow, this.filter);
        if (found) { this.currentNode = found; return found; }
      }
      return null;
    }
    previousSibling() { return this._sibling(true); }
    nextSibling() { return this._sibling(false); }
    _sibling(reverse) {
      const parent = this.currentNode?.parentNode;
      if (!parent) return null;
      let sibling = reverse ? this.currentNode.previousSibling : this.currentNode.nextSibling;
      while (sibling) {
        const found = reverse
          ? lastVisible(sibling, this.whatToShow, this.filter)
          : firstVisible(sibling, this.whatToShow, this.filter);
        if (found) { this.currentNode = found; return found; }
        sibling = reverse ? sibling.previousSibling : sibling.nextSibling;
      }
      return null;
    }
    previousNode() {
      let node = this.currentNode;
      node = previousVisible(node, this.root, this.whatToShow, this.filter);
      if (node) this.currentNode = node;
      return node;
    }
    nextNode() {
      let node = this.currentNode;
      let skipChildren = false;
      while ((node = nextAfter(node, this.root, skipChildren))) {
        const result = decisionFor(node, this.whatToShow, this.filter);
        if (result === ACCEPT) { this.currentNode = node; return node; }
        // REJECT prunes descendants; FILTER_SKIP keeps traversing them.
        skipChildren = result === REJECT;
      }
      return null;
    }
  }

  class NodeIterator {
    constructor(root, whatToShow = SHOW_ALL, filter = null) {
      validateRoot(root);
      this.root = root;
      this.whatToShow = toUnsignedLong(whatToShow);
      this.filter = filter ?? null;
      this.referenceNode = root;
      this.pointerBeforeReferenceNode = true;
      this.expandEntityReferences = false;
    }
    nextNode() {
      // NodeIterator's initial pointer is before root, so root itself is the
      // first candidate when it matches whatToShow and the filter. The same
      // rule makes nextNode() return a node again after previousNode().
      let node = this.pointerBeforeReferenceNode
        ? this.referenceNode
        : nextAfter(this.referenceNode, this.root, false);
      while (node) {
        if (decisionFor(node, this.whatToShow, this.filter) === ACCEPT) {
          this.referenceNode = node;
          this.pointerBeforeReferenceNode = false;
          return node;
        }
        // NodeIterator treats REJECT like SKIP: descendants remain traversable.
        node = nextAfter(node, this.root, false);
      }
      return null;
    }
    previousNode() {
      let node = this.pointerBeforeReferenceNode
        ? previousInTree(this.referenceNode, this.root)
        : this.referenceNode;
      while (node) {
        if (decisionFor(node, this.whatToShow, this.filter) === ACCEPT) {
          this.referenceNode = node;
          this.pointerBeforeReferenceNode = true;
          return node;
        }
        node = previousInTree(node, this.root);
      }
      return null;
    }
    detach() {}
  }

  Object.defineProperty(doc, 'createTreeWalker', {
    configurable: true,
    value(root, whatToShow = SHOW_ALL, filter = null) {
      return new TreeWalker(root, whatToShow, filter);
    }
  });
  Object.defineProperty(doc, 'createNodeIterator', {
    configurable: true,
    value(root, whatToShow = SHOW_ALL, filter = null) {
      return new NodeIterator(root, whatToShow, filter);
    }
  });
  globalThis.TreeWalker = TreeWalker;
  globalThis.NodeIterator = NodeIterator;
})()`;
