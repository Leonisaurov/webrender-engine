import { DomNode, Element, Text } from '../dom/nodes';

export interface TrimmedTextRange { start: number; end: number }
const blockContainers = new Set([
  'block', 'flow-root', 'list-item', 'inline-block', 'flex', 'inline-flex',
  'grid', 'inline-grid', 'table', 'inline-table', 'table-caption',
]);

/**
 * Computes source ranges removed by CSS Text's white-space-trim before normal
 * white-space collapsing. The ranges stay tied to their DOM Text nodes so
 * layout, Range, Selection, and innerText can still report source offsets.
 */
export function computeWhiteSpaceTrimRanges(root: DomNode): WeakMap<Text, TrimmedTextRange> {
  const ranges = new WeakMap<Text, TrimmedTextRange>();
  const rangeOf = (text: Text): TrimmedTextRange => {
    let range = ranges.get(text);
    if (!range) {
      range = { start: 0, end: text.data.length };
      ranges.set(text, range);
    }
    return range;
  };
  const textNodes = (node: DomNode, out: Text[] = []): Text[] => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { out.push(child as Text); continue; }
      if (child.nodeType !== 1) continue;
      const element = child as Element;
      const style = element._computedStyle;
      if (!style || style.get('display') === 'none' || element.tagName === 'br' || blockContainers.has(style.get('display'))) continue;
      textNodes(element, out);
    }
    return out;
  };
  const trimLeading = (nodes: Text[], limitBySegmentBreak = false) => {
    if (!limitBySegmentBreak) {
      for (const node of nodes) {
        const range = rangeOf(node);
        while (range.start < range.end && /[\t\n\r ]/.test(node.data[range.start])) range.start++;
        if (range.start < range.end) break;
      }
      return;
    }
    const chars: Array<{ node: Text; offset: number; value: string }> = [];
    for (const node of nodes) {
      const range = rangeOf(node);
      for (let offset = range.start; offset < range.end; offset++) chars.push({ node, offset, value: node.data[offset] });
    }
    const firstContent = chars.findIndex(char => !/[\t\n\r ]/.test(char.value));
    if (firstContent < 0) return;
    let cut = -1;
    for (let index = 0; index < firstContent; index++) if (chars[index].value === '\n' || chars[index].value === '\r') cut = index;
    if (cut < 0) return;
    for (let index = 0; index <= cut; index++) {
      const { node, offset } = chars[index];
      const range = rangeOf(node);
      range.start = Math.max(range.start, offset + 1);
    }
  };
  const trimTrailing = (nodes: Text[], limitBySegmentBreak = false) => {
    if (!limitBySegmentBreak) {
      for (let index = nodes.length - 1; index >= 0; index--) {
        const node = nodes[index], range = rangeOf(node);
        while (range.end > range.start && /[\t\n\r ]/.test(node.data[range.end - 1])) range.end--;
        if (range.end > range.start) break;
      }
      return;
    }
    const chars: Array<{ node: Text; offset: number; value: string }> = [];
    for (const node of nodes) {
      const range = rangeOf(node);
      for (let offset = range.start; offset < range.end; offset++) chars.push({ node, offset, value: node.data[offset] });
    }
    let lastContent = -1;
    for (let index = chars.length - 1; index >= 0; index--) {
      if (!/[\t\n\r ]/.test(chars[index].value)) { lastContent = index; break; }
    }
    if (lastContent < 0) return;
    let cut = -1;
    for (let index = lastContent + 1; index < chars.length; index++) {
      if (chars[index].value === '\n' || chars[index].value === '\r') { cut = index; break; }
    }
    if (cut < 0) return;
    for (let index = cut; index < chars.length; index++) {
      const { node, offset } = chars[index];
      const range = rangeOf(node);
      range.end = Math.min(range.end, offset);
    }
  };
  const boundaryText = (node: DomNode, edge: 'start' | 'end', out: Text[] = []): Text[] => {
    if (node.nodeType === 3) { out.push(node as Text); return out; }
    if (node.nodeType !== 1) return out;
    const element = node as Element;
    const style = element._computedStyle;
    if (!style || style.get('display') === 'none' || element.tagName === 'br' || blockContainers.has(style.get('display'))) return out;
    const children = edge === 'start' ? element.childNodes : [...element.childNodes].reverse();
    for (const child of children) {
      const before = out.length;
      boundaryText(child, edge, out);
      if (out.length > before) {
        const nodeText = out[out.length - 1];
        const range = rangeOf(nodeText);
        const source = nodeText.data.slice(range.start, range.end);
        if (/[\S]/.test(source)) break;
      } else if (child.nodeType === 1) {
        const childStyle = (child as Element)._computedStyle;
        if (childStyle && blockContainers.has(childStyle.get('display'))) break;
      }
    }
    return out;
  };
  const trimAdjacentSiblings = (element: Element, edge: 'start' | 'end') => {
    const canCross = (parent: DomNode) => {
      if (parent.nodeType !== 1) return false;
      const parentElement = parent as Element;
      const display = parentElement._computedStyle?.get('display');
      return display === 'inline' || display === 'contents';
    };
    const isEmptyInline = (node: DomNode) => {
      if (node.nodeType !== 1) return false;
      const siblingElement = node as Element;
      const siblingStyle = siblingElement._computedStyle;
      if (siblingStyle?.get('display') === 'none') return true;
      return siblingElement.tagName !== 'br' && !blockContainers.has(siblingStyle?.get('display') ?? '') &&
        !['img', 'canvas', 'video', 'button', 'select', 'textarea', 'input', 'svg'].includes(siblingElement.tagName);
    };
    let cursor: DomNode = element;
    while (cursor.parentNode) {
      const parent = cursor.parentNode;
      const index = parent.childNodes.indexOf(cursor);
      const siblings = edge === 'start'
        ? parent.childNodes.slice(0, index).reverse()
        : parent.childNodes.slice(index + 1);
      let stopped = false;
      for (const sibling of siblings) {
        if (sibling.nodeType !== 1 && sibling.nodeType !== 3) continue;
        const candidates = boundaryText(sibling, edge === 'start' ? 'end' : 'start');
        if (!candidates.length) {
          if (isEmptyInline(sibling)) continue;
          stopped = true;
          break;
        }
        if (edge === 'start') trimTrailing(candidates.reverse());
        else trimLeading(candidates);
        const boundary = candidates[edge === 'start' ? candidates.length - 1 : 0];
        const range = rangeOf(boundary);
        if (/[\S]/.test(boundary.data.slice(range.start, range.end))) {
          stopped = true;
          break;
        }
      }
      if (stopped || !canCross(parent)) break;
      cursor = parent;
    }
  };
  const visit = (node: DomNode) => {
    if (node.nodeType !== 1) { for (const child of node.childNodes) visit(child); return; }
    const element = node as Element;
    const style = element._computedStyle;
    if (!style || style.get('display') === 'none') return;
    const trim = new Set(style.get('white-space-trim').split(/\s+/).filter(Boolean));
    if (trim.has('discard-before')) trimAdjacentSiblings(element, 'start');
    if (trim.has('discard-after')) trimAdjacentSiblings(element, 'end');
    if (trim.has('discard-inner')) {
      const nodes = textNodes(element);
      const block = blockContainers.has(style.get('display'));
      trimLeading(nodes, block);
      trimTrailing(nodes, block);
    }
    for (const child of element.childNodes) visit(child);
  };
  visit(root);
  return ranges;
}
