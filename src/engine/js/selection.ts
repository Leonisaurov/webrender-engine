/** Core text-range and selection APIs executed inside the guest QuickJS realm. */
export const SELECTION_API_SOURCE = String.raw`(() => {
  const doc = globalThis.document;
  const CHILD = 3;

  const childIndex = (parent, child) => {
    const list = parent?.childNodes;
    if (!list) return -1;
    for (let i = 0; i < list.length; i++) if (list[i] === child) return i;
    return -1;
  };
  const ancestors = node => {
    const path = [];
    for (let current = node; current; current = current.parentNode) path.push(current);
    return path;
  };
  const comparePoints = (aNode, aOffset, bNode, bOffset) => {
    if (aNode === bNode) return aOffset === bOffset ? 0 : aOffset < bOffset ? -1 : 1;
    const aPath = ancestors(aNode), bPath = ancestors(bNode);
    if (aPath[aPath.length - 1] !== bPath[bPath.length - 1]) return 0;
    if (aPath.includes(bNode)) {
      let child = aNode;
      while (child.parentNode !== bNode) child = child.parentNode;
      return bOffset <= childIndex(bNode, child) ? 1 : -1;
    }
    if (bPath.includes(aNode)) {
      let child = bNode;
      while (child.parentNode !== aNode) child = child.parentNode;
      return aOffset <= childIndex(aNode, child) ? -1 : 1;
    }
    let i = aPath.length - 1, j = bPath.length - 1;
    while (i >= 0 && j >= 0 && aPath[i] === bPath[j]) { i--; j--; }
    const common = aPath[i + 1];
    const ai = childIndex(common, aPath[i]);
    const bi = childIndex(common, bPath[j]);
    return ai === bi ? 0 : ai < bi ? -1 : 1;
  };
  const nodeLength = node => node && (node.nodeType === 3 || node.nodeType === 8)
    ? String(node.data ?? '').length
    : (node?.childNodes?.length ?? 0);
  const isCharacterData = node => node?.nodeType === 3 || node?.nodeType === 8;
  const walkText = (node, output = []) => {
    if (node?.nodeType === 3) output.push(node);
    else for (let i = 0; i < (node?.childNodes?.length ?? 0); i++) walkText(node.childNodes[i], output);
    return output;
  };
  const textLength = node => node?.nodeType === 3
    ? String(node.data ?? '').length
    : (node?.childNodes ?? []).reduce((length, child) => length + textLength(child), 0);
  const textOffset = (root, container, offset) => {
    if (root === doc && typeof globalThis.__auroraGetDocumentTextOffset === 'function') {
      return globalThis.__auroraGetDocumentTextOffset(container, offset);
    }
    let length = 0, result = null;
    const visit = node => {
      if (node === container) {
        if (isCharacterData(node)) result = length + Math.max(0, Math.min(Number(offset), nodeLength(node)));
        else {
          const children = node.childNodes ?? [];
          for (let i = 0; i < Math.min(Number(offset), children.length); i++) length += textLength(children[i]);
          result = length;
        }
        return true;
      }
      if (node?.nodeType === 3) { length += String(node.data ?? '').length; return false; }
      for (const child of node?.childNodes ?? []) if (visit(child)) return true;
      return false;
    };
    visit(root);
    return result ?? 0;
  };
  const pointAtTextOffset = (offset, nodes, fallback) => {
    let remaining = Math.max(0, offset);
    for (const node of nodes) {
      const length = String(node.data ?? '').length;
      if (remaining <= length) return [node, remaining];
      remaining -= length;
    }
    if (nodes.length) {
      const last = nodes[nodes.length - 1];
      return [last, String(last.data ?? '').length];
    }
    return [fallback, 0];
  };
  const WORD_CODE_POINT = /[\p{L}\p{N}_]/u;
  const BLOCK_SCOPE_TAGS = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TD', 'TH', 'UL']);
  const codePointUnits = text => {
    const units = [];
    let offset = 0;
    for (const value of text) {
      const end = offset + value.length;
      units.push({ value, start: offset, end, word: WORD_CODE_POINT.test(value) });
      offset = end;
    }
    return units;
  };
  const moveTextOffset = (text, offset, direction, granularity) => {
    const forward = direction === 'forward' || direction === 'right';
    const p = Math.max(0, Math.min(offset, text.length));
    if (granularity === 'documentboundary') return forward ? text.length : 0;
    if (granularity === 'character') {
      if (forward) {
        if (p >= text.length) return text.length;
        const current = text.charCodeAt(p);
        if (current >= 0xdc00 && current <= 0xdfff && p > 0) {
          const previous = text.charCodeAt(p - 1);
          if (previous >= 0xd800 && previous <= 0xdbff) return p + 1;
        }
        return p + (current >= 0xd800 && current <= 0xdbff && p + 1 < text.length &&
          text.charCodeAt(p + 1) >= 0xdc00 && text.charCodeAt(p + 1) <= 0xdfff ? 2 : 1);
      }
      if (p <= 0) return 0;
      const previous = text.charCodeAt(p - 1);
      if (previous >= 0xd800 && previous <= 0xdbff && p < text.length) {
        const current = text.charCodeAt(p);
        if (current >= 0xdc00 && current <= 0xdfff) return p - 1;
      }
      if (previous >= 0xdc00 && previous <= 0xdfff && p > 1) {
        const beforePrevious = text.charCodeAt(p - 2);
        if (beforePrevious >= 0xd800 && beforePrevious <= 0xdbff) return p - 2;
      }
      return p - 1;
    }
    if (granularity === 'word') {
      const units = codePointUnits(text);
      if (forward) {
        let i = units.findIndex(item => item.end > p);
        if (i < 0) return text.length;
        if (!units[i].word) while (i < units.length && !units[i].word) i++;
        if (i >= units.length) return text.length;
        while (i < units.length && units[i].word) i++;
        return units[i - 1].end;
      }
      let i = units.length - 1;
      while (i >= 0 && units[i].start >= p) i--;
      if (i < 0) return 0;
      if (!units[i].word) while (i >= 0 && !units[i].word) i--;
      if (i < 0) return 0;
      while (i >= 0 && units[i].word) i--;
      return units[i + 1].start;
    }
    if (granularity === 'sentence' || granularity === 'sentenceboundary') {
      const boundary = /[.!?…]+(?:[\s]+|$)/g;
      const points = [];
      let match;
      while ((match = boundary.exec(text))) points.push(match.index + match[0].trimEnd().length);
      if (granularity === 'sentenceboundary') return forward ? (points.find(point => point >= p) ?? text.length) : ([...points].reverse().find(point => point <= p) ?? 0);
      if (forward) {
        const point = points.find(value => value > p);
        return point ?? text.length;
      }
      return [...points].reverse().find(value => value < p) ?? 0;
    }
    if (granularity === 'lineboundary' || granularity === 'paragraphboundary') {
      const breaks = [];
      for (let i = 0; i < text.length; i++) if (text[i] === '\n') breaks.push(i + 1);
      if (forward) return breaks.find(point => point >= p) ?? text.length;
      return [...breaks].reverse().find(point => point < p) ?? 0;
    }
    return p;
  };
  const asRect = (left = 0, top = 0, width = 0, height = 0) => ({
    x: left, y: top, left, top, width, height, right: left + width, bottom: top + height,
    toJSON() { return { x: this.x, y: this.y, width: this.width, height: this.height, top: this.top, right: this.right, bottom: this.bottom, left: this.left }; },
  });

  class Range {
    constructor() {
      this.startContainer = doc;
      this.startOffset = 0;
      this.endContainer = doc;
      this.endOffset = 0;
    }
    get collapsed() { return comparePoints(this.startContainer, this.startOffset, this.endContainer, this.endOffset) === 0; }
    get commonAncestorContainer() {
      const endAncestors = ancestors(this.endContainer);
      for (const node of ancestors(this.startContainer)) if (endAncestors.includes(node)) return node;
      return doc;
    }
    setStart(container, offset) {
      this._validate(container, offset);
      this.startContainer = container; this.startOffset = Number(offset);
      if (comparePoints(this.startContainer, this.startOffset, this.endContainer, this.endOffset) > 0) {
        this.endContainer = container; this.endOffset = Number(offset);
      }
    }
    setEnd(container, offset) {
      this._validate(container, offset);
      this.endContainer = container; this.endOffset = Number(offset);
      if (comparePoints(this.startContainer, this.startOffset, this.endContainer, this.endOffset) > 0) {
        this.startContainer = container; this.startOffset = Number(offset);
      }
    }
    _validate(container, offset) {
      if (!container || typeof container.nodeType !== 'number') throw new TypeError('Range boundary must be a Node');
      if (container !== doc && container.ownerDocument !== doc) throw new TypeError('WrongDocumentError');
      const n = Number(offset);
      if (!Number.isInteger(n) || n < 0 || n > nodeLength(container)) throw new RangeError('IndexSizeError');
    }
    setStartBefore(node) {
      if (!node?.parentNode) throw new TypeError('InvalidNodeTypeError');
      this.setStart(node.parentNode, childIndex(node.parentNode, node));
    }
    setStartAfter(node) {
      if (!node?.parentNode) throw new TypeError('InvalidNodeTypeError');
      this.setStart(node.parentNode, childIndex(node.parentNode, node) + 1);
    }
    setEndBefore(node) {
      if (!node?.parentNode) throw new TypeError('InvalidNodeTypeError');
      this.setEnd(node.parentNode, childIndex(node.parentNode, node));
    }
    setEndAfter(node) {
      if (!node?.parentNode) throw new TypeError('InvalidNodeTypeError');
      this.setEnd(node.parentNode, childIndex(node.parentNode, node) + 1);
    }
    collapse(toStart = false) {
      if (toStart) { this.endContainer = this.startContainer; this.endOffset = this.startOffset; }
      else { this.startContainer = this.endContainer; this.startOffset = this.endOffset; }
    }
    selectNode(node) {
      if (!node?.parentNode) throw new TypeError('InvalidNodeTypeError');
      const index = childIndex(node.parentNode, node);
      this.setStart(node.parentNode, index); this.setEnd(node.parentNode, index + 1);
    }
    selectNodeContents(node) {
      this.setStart(node, 0); this.setEnd(node, nodeLength(node));
    }
    cloneRange() {
      const range = new Range();
      range.startContainer = this.startContainer; range.startOffset = this.startOffset;
      range.endContainer = this.endContainer; range.endOffset = this.endOffset;
      return range;
    }
    compareBoundaryPoints(how, sourceRange) {
      if (!(sourceRange instanceof Range)) throw new TypeError('Argument must be a Range');
      const points = [
        [this.startContainer, this.startOffset, sourceRange.startContainer, sourceRange.startOffset],
        [this.startContainer, this.startOffset, sourceRange.endContainer, sourceRange.endOffset],
        [this.endContainer, this.endOffset, sourceRange.endContainer, sourceRange.endOffset],
        [this.endContainer, this.endOffset, sourceRange.startContainer, sourceRange.startOffset],
      ];
      const pair = points[Number(how)];
      if (!pair) throw new RangeError('NotSupportedError');
      return comparePoints(...pair);
    }
    isPointInRange(node, offset) {
      this._validate(node, offset);
      return comparePoints(this.startContainer, this.startOffset, node, Number(offset)) <= 0 &&
        comparePoints(node, Number(offset), this.endContainer, this.endOffset) <= 0;
    }
    comparePoint(node, offset) {
      this._validate(node, offset);
      if (comparePoints(node, Number(offset), this.startContainer, this.startOffset) < 0) return -1;
      if (comparePoints(node, Number(offset), this.endContainer, this.endOffset) > 0) return 1;
      return 0;
    }
    intersectsNode(node) {
      if (!node?.parentNode) return false;
      const parent = node.parentNode, index = childIndex(parent, node);
      return comparePoints(this.startContainer, this.startOffset, parent, index + 1) < 0 &&
        comparePoints(this.endContainer, this.endOffset, parent, index) > 0;
    }
    toString() {
      if (this.collapsed) return '';
      let text = '';
      for (const node of walkText(this.commonAncestorContainer)) {
        const length = nodeLength(node);
        if (comparePoints(this.startContainer, this.startOffset, node, length) >= 0 ||
            comparePoints(this.endContainer, this.endOffset, node, 0) <= 0) continue;
        const start = this.startContainer === node ? this.startOffset : 0;
        const end = this.endContainer === node ? this.endOffset : length;
        text += String(node.data ?? '').slice(start, end);
      }
      return text;
    }
    deleteContents() {
      if (this.collapsed) return;
      const common = this.commonAncestorContainer;
      const deleteSelected = node => {
        if (!this._intersectsNode(node)) return;
        if (this._fullyContains(node)) { node.parentNode?.removeChild(node); return; }
        if (isCharacterData(node)) {
          const value = String(node.data ?? '');
          const start = this.startContainer === node ? this.startOffset : 0;
          const end = this.endContainer === node ? this.endOffset : value.length;
          if (start < end) node.data = value.slice(0, start) + value.slice(end);
          return;
        }
        const children = node.childNodes;
        for (let i = children.length - 1; i >= 0; i--) deleteSelected(children[i]);
      };
      if (isCharacterData(common)) {
        const value = String(common.data ?? '');
        const start = this.startContainer === common ? this.startOffset : 0;
        const end = this.endContainer === common ? this.endOffset : value.length;
        common.data = value.slice(0, start) + value.slice(end);
      } else {
        const children = common.childNodes;
        for (let i = children.length - 1; i >= 0; i--) deleteSelected(children[i]);
      }
      this.collapse(true);
    }
    cloneContents() {
      const fragment = doc.createDocumentFragment();
      if (this.collapsed) return fragment;
      const cloneSelected = node => {
        if (!node || !this.intersectsNode(node)) return null;
        if (isCharacterData(node)) {
          const value = String(node.data ?? '');
          const start = this.startContainer === node ? this.startOffset : 0;
          const end = this.endContainer === node ? this.endOffset : value.length;
          if (start >= end) return null;
          const selected = value.slice(start, end);
          return node.nodeType === 3 ? doc.createTextNode(selected) : doc.createComment(selected);
        }
        if (this._fullyContains(node) && node.nodeType === 1) return node.cloneNode(true);
        const copy = node.nodeType === 1 ? node.cloneNode(false)
          : node.nodeType === 11 ? doc.createDocumentFragment() : null;
        if (!copy) return this._fullyContains(node) && node.nodeType === 8
          ? doc.createComment(node.data ?? '') : null;
        const children = node.childNodes;
        for (let i = 0; i < children.length; i++) {
          const child = cloneSelected(children[i]);
          if (child) copy.appendChild(child);
        }
        return this._fullyContains(node) || copy.childNodes.length ? copy : null;
      };
      const common = this.commonAncestorContainer;
      if (isCharacterData(common)) {
        const value = String(common.data ?? '');
        const selected = value.slice(this.startContainer === common ? this.startOffset : 0,
          this.endContainer === common ? this.endOffset : value.length);
        if (selected) fragment.appendChild(common.nodeType === 3
          ? doc.createTextNode(selected) : doc.createComment(selected));
      } else {
        const children = common.childNodes;
        for (let i = 0; i < children.length; i++) {
          const child = cloneSelected(children[i]);
          if (child) fragment.appendChild(child);
        }
      }
      return fragment;
    }
    extractContents() {
      const fragment = this.cloneContents();
      this.deleteContents();
      return fragment;
    }
    _fullyContains(node) {
      if (!node?.parentNode) return false;
      const parent = node.parentNode, index = childIndex(parent, node);
      return comparePoints(this.startContainer, this.startOffset, parent, index) <= 0 &&
        comparePoints(parent, index + 1, this.endContainer, this.endOffset) <= 0;
    }
    _intersectsNode(node) {
      if (!node?.parentNode) return node === this.commonAncestorContainer;
      const parent = node.parentNode, index = childIndex(parent, node);
      return comparePoints(this.startContainer, this.startOffset, parent, index + 1) < 0 &&
        comparePoints(this.endContainer, this.endOffset, parent, index) > 0;
    }
    insertNode(node) {
      if (!node) throw new TypeError('Argument must be a Node');
      let parent, reference;
      if (this.startContainer.nodeType === 3) {
        const text = this.startContainer;
        parent = text.parentNode;
        if (!parent) throw new TypeError('InvalidStateError');
        const value = String(text.data ?? '');
        const right = doc.createTextNode(value.slice(this.startOffset));
        text.data = value.slice(0, this.startOffset);
        parent.insertBefore(right, text.nextSibling);
        reference = right;
      } else {
        parent = this.startContainer;
        reference = parent.childNodes[this.startOffset] ?? null;
      }
      parent.insertBefore(node, reference);
    }
    surroundContents(newParent) {
      if (!newParent || typeof newParent.appendChild !== 'function') throw new TypeError('Argument must be an Element');
      const contents = this.extractContents();
      newParent.appendChild(contents);
      this.insertNode(newParent);
      this.selectNode(newParent);
    }
    getClientRects() {
      const rects = [];
      if (this.collapsed) return rects;
      for (const node of walkText(this.commonAncestorContainer)) {
        const length = nodeLength(node);
        if (comparePoints(this.startContainer, this.startOffset, node, length) >= 0 ||
            comparePoints(this.endContainer, this.endOffset, node, 0) <= 0) continue;
        const owner = node.parentElement ?? node.parentNode;
        const list = owner?.getClientRects?.();
        if (list) for (let i = 0; i < list.length; i++) rects.push(list[i]);
      }
      return rects;
    }
    getBoundingClientRect() {
      const rects = this.getClientRects();
      if (!rects.length) return asRect();
      const left = Math.min(...rects.map(rect => rect.left));
      const top = Math.min(...rects.map(rect => rect.top));
      const right = Math.max(...rects.map(rect => rect.right));
      const bottom = Math.max(...rects.map(rect => rect.bottom));
      return asRect(left, top, right - left, bottom - top);
    }
    createContextualFragment(markup) {
      const fragment = doc.createDocumentFragment();
      const context = doc.createElement('div');
      context.innerHTML = String(markup);
      while (context.firstChild) fragment.appendChild(context.firstChild);
      return fragment;
    }
    detach() {}
  }
  for (const [name, value] of Object.entries({ START_TO_START: 0, START_TO_END: 1, END_TO_END: 2, END_TO_START: 3 })) {
    Object.defineProperty(Range, name, { value, enumerable: true });
    Object.defineProperty(Range.prototype, name, { value, enumerable: true });
  }

  let activeRange = null;
  let anchorNode = null, anchorOffset = 0, focusNode = null, focusOffset = 0;
  const notifySelectionPaintRange = globalThis.__auroraSetSelectionPaintRange;
  const setActive = (range, anchor = range?.startContainer, anchorAt = range?.startOffset,
    focus = range?.endContainer, focusAt = range?.endOffset) => {
    activeRange = range;
    anchorNode = range ? anchor : null; anchorOffset = range ? anchorAt : 0;
    focusNode = range ? focus : null; focusOffset = range ? focusAt : 0;
    if (range && !range.collapsed) {
      const start = textOffset(doc, range.startContainer, range.startOffset);
      const end = textOffset(doc, range.endContainer, range.endOffset);
      doc._selectionPaintState = { start: Math.min(start, end), end: Math.max(start, end) };
      notifySelectionPaintRange?.(Math.min(start, end), Math.max(start, end));
    } else {
      doc._selectionPaintState = null;
      notifySelectionPaintRange?.(null, null);
    }
  };
  class Selection {
    get anchorNode() { return anchorNode; }
    get anchorOffset() { return anchorOffset; }
    get focusNode() { return focusNode; }
    get focusOffset() { return focusOffset; }
    get direction() {
      if (!activeRange || !anchorNode || !focusNode) return 'none';
      const order = comparePoints(anchorNode, anchorOffset, focusNode, focusOffset);
      return order < 0 ? 'forward' : order > 0 ? 'backward' : 'none';
    }
    get isCollapsed() { return !activeRange || activeRange.collapsed; }
    get rangeCount() { return activeRange ? 1 : 0; }
    get type() { return !activeRange ? 'None' : activeRange.collapsed ? 'Caret' : 'Range'; }
    getRangeAt(index) {
      if (Number(index) !== 0 || !activeRange) throw new RangeError('IndexSizeError');
      return activeRange;
    }
    addRange(range) {
      if (!(range instanceof Range)) throw new TypeError('Argument must be a Range');
      if (!activeRange) setActive(range);
    }
    removeRange(range) {
      if (activeRange !== range) throw new Error('NotFoundError');
      this.removeAllRanges();
    }
    removeAllRanges() { setActive(null); }
    empty() { this.removeAllRanges(); }
    collapse(node, offset = 0) {
      if (node == null) { this.removeAllRanges(); return; }
      const range = doc.createRange(); range.setStart(node, offset); range.collapse(true);
      setActive(range, node, Number(offset), node, Number(offset));
    }
    setPosition(node, offset = 0) { this.collapse(node, offset); }
    collapseToStart() { if (!activeRange) throw new RangeError('InvalidStateError'); this.collapse(activeRange.startContainer, activeRange.startOffset); }
    collapseToEnd() { if (!activeRange) throw new RangeError('InvalidStateError'); this.collapse(activeRange.endContainer, activeRange.endOffset); }
    extend(node, offset = 0) {
      if (!anchorNode) { this.collapse(node, offset); return; }
      const range = doc.createRange();
      const order = comparePoints(anchorNode, anchorOffset, node, Number(offset));
      if (order <= 0) { range.setStart(anchorNode, anchorOffset); range.setEnd(node, Number(offset)); }
      else { range.setStart(node, Number(offset)); range.setEnd(anchorNode, anchorOffset); }
      setActive(range, anchorNode, anchorOffset, node, Number(offset));
    }
    setBaseAndExtent(anchor, anchorAt, focus, focusAt) {
      const order = comparePoints(anchor, Number(anchorAt), focus, Number(focusAt));
      const range = doc.createRange();
      if (order <= 0) { range.setStart(anchor, Number(anchorAt)); range.setEnd(focus, Number(focusAt)); }
      else { range.setStart(focus, Number(focusAt)); range.setEnd(anchor, Number(anchorAt)); }
      setActive(range, anchor, Number(anchorAt), focus, Number(focusAt));
    }
    selectAllChildren(node) { const range = doc.createRange(); range.selectNodeContents(node); setActive(range); }
    containsNode(node, allowPartial = false) {
      if (!activeRange || !node?.parentNode) return false;
      const parent = node.parentNode, index = childIndex(parent, node);
      const start = comparePoints(activeRange.startContainer, activeRange.startOffset, parent, index);
      const end = comparePoints(activeRange.endContainer, activeRange.endOffset, parent, index + 1);
      return allowPartial ? start < 0 && end > 0 : start <= 0 && end >= 0;
    }
    deleteFromDocument() { activeRange?.deleteContents(); }
    toString() { return activeRange ? activeRange.toString() : ''; }
    modify(alter = 'move', direction = 'forward', granularity = 'character') {
      if (!activeRange || !focusNode) return;
      const action = String(alter).toLowerCase();
      const way = String(direction).toLowerCase();
      const unit = String(granularity).toLowerCase();
      if (!['move', 'extend'].includes(action) || !['forward', 'backward', 'left', 'right'].includes(way)) return;
      // Most caret moves stay in the current block. Keeping the text walk
      // local avoids repeatedly wrapping the entire document tree in QuickJS.
      let scope = unit === 'documentboundary' ? doc : (focusNode.nodeType === 1 ? focusNode : focusNode.parentNode);
      // Text nodes in this DOM expose parentNode, but not parentElement. Also
      // normalize tagName because the internal tree and browser wrappers use
      // different casing; otherwise local caret moves can walk the whole page.
      while (scope && scope !== doc && !BLOCK_SCOPE_TAGS.has(String(scope.tagName ?? '').toUpperCase())) scope = scope.parentNode;
      if (!scope) scope = doc;
      const nodes = walkText(scope);
      const text = nodes.map(node => String(node.data ?? '')).join('');
      const current = textOffset(scope, focusNode, focusOffset);
      const target = moveTextOffset(text, current, way, unit);
      const [nextNode, nextOffset] = pointAtTextOffset(target, nodes, scope);
      if (action === 'extend') {
        this.extend(nextNode, nextOffset);
      } else {
        const range = doc.createRange();
        range.setStart(nextNode, nextOffset);
        range.collapse(true);
        setActive(range, nextNode, nextOffset, nextNode, nextOffset);
      }
    }
  }
  const selection = new Selection();
  Object.defineProperty(doc, 'createRange', { configurable: true, value: () => new Range() });
  Object.defineProperty(doc, 'getSelection', { configurable: true, value: () => selection });
  globalThis.Range = Range;
  globalThis.Selection = Selection;
  globalThis.getSelection = () => selection;
})()`;
