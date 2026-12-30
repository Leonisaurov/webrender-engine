import { measureUtf8BytesAtMost } from '../dom/nodes';
import { MAX_DOM_TRAVERSAL_NODES } from '../dom/limits';
import { applyTextTransform } from '../text/metrics';

export const MAX_INNER_TEXT_BYTES = 5 * 1024 * 1024;

/** Texto legible por el usuario, siguiendo el flujo visible del árbol. */
export function innerTextFor(engine: any, root: any, maxBytes = MAX_INNER_TEXT_BYTES): string {
  if (!root) return '';
  let preflightNodes = 0;
  let preflightTextBytes = 0;
  const preflight = (node: any) => {
    if (++preflightNodes > MAX_DOM_TRAVERSAL_NODES) {
      throw new Error(`DOM innerText exceeds the ${MAX_DOM_TRAVERSAL_NODES}-node traversal limit`);
    }
    if (node.nodeType !== 3) return;
    const value = String(node.data ?? '');
    const bytes = measureUtf8BytesAtMost(value, maxBytes - preflightTextBytes);
    if (bytes === null) {
      throw new Error(`DOM innerText exceeds the ${maxBytes}-byte source text limit`);
    }
    preflightTextBytes += bytes;
  };
  preflight(root);
  if (root.nodeType !== 3) {
    const remainingNodes = MAX_DOM_TRAVERSAL_NODES - preflightNodes;
    for (const node of root.descendants(remainingNodes, MAX_DOM_TRAVERSAL_NODES)) preflight(node);
  } else {
    return String(root.textContent ?? '');
  }

  // Reject oversized trees/text before a layout flush or the visible-text
  // conversion can allocate large host-side intermediates.
  engine.flushLayout?.();
  let text = '';
  let outputBytes = 0;
  let preservedWhitespace = new Uint8Array(0);
  const maxPreservedFlagBytes = Math.ceil(maxBytes / 8);
  let lastGeneratedBlockBreak = -1;
  const isPreservedWhitespace = (index: number): boolean => {
    const byteIndex = index >>> 3;
    return byteIndex < preservedWhitespace.length
      && (preservedWhitespace[byteIndex] & (1 << (index & 7))) !== 0;
  };
  const markPreservedWhitespace = (index: number): void => {
    const byteIndex = index >>> 3;
    if (byteIndex >= maxPreservedFlagBytes) {
      throw new Error(`DOM innerText exceeds the ${maxBytes}-byte output limit`);
    }
    if (byteIndex >= preservedWhitespace.length) {
      let nextLength = Math.max(64, preservedWhitespace.length || 64);
      while (nextLength <= byteIndex) nextLength = Math.min(maxPreservedFlagBytes, nextLength * 2);
      const next = new Uint8Array(nextLength);
      next.set(preservedWhitespace);
      preservedWhitespace = next;
    }
    preservedWhitespace[byteIndex] |= 1 << (index & 7);
  };
  const appendRaw = (value: string): void => {
    const bytes = measureUtf8BytesAtMost(value, maxBytes - outputBytes);
    if (bytes === null) {
      throw new Error(`DOM innerText exceeds the ${maxBytes}-byte output limit`);
    }
    outputBytes += bytes;
    text += value;
  };
  const newline = () => {
    if (text && !text.endsWith('\n')) {
      const index = text.length;
      appendRaw('\n');
      lastGeneratedBlockBreak = index;
    }
  };
  const appendText = (value: string, collapse: string) => {
    const start = text.length;
    appendRaw(value);
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index);
      const preservableSpace = code === 9 || code === 10 || code === 12 || code === 13 || code === 32;
      if (((collapse === 'preserve' || collapse === 'preserve-spaces' || collapse === 'break-spaces') && preservableSpace) ||
          (collapse === 'preserve-breaks' && code === 10)) {
        markPreservedWhitespace(start + index);
      }
    }
  };
  type InnerTextFrame = {
    node: any;
    isRoot: boolean;
    nearestElementStyle: any;
    stage: 'enter' | 'children';
    childIndex: number;
    block: boolean;
  };
  const stack: InnerTextFrame[] = [{
    node: root,
    isRoot: true,
    nearestElementStyle: root.nodeType === 1 ? root._computedStyle : null,
    stage: 'enter',
    childIndex: 0,
    block: false,
  }];
  let visitedNodes = 0;
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    const node = frame.node;
    if (frame.stage === 'enter') {
      if (++visitedNodes > MAX_DOM_TRAVERSAL_NODES) {
        throw new Error(`DOM innerText exceeds the ${MAX_DOM_TRAVERSAL_NODES}-node traversal limit`);
      }
      if (node.nodeType === 3) {
        const parentStyle = frame.nearestElementStyle;
        const collapse = parentStyle?.get('white-space-collapse') ?? 'collapse';
        const source = String(node.data ?? '');
        const trimRange = engine.layoutEngine.whiteSpaceTrimRange(node);
        let value = applyTextTransform(source.slice(trimRange.start, trimRange.end), parentStyle?.get('text-transform') ?? 'none');
        if (collapse === 'discard') value = value.replace(/[\t\n\r ]/g, '');
        else if (collapse === 'preserve-spaces') value = value.replace(/\r\n|\n/g, ' ');
        else if (collapse === 'preserve-breaks') value = value.replace(/\r\n/g, '\n').replace(/\r/g, ' ').replace(/[\t ]+/g, ' ');
        else if (collapse === 'collapse') value = value.replace(/[\t\n\r ]+/g, ' ');
        appendText(value, collapse);
        stack.pop();
        continue;
      }
      if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) {
        stack.pop();
        continue;
      }
      const style = node._computedStyle;
      if (node.nodeType === 1 && (node.hidden || style?.get('display') === 'none' ||
          style?.get('visibility') === 'hidden' || style?.get('visibility') === 'collapse')) {
        stack.pop();
        continue;
      }
      if (node.nodeType === 1 && node.tagName === 'br') {
        appendRaw('\n');
        stack.pop();
        continue;
      }
      const display = style?.get('display') ?? '';
      frame.block = ['block', 'flow-root', 'list-item', 'flex', 'grid', 'table', 'table-row', 'table-caption'].includes(display);
      if (!frame.isRoot && frame.block && text) newline();
      frame.stage = 'children';
      continue;
    }

    const children = node.childNodes ?? [];
    if (frame.childIndex < children.length) {
      const child = children[frame.childIndex++];
      stack.push({
        node: child,
        isRoot: false,
        nearestElementStyle: node.nodeType === 1 ? node._computedStyle : frame.nearestElementStyle,
        stage: 'enter',
        childIndex: 0,
        block: false,
      });
    } else {
      if (!frame.isRoot && frame.block && text) newline();
      stack.pop();
    }
  }
  let end = text.length;
  if (lastGeneratedBlockBreak === end - 1) end--;
  let start = 0;
  while (start < end && /[\t\r ]/.test(text[start]) && !isPreservedWhitespace(start)) start++;
  while (end > start && /[\t\r ]/.test(text[end - 1]) && !isPreservedWhitespace(end - 1)) end--;
  const resultChunks: string[] = [];
  let resultChunk = '';
  for (let index = start; index < end; index++) {
    const character = text[index];
    const collapsibleEdgeSpace = /[\t\r ]/.test(character) && !isPreservedWhitespace(index) &&
      (text[index - 1] === '\n' || text[index + 1] === '\n');
    if (!collapsibleEdgeSpace) resultChunk += character;
    if (resultChunk.length >= 8_192) {
      resultChunks.push(resultChunk);
      resultChunk = '';
    }
  }
  if (resultChunk) resultChunks.push(resultChunk);
  return resultChunks.join('');
}
